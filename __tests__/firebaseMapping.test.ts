import {
  authErrorCode,
  claimUpdates,
  commandOutcome,
  functionsErrorCode,
  generateShareCode,
  joinSharedUpdates,
  leaveSharedUpdates,
  parseConfig,
  parseConfigForEdit,
  parseDeviceIds,
  parseFirmwareRelease,
  parseEvents,
  parseInfo,
  parseMembers,
  parsePublic,
  parseSchedules,
  parseShareInvite,
  parseState,
  parseLevelLog,
  releaseUpdates,
  withoutUndefined,
} from '@/services/firebaseMapping';

describe('parseState', () => {
  it('reads a full state and fixes unknown enum values', () => {
    const s = parseState({
      levelPct: 64,
      distanceCm: 70,
      motorOn: true,
      mode: 'RUNNING',
      fault: 'BANANA',
      lastStop: 'tank_full',
      lastStart: 'schedule',
      motorStartedAt: 1,
      restEndsAt: null,
      nodeOnline: true,
      nodeBattMv: 3500,
      nodeRssi: -80,
      nodeSnr: 7,
      wifiRssi: -60,
      fw: '1.1.0',
      updatedAt: 1000,
    });
    expect(s?.mode).toBe('RUNNING');
    expect(s?.fault).toBe('none');
    expect(s?.levelPct).toBe(64);
  });

  it('keeps an unknown level as null and needs updatedAt', () => {
    expect(parseState({ levelPct: null, updatedAt: 5 })?.levelPct).toBeNull();
    expect(parseState({ levelPct: 10 })).toBeNull();
    expect(parseState(null)).toBeNull();
  });
  it('keeps the controller faults NO_FLOW and POWER and the no_flow stop reason', () => {
    const s = parseState({ mode: 'FAULT', fault: 'NO_FLOW', lastStop: 'no_flow', updatedAt: 1 });
    expect(s?.fault).toBe('NO_FLOW');
    expect(s?.lastStop).toBe('no_flow');
    expect(parseState({ fault: 'POWER', updatedAt: 1 })?.fault).toBe('POWER');
  });
});

describe('parseInfo / parseConfig', () => {
  it('needs a name and size, fills the rest', () => {
    expect(parseInfo({ name: 'Home tank', tankLitres: 1000 })).toMatchObject({
      name: 'Home tank',
      tankLitres: 1000,
      ownerUid: '',
    });
    expect(parseInfo({ tankLitres: 1000 })).toBeNull();
  });

  it('falls back to defaults for missing config fields', () => {
    const c = parseConfig({ startPct: 25 });
    expect(c?.startPct).toBe(25);
    expect(c?.stopPct).toBe(95);
    expect(parseConfig('nope')).toBeNull();
  });
});

describe('parseSchedules / parseEvents / parseDeviceIds', () => {
  it('turns the map into a list and skips bad entries', () => {
    const list = parseSchedules({
      a: { type: 'fill', enabled: true, days: [1, 2], time: '06:00', updatedAt: 9 },
      b: { type: 'fill', enabled: true, days: [], time: '06:00' },
      c: 'junk',
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'a', time: '06:00', updatedAt: 9 });
  });

  it('orders events newest first and drops unknown types', () => {
    const ev = parseEvents({
      x: { type: 'motor_on', at: 1, levelPct: 30, startReason: 'level_low' },
      y: { type: 'motor_off', at: 2, levelPct: 95, ranSec: 600, stopReason: 'tank_full' },
      z: { type: 'party', at: 3 },
    });
    expect(ev.map((e) => e.id)).toEqual(['y', 'x']);
  });

  it('lists only devices set to true', () => {
    expect(parseDeviceIds({ 'AQS-B00000': true, 'AQS-A00000': true, 'AQS-C00000': false })).toEqual(
      ['AQS-A00000', 'AQS-B00000'],
    );
  });
});

describe('commandOutcome', () => {
  it('waits while pending, then maps the answer', () => {
    expect(commandOutcome({ status: 'pending' })).toBeNull();
    expect(commandOutcome({ status: 'done' })).toEqual({ status: 'done' });
    expect(commandOutcome({ status: 'rejected', reason: 'tank_full' })).toEqual({
      status: 'rejected',
      reason: 'tank_full',
    });
    expect(commandOutcome({ status: 'rejected', reason: 'weird' })).toEqual({ status: 'rejected' });
    expect(commandOutcome({ status: 'expired' })).toEqual({ status: 'timeout' });
  });
});

