// Realtime Database rules tests: claiming / releasing a tank and the controller account (Spark plan).
// Runs against the local Database emulator over REST with unsigned test tokens:
//
//   npx --yes firebase-tools@13.29.1 emulators:exec --only database --project demo-aquasense \
//     "node --test rules-tests/claim.rules.test.mjs"
//
// (firebase-tools 13 is used because newer versions need Java 21 for the emulators.)
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? '127.0.0.1:9000';
const NS = 'demo-aquasense-default-rtdb';
const DEV = 'AQS-0A1B2C';
const LEGACY = 'AQS-00D3E0';
const CODE = 'Abc12345';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** Unsigned ID token the emulator accepts for `uid` (or 'owner' = admin, bypasses rules). */
function token(uid) {
  if (uid === 'owner') return 'owner';
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
    sub: uid,
    user_id: uid,
    iat: now,
    exp: now + 3600,
    aud: 'demo-aquasense',
    iss: 'https://securetoken.google.com/demo-aquasense',
    auth_time: now,
    firebase: { sign_in_provider: 'custom', identities: {} },
  })}.`;
}

async function call(method, who, path, body) {
  // Admin uses the 'owner' bearer token; users pass their ID token as ?auth= (like the
  // real REST API). A Bearer header with any other value counts as admin in the emulator.
  const headers = { 'content-type': 'application/json' };
  let auth = '';
  if (who === 'owner') headers.authorization = 'Bearer owner';
  else if (who) auth = `&auth=${token(who)}`;
  const res = await fetch(`http://${HOST}/${path}.json?ns=${NS}${auth}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, val: text ? JSON.parse(text) : null };
}
const get = (who, path) => call('GET', who, path);
const set = (who, path, v) => call('PUT', who, path, v);
const update = (who, v) => call('PATCH', who, '', v);

const TS = { '.sv': 'timestamp' };
const claim = (uid, code, id = DEV) => ({
  [`devices/${id}/info/ownerUid`]: uid,
  [`devices/${id}/info/name`]: 'Home tank',
  [`devices/${id}/info/tankLitres`]: 1000,
  [`devices/${id}/info/claimedAt`]: TS,
  [`devices/${id}/claim/${uid}`]: code,
  [`devices/${id}/public/claimed`]: true,
  [`users/${uid}/devices/${id}`]: true,
});
// Must stay identical to releaseUpdates() in src/services/firebaseMapping.ts.
const release = (uid, id = DEV) => ({
  [`devices/${id}/info/ownerUid`]: null,
  [`devices/${id}/info/claimedAt`]: null,
  [`devices/${id}/info/pumpWatts`]: null,
  [`devices/${id}/info/pricePaise`]: null,
  [`devices/${id}/claim/${uid}`]: null,
  [`devices/${id}/shareInvite`]: null,
  [`devices/${id}/members`]: null,
  [`devices/${id}/public/claimed`]: false,
  [`devices/${id}/schedules`]: null,
  [`devices/${id}/commands`]: null,
  [`devices/${id}/events`]: null,
  [`devices/${id}/levels`]: null,
  [`users/${uid}/devices/${id}`]: null,
});

before(async () => {
  const r = await set('owner', '', {
    claimCodes: { [DEV]: CODE },
    devices: {
      [DEV]: { public: { exists: true, claimed: false } },
      // a tank created before rules-based claiming (no claim code, no public flags)
      [LEGACY]: { info: { name: 'Old tank', tankLitres: 500, ownerUid: 'alice' } },
    },
    users: { alice: { devices: { [LEGACY]: true } } },
  });
  assert.ok(r.ok, `seed failed: ${JSON.stringify(r.val)}`);
});

describe('claim codes stay secret', () => {
  it('nobody can read or write claimCodes', async () => {
    assert.equal((await get('bob', `claimCodes/${DEV}`)).ok, false);
    assert.equal((await get('bob', 'claimCodes')).ok, false);
    assert.equal((await set('bob', `claimCodes/${DEV}`, 'Zzz99999')).ok, false);
  });
  it('signed-in users can read the public flags, signed-out users cannot', async () => {
    const r = await get('bob', `devices/${DEV}/public`);
    assert.ok(r.ok);
    assert.deepEqual(r.val, { exists: true, claimed: false });
    assert.equal((await get(null, `devices/${DEV}/public`)).ok, false);
  });
});