describe('error codes', () => {
  it('maps Firebase Auth codes to friendly ones', () => {
    expect(authErrorCode('auth/account-exists-with-different-credential')).toBe('account_exists');
    expect(authErrorCode('auth/invalid-credential')).toBe('wrong_password');
    expect(authErrorCode('auth/network-request-failed')).toBe('network');
    expect(authErrorCode('auth/requires-recent-login')).toBe('reauth_required');
    expect(authErrorCode('auth/something-new')).toBe('unknown');
    expect(authErrorCode(undefined)).toBe('unknown');
  });

  it('maps callable function codes', () => {
    expect(functionsErrorCode('already-exists')).toBe('already_owned');
    expect(functionsErrorCode('permission-denied')).toBe('invalid_code');
    expect(functionsErrorCode('unavailable')).toBe('network');
    expect(functionsErrorCode('internal')).toBe('unknown');
  });

  it('removes undefined values before writing', () => {
    expect(withoutUndefined({ a: 1, b: undefined })).toEqual({ a: 1 });
  });
});

describe('claim / release updates', () => {
  it('reads the public flags safely', () => {
    expect(parsePublic({ exists: true, claimed: false })).toEqual({ exists: true, claimed: false });
    expect(parsePublic(null)).toEqual({ exists: false, claimed: false });
    expect(parsePublic({ exists: 'yes' })).toEqual({ exists: false, claimed: false });
  });

  it('claims in one update with ownership, typed code, public flag and user link', () => {
    const ts = { '.sv': 'timestamp' };
    expect(claimUpdates('u1', 'AQS-0A1B2C', 'Abc12345', 'Home tank', 1000, ts)).toEqual({
      'devices/AQS-0A1B2C/info/ownerUid': 'u1',
      'devices/AQS-0A1B2C/info/name': 'Home tank',
      'devices/AQS-0A1B2C/info/tankLitres': 1000,
      'devices/AQS-0A1B2C/info/claimedAt': ts,
      'devices/AQS-0A1B2C/claim/u1': 'Abc12345',
      'devices/AQS-0A1B2C/public/claimed': true,
      'users/u1/devices/AQS-0A1B2C': true,
    });
  });

  it('releases ownership, link, schedules and history', () => {
    const r = releaseUpdates('u1', 'AQS-0A1B2C');
    expect(r['devices/AQS-0A1B2C/info/ownerUid']).toBeNull();
    expect(r['devices/AQS-0A1B2C/public/claimed']).toBe(false);
    expect(r['users/u1/devices/AQS-0A1B2C']).toBeNull();
    expect(r['devices/AQS-0A1B2C/events']).toBeNull();
    expect(r['devices/AQS-0A1B2C/info/pumpWatts']).toBeNull();
    expect(r['devices/AQS-0A1B2C/levels']).toBeNull();
    expect(r['devices/AQS-0A1B2C/info/pricePaise']).toBeNull();
    expect(r['devices/AQS-0A1B2C/shareInvite']).toBeNull();
    expect(r['devices/AQS-0A1B2C/members']).toBeNull();
    expect(Object.keys(r)).not.toContain('devices/AQS-0A1B2C/config');
  });

  it('every released path has a .write rule on it or an ancestor (else the whole update is denied)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rules = require('../database.rules.json').rules as Record<string, unknown>;
    const hasWrite = (path: string): boolean => {
      let node: Record<string, unknown> | undefined = rules;
      for (const seg of path.split('/')) {
        if (!node) return false;
        if (typeof node['.write'] === 'string') return true;
        const wildcard: string | undefined = Object.keys(node).find((k) => k.startsWith('$'));
        node = (node[seg] ?? (wildcard ? node[wildcard] : undefined)) as
          | Record<string, unknown>
          | undefined;
      }
      return !!node && typeof node['.write'] === 'string';
    };
    const r = releaseUpdates('u1', 'AQS-0A1B2C', ['m1']);
    for (const path of Object.keys(r)) expect([path, hasWrite(path)]).toEqual([path, true]);
  });
});

describe('parseConfigForEdit', () => {
  const full = {
    startPct: 25,
    stopPct: 90,
    autoRefill: false,
    fullCm: 32.5,
    emptyCm: 170,
    minOffSec: 300,
    maxRunMin: 40,
    updatedAt: 9,
    updatedBy: 'device_AQS-0A1B2C',
  };
  it("returns the controller's settings when all of them are there", () => {
    expect(parseConfigForEdit(full)).toEqual(full);
  });
  it('refuses missing or incomplete settings instead of filling in defaults', () => {
    expect(parseConfigForEdit(null)).toBeNull();
    const { fullCm: _fullCm, ...noFull } = full;
    expect(parseConfigForEdit(noFull)).toBeNull();
    expect(parseConfigForEdit({ ...full, emptyCm: 'x' })).toBeNull();
  });
});