describe('claiming', () => {
  it('rejects a wrong code and changes nothing', async () => {
    assert.equal((await update('bob', claim('bob', 'Wrong123'))).ok, false);
    const info = await get('owner', `devices/${DEV}/info`);
    assert.equal(info.val, null);
  });
  it('rejects setting ownerUid without the code in the same update', async () => {
    assert.equal((await update('bob', { [`devices/${DEV}/info/ownerUid`]: 'bob' })).ok, false);
  });
  it('rejects linking a tank you do not own', async () => {
    assert.equal((await set('bob', `users/bob/devices/${DEV}`, true)).ok, false);
  });
  it('accepts the right code', async () => {
    const r = await update('bob', claim('bob', CODE));
    assert.ok(r.ok, JSON.stringify(r.val));
    assert.equal((await get('bob', `devices/${DEV}/info/ownerUid`)).val, 'bob');
    assert.equal((await get('bob', `devices/${DEV}/public/claimed`)).val, true);
    assert.equal((await get('bob', `users/bob/devices/${DEV}`)).val, true);
  });
  it('the typed code is not readable, even by the owner', async () => {
    assert.equal((await get('bob', `devices/${DEV}/claim/bob`)).ok, false);
  });
  it('a second user cannot take an owned tank, even with the right code', async () => {
    assert.equal((await update('carol', claim('carol', CODE))).ok, false);
    assert.equal((await get('owner', `devices/${DEV}/info/ownerUid`)).val, 'bob');
  });
  it('only the owner can rename it; the owner can save config', async () => {
    assert.equal((await set('carol', `devices/${DEV}/info/name`, 'Mine')).ok, false);
    assert.ok((await set('bob', `devices/${DEV}/info/name`, 'Roof tank')).ok);
    const cfg = {
      startPct: 30,
      stopPct: 95,
      autoRefill: true,
      fullCm: 25,
      emptyCm: 150,
      minOffSec: 180,
      maxRunMin: 30,
      updatedAt: TS,
      updatedBy: 'bob',
    };
    assert.ok((await set('bob', `devices/${DEV}/config`, cfg)).ok);
    assert.equal(
      (await set('carol', `devices/${DEV}/config`, { ...cfg, updatedBy: 'carol' })).ok,
      false,
    );
  });
  it('the controller can still write state and events', async () => {
    const dev = `device_${DEV}`;
    assert.ok((await set(dev, `devices/${DEV}/state/levelPct`, 50)).ok);
    assert.ok((await set(dev, `devices/${DEV}/events/e1`, { type: 'device_boot', at: 1 })).ok);
    assert.ok((await set(dev, `devices/${DEV}/info/fw`, '1.1.1')).ok);
  });
});

describe('push notification settings', () => {
  it('lets a user register and remove their own Expo token', async () => {
    const token = {
      token: 'ExponentPushToken[abc123_XYZ]',
      platform: 'android',
      updatedAt: Date.now(),
    };
    assert.ok((await set('alice', 'users/alice/pushTokens/tokenhash', token)).ok);
    assert.equal((await get('alice', 'users/alice/pushTokens/tokenhash')).val.token, token.token);
    assert.equal((await set('alice', 'users/alice/pushTokens/tokenhash', null)).ok, true);
  });
  it('rejects another user, malformed tokens, and invalid notification preferences', async () => {
    const token = {
      token: 'ExponentPushToken[abc123]',
      platform: 'ios',
      updatedAt: Date.now(),
    };
    assert.equal((await set('bob', 'users/alice/pushTokens/tokenhash', token)).ok, false);
    assert.equal(
      (await set('alice', 'users/alice/pushTokens/bad', { ...token, platform: 'web' })).ok,
      false,
    );
    assert.equal((await set('alice', 'users/alice/notificationPrefs', { faults: true })).ok, false);
  });
  it('stores a complete preference set and supported notification locale', async () => {
    const prefs = {
      tankFull: true,
      motorStarted: false,
      faults: true,
      batteryLow: true,
      deviceOffline: false,
    };
    assert.ok((await set('alice', 'users/alice/notificationPrefs', prefs)).ok);
    // leak and pump-health switches (app 1.8 alerts): optional, true/false only
    const more = { ...prefs, leak: false, pumpHealth: true };
    assert.ok((await set('alice', 'users/alice/notificationPrefs', more)).ok);
    assert.equal(
      (await set('alice', 'users/alice/notificationPrefs', { ...more, leak: 'no' })).ok,
      false,
    );
    assert.ok((await set('alice', 'users/alice/notificationLocale', 'kn')).ok);
    assert.equal((await set('alice', 'users/alice/notificationLocale', 'xx')).ok, false);
  });
});

describe('pump size and electricity price', () => {
  it('the owner saves them; whole numbers in range only', async () => {
    assert.ok((await set('bob', `devices/${DEV}/info/pumpWatts`, 900)).ok);
    assert.ok((await set('bob', `devices/${DEV}/info/pricePaise`, 700)).ok);
    assert.ok((await set('bob', `devices/${DEV}/info/pricePaise`, 0)).ok); // free units
    assert.equal((await set('bob', `devices/${DEV}/info/pumpWatts`, 50)).ok, false);
    assert.equal((await set('bob', `devices/${DEV}/info/pumpWatts`, 900.5)).ok, false);
    assert.equal((await set('bob', `devices/${DEV}/info/pricePaise`, 9000)).ok, false);
    assert.equal((await set('bob', `devices/${DEV}/info/pricePaise`, '700')).ok, false);
    assert.ok((await set('bob', `devices/${DEV}/info/pricePaise`, 700)).ok);
  });
  it('nobody else can change them, not even the controller', async () => {
    assert.equal((await set('carol', `devices/${DEV}/info/pumpWatts`, 1300)).ok, false);
    assert.equal((await set(`device_${DEV}`, `devices/${DEV}/info/pricePaise`, 100)).ok, false);
    assert.equal((await get('owner', `devices/${DEV}/info/pumpWatts`)).val, 900);
  });
});

describe('releasing', () => {
  it('a non-owner cannot release', async () => {
    assert.equal((await update('carol', release('carol'))).ok, false);
  });
  it('a non-owner cannot wipe the command queue', async () => {
    await set('owner', `devices/${DEV}/commands/c1`, {
      cmd: 'motor_off',
      by: 'bob',
      at: 1,
      status: 'done',
    });
    assert.equal((await set('carol', `devices/${DEV}/commands`, null)).ok, false);
  });
  it('the owner releases: ownership, link, schedules and history are cleared', async () => {
    await set('owner', `devices/${DEV}/levels/2026-01-01/00`, 50);
    const r = await update('bob', release('bob'));
    assert.ok(r.ok, JSON.stringify(r.val));
    assert.equal((await get('owner', `devices/${DEV}/info/ownerUid`)).val, null);
    assert.equal((await get('owner', `devices/${DEV}/public/claimed`)).val, false);
    assert.equal((await get('owner', `devices/${DEV}/events`)).val, null);
    assert.equal((await get('owner', `devices/${DEV}/commands`)).val, null);
    assert.equal((await get('owner', `devices/${DEV}/levels`)).val, null);
    assert.equal((await get('owner', `devices/${DEV}/info/pumpWatts`)).val, null);
    assert.equal((await get('owner', `devices/${DEV}/info/pricePaise`)).val, null);
    assert.equal((await get('owner', `users/bob/devices/${DEV}`)).val, null);
  });
  it('after release, someone else can claim it with the code', async () => {
    const r = await update('carol', claim('carol', CODE));
    assert.ok(r.ok, JSON.stringify(r.val));
    assert.equal((await get('carol', `devices/${DEV}/info/ownerUid`)).val, 'carol');
  });
  it('a tank without a claim code (created before) can be released but not claimed', async () => {
    assert.ok((await update('alice', release('alice', LEGACY))).ok);
    assert.equal((await update('bob', claim('bob', CODE, LEGACY))).ok, false);
  });
});

describe('account data', () => {
  it('a user can delete their whole node but not write other things into it', async () => {
    assert.equal((await set('carol', 'users/carol/notes', 'x')).ok, false);
    assert.equal((await set('carol', 'users/bob', null)).ok, false);
    assert.ok((await set('carol', 'users/carol', null)).ok);
  });
});