describe('controller firmware updates', () => {
  it('reads the update progress from the state', () => {
    const s = parseState({
      updatedAt: 1,
      ota: { status: 'downloading', progress: 40, target: '1.5.1' },
    });
    expect(s?.ota).toEqual({ status: 'downloading', progress: 40, target: '1.5.1' });
    expect(parseState({ updatedAt: 1, ota: { status: 'weird' } })?.ota).toBeUndefined();
    expect(parseState({ updatedAt: 1 })?.ota).toBeUndefined();
  });
  it('reads the release note and ignores broken ones', () => {
    expect(
      parseFirmwareRelease({ version: '1.5.1', size: 1234, auto: false, releasedAt: 5, url: 'x' }),
    ).toEqual({ version: '1.5.1', size: 1234, auto: false, releasedAt: 5 });
    expect(parseFirmwareRelease({ version: 'latest', size: 1 })).toBeNull();
    expect(parseFirmwareRelease(null)).toBeNull();
  });
  it('keeps the new version on a firmware_updated event', () => {
    const [e] = parseEvents({ a: { type: 'firmware_updated', at: 2, fw: '1.5.1' } });
    expect(e).toMatchObject({ type: 'firmware_updated', fw: '1.5.1' });
  });
  it('parses firmware_rollback events with the failed target version', () => {
    const [e] = parseEvents({ a: { type: 'firmware_rollback', at: 3, fw: '1.9.6' } });
    expect(e).toMatchObject({ type: 'firmware_rollback', fw: '1.9.6' });
  });
});

describe('parseLevelLog', () => {
  it('keeps well-formed dates, hours and 0..100 values only', () => {
    expect(
      parseLevelLog({
        '2026-12-04': { '06': 82, '07': 80, '24': 5, x: 1, '08': 140, '09': 'a' },
        yesterday: { '06': 50 },
        '2026-12-05': {},
      }),
    ).toEqual({ '2026-12-04': { '06': 82, '07': 80 } });
    expect(parseLevelLog(null)).toEqual({});
  });
});

describe('family sharing helpers', () => {
  it('generates 8-char codes prefixed with C or V matching role', () => {
    const c = generateShareCode('control');
    const v = generateShareCode('view');
    expect(c).toHaveLength(8);
    expect(v).toHaveLength(8);
    expect(c[0]).toBe('C');
    expect(v[0]).toBe('V');
  });

  it('parses shareInvite safely and rejects malformed entries', () => {
    expect(parseShareInvite({ code: 'C2345678', role: 'control', createdAt: 10 })).toEqual({
      code: 'C2345678',
      role: 'control',
      createdAt: 10,
    });
    expect(parseShareInvite({ code: 'SHORT', role: 'view', createdAt: 10 })).toBeNull();
    expect(parseShareInvite({ code: 'C2345678', role: 'owner', createdAt: 10 })).toBeNull();
    expect(parseShareInvite(null)).toBeNull();
  });

  it('parses members sorted by joinedAt and strips invalid entries', () => {
    expect(
      parseMembers({
        u2: { role: 'view', joinedAt: 200, email: ' b@x.com ', name: ' Mom ' },
        u1: { role: 'control', joinedAt: 100 },
        bad: { role: 'admin', joinedAt: 50 },
      }),
    ).toEqual([
      { uid: 'u1', role: 'control', joinedAt: 100 },
      { uid: 'u2', role: 'view', email: 'b@x.com', name: 'Mom', joinedAt: 200 },
    ]);
  });

  it('builds atomic join and leave updates', () => {
    const ts = { '.sv': 'timestamp' };
    expect(
      joinSharedUpdates('u2', 'AQS-0A1B2C', 'C2345678', 'control', 'fam@x.com', 'Dad', ts),
    ).toEqual({
      'devices/AQS-0A1B2C/claim/u2': 'C2345678',
      'devices/AQS-0A1B2C/members/u2': {
        role: 'control',
        joinedAt: ts,
        email: 'fam@x.com',
        name: 'Dad',
      },
      'users/u2/devices/AQS-0A1B2C': true,
    });
    expect(leaveSharedUpdates('u2', 'AQS-0A1B2C')).toEqual({
      'devices/AQS-0A1B2C/members/u2': null,
      'devices/AQS-0A1B2C/claim/u2': null,
      'users/u2/devices/AQS-0A1B2C': null,
    });
  });
});