// The controller signs in as `device_<ID>` (account made by tools/register-device.mjs).
describe('controller account', () => {
  const CTRL = `device_${DEV}`;
  const OTHER = 'device_AQS-0A1B2D';
  const cfg = (by) => ({
    startPct: 25,
    stopPct: 90,
    autoRefill: false,
    fullCm: 30,
    emptyCm: 160,
    minOffSec: 180,
    maxRunMin: 45,
    updatedAt: TS,
    updatedBy: by,
  });
  it('writes its own state, events and firmware version', async () => {
    assert.ok((await set(CTRL, `devices/${DEV}/state`, { motorOn: false, updatedAt: TS })).ok);
    assert.ok(
      (await call('POST', CTRL, `devices/${DEV}/events`, { type: 'device_boot', at: TS })).ok,
    );
    assert.ok((await set(CTRL, `devices/${DEV}/info/fw`, '1.3.0')).ok);
  });
  it('saves hourly levels that only its owner can read', async () => {
    const patch = (who, body, date = '2026-12-04') =>
      call('PATCH', who, `devices/${DEV}/levels/${date}`, body);
    assert.ok((await patch(CTRL, { '06': 82 })).ok);
    assert.ok((await patch(CTRL, { '07': 80 })).ok);
    assert.equal((await get('carol', `devices/${DEV}/levels/2026-12-04/07`)).val, 80);
    assert.equal((await patch(CTRL, { '24': 50 })).ok, false); // no hour 24
    assert.equal((await patch(CTRL, { '08': 120 })).ok, false); // 0..100 only
    assert.equal((await patch(CTRL, { '08': 50 }, 'yesterday')).ok, false); // dates only
    assert.equal((await patch('carol', { '08': 50 })).ok, false); // the owner cannot write
    assert.equal((await patch(OTHER, { '08': 50 })).ok, false); // nor another controller
    assert.equal((await get('bob', `devices/${DEV}/levels`)).ok, false);
    assert.ok((await call('DELETE', CTRL, `devices/${DEV}/levels/2026-12-04`)).ok); // old days
  });
  it('reads its own config, schedules and commands', async () => {
    assert.ok((await get(CTRL, `devices/${DEV}/config`)).ok);
    assert.ok((await get(CTRL, `devices/${DEV}/schedules`)).ok);
    assert.ok((await get(CTRL, `devices/${DEV}/commands`)).ok);
  });
  it('publishes its own calibration as config, signed as itself', async () => {
    assert.ok((await set(CTRL, `devices/${DEV}/config`, cfg(CTRL))).ok);
    assert.equal((await set(CTRL, `devices/${DEV}/config`, cfg('carol'))).ok, false);
    assert.equal(
      (await set(CTRL, `devices/${DEV}/config`, { ...cfg(CTRL), startPct: 2 })).ok,
      false,
    );
  });
  it('removes its own settings when it is not set up (after factory reset)', async () => {
    assert.ok((await set(CTRL, `devices/${DEV}/config`, null)).ok);
    assert.equal((await get('owner', `devices/${DEV}/config`)).val, null);
    assert.ok((await set(CTRL, `devices/${DEV}/config`, cfg(CTRL))).ok);
  });
  it('answers a command the owner sent', async () => {
    const sent = await call('POST', 'carol', `devices/${DEV}/commands`, {
      cmd: 'motor_on',
      by: 'carol',
      at: TS,
      status: 'pending',
    });
    assert.ok(sent.ok, JSON.stringify(sent.val));
    const path = `devices/${DEV}/commands/${sent.val.name}`;
    assert.ok((await call('PATCH', CTRL, path, { status: 'done', doneAt: TS })).ok);
    assert.equal((await get('carol', `${path}/status`)).val, 'done');
  });
  it('the owner can send the tank setup (activate) with its settings', async () => {
    const sent = await call('POST', 'carol', `devices/${DEV}/commands`, {
      cmd: 'activate',
      by: 'carol',
      at: TS,
      status: 'pending',
      settings: {
        emptyCm: 160,
        fullCm: 30,
        fillMin: 20,
        startPct: 30,
        stopPct: 95,
        autoRefill: true,
      },
    });
    assert.ok(sent.ok, JSON.stringify(sent.val));
    assert.equal(
      (
        await call('POST', 'carol', `devices/${DEV}/commands`, {
          cmd: 'open_valve',
          by: 'carol',
          at: TS,
          status: 'pending',
        })
      ).ok,
      false,
    );
  });
  it('only the owner can ask for a factory reset', async () => {
    const cmd = { cmd: 'factory_reset', by: 'carol', at: TS, status: 'pending' };
    assert.ok((await call('POST', 'carol', `devices/${DEV}/commands`, cmd)).ok);
    assert.equal(
      (await call('POST', 'bob', `devices/${DEV}/commands`, { ...cmd, by: 'bob' })).ok,
      false,
    );
  });
  it('cannot touch another controller, ownership or claim codes', async () => {
    assert.equal((await set(OTHER, `devices/${DEV}/state`, { updatedAt: TS })).ok, false);
    assert.equal((await set(OTHER, `devices/${DEV}/config`, cfg(OTHER))).ok, false);
    assert.equal((await get(OTHER, `devices/${DEV}/config`)).ok, false);
    assert.equal((await set(CTRL, `devices/${DEV}/info/ownerUid`, CTRL)).ok, false);
    assert.equal((await set(CTRL, `devices/${DEV}/public/claimed`, false)).ok, false);
    assert.equal((await get(CTRL, `claimCodes/${DEV}`)).ok, false);
  });
  it('users cannot write controller-only data', async () => {
    assert.equal((await set('carol', `devices/${DEV}/state`, { updatedAt: TS })).ok, false);
    assert.equal((await set('carol', `devices/${DEV}/info/fw`, '9.9.9')).ok, false);
  });
});

describe('firmware release note', () => {
  const note = {
    version: '1.5.1',
    url: 'https://x.web.app/firmware/controller-1.5.1.bin',
    size: 1,
    md5: 'a'.repeat(32),
  };
  it('admins publish it; signed-in users and controllers can read it', async () => {
    assert.ok((await set('owner', 'firmware/controller', note)).ok);
    assert.equal((await get('carol', 'firmware/controller')).val.version, '1.5.1');
    assert.ok((await get(`device_${DEV}`, 'firmware/controller')).ok);
    assert.equal((await get(null, 'firmware/controller')).ok, false);
  });
  it('no app user or controller can change it', async () => {
    assert.equal(
      (await set('carol', 'firmware/controller/url', 'https://evil.example/x.bin')).ok,
      false,
    );
    assert.equal((await set(`device_${DEV}`, 'firmware/controller', note)).ok, false);
  });
  it('only the owner can ask the controller to update', async () => {
    const cmd = { cmd: 'update_firmware', by: 'carol', at: TS, status: 'pending' };
    assert.ok((await call('POST', 'carol', `devices/${DEV}/commands`, cmd)).ok);
    assert.equal(
      (await call('POST', 'bob', `devices/${DEV}/commands`, { ...cmd, by: 'bob' })).ok,
      false,
    );
  });
});

describe('retired controllers', () => {
  it('blocks controller tokens and owners from recreating a permanently removed device', async () => {
    assert.ok((await set('owner', `retiredControllers/${DEV}`, true)).ok);
    assert.equal(
      (await set(`device_${DEV}`, `devices/${DEV}/state`, { updatedAt: TS })).ok,
      false,
    );
    assert.equal(
      (await call('POST', `device_${DEV}`, `devices/${DEV}/events`, { type: 'device_boot', at: TS }))
        .ok,
      false,
    );
    assert.equal(
      (await set('carol', `users/carol/devices/${DEV}`, true)).ok,
      false,
    );
    assert.ok((await set('owner', `retiredControllers/${DEV}`, null)).ok);
  });
});

describe('controller sends its owner\'s alerts', () => {
  const CTRL = `device_${DEV}`;
  before(async () => {
    const r = await set('owner', 'users/carol', {
      devices: { [DEV]: true },
      pushTokens: { t1: { token: 'ExponentPushToken[abc]', platform: 'android', updatedAt: 1 } },
      notificationPrefs: { tankFull: true, motorStarted: true, faults: true, batteryLow: false, deviceOffline: true },
      notificationLocale: 'kn',
    });
    assert.ok(r.ok);
    assert.ok((await set('owner', 'users/bob/pushTokens', { t2: { token: 'ExponentPushToken[bob]' } })).ok);
  });
  it("reads its owner's phones, alert switches and language", async () => {
    assert.ok((await get(CTRL, 'users/carol/pushTokens')).ok);
    assert.equal((await get(CTRL, 'users/carol/notificationPrefs/batteryLow')).val, false);
    assert.equal((await get(CTRL, 'users/carol/notificationLocale')).val, 'kn');
  });
  it('cannot read anything else about the owner, or any other user', async () => {
    assert.equal((await get(CTRL, 'users/carol')).ok, false);
    assert.equal((await get(CTRL, 'users/carol/devices')).ok, false);
    assert.equal((await get(CTRL, 'users/bob/pushTokens')).ok, false);
    assert.equal((await get('device_AQS-0A1B2D', 'users/carol/pushTokens')).ok, false);
  });
  it('cannot change them', async () => {
    assert.equal((await set(CTRL, 'users/carol/notificationPrefs/faults', false)).ok, false);
  });
});
