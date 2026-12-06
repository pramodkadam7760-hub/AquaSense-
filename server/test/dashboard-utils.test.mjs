import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compareVersions,
  renderJoinPageHtml,
  summarizeAuthUsers,
  validateAdminSettingsPayload,
  waterAnalytics,
} from '../dashboard-utils.mjs';

const NOW = Date.UTC(2026, 11, 4, 12, 0);

test('estimates seven-day litres from completed fills and configured tank capacity', () => {
  const events = {
    a: { type: 'motor_on', at: NOW - 360_000, levelPct: 20 },
    b: { type: 'motor_off', at: NOW - 60_000, levelPct: 60, ranSec: 300 },
  };

  const result = waterAnalytics(events, 1000, NOW);
  assert.equal(result.tankLitres, 1000);
  assert.equal(result.estimatedLitres, 400);
  assert.equal(result.fills, 1);
  assert.equal(result.pumpRunMinutes, 5);
  assert.equal(result.daily.length, 7);
  assert.equal(result.daily.at(-1).litres, 400);
});

test('groups a late-night UTC fill into the correct India calendar day', () => {
  const at = Date.UTC(2026, 11, 3, 19, 0); // 00:30 on Dec 4 in IST
  const result = waterAnalytics({
    a: { type: 'motor_on', at: at - 60_000, levelPct: 10 },
    b: { type: 'motor_off', at, levelPct: 20, ranSec: 60 },
  }, 500, NOW);

  assert.equal(result.daily.at(-1).date, '2026-12-04');
  assert.equal(result.daily.at(-1).litres, 50);
});

test('does not invent water volume when tank capacity or fill start level is unknown', () => {
  const events = {
    a: { type: 'motor_on', at: NOW - 60_000 },
    b: { type: 'motor_off', at: NOW, levelPct: 80, ranSec: 60 },
  };
  const result = waterAnalytics(events, null, NOW);
  assert.equal(result.tankLitres, null);
  assert.equal(result.estimatedLitres, 0);
  assert.equal(result.fills, 1);
});

test('ignores incomplete pump runs and negative level changes for volume estimates', () => {
  const result = waterAnalytics({
    a: { type: 'motor_on', at: NOW - 100_000, levelPct: 80 },
    b: { type: 'motor_off', at: NOW - 50_000, levelPct: 20, ranSec: 50 },
    c: { type: 'motor_on', at: NOW - 20_000, levelPct: 25 },
  }, 1000, NOW);
  assert.equal(result.estimatedLitres, 0);
  assert.equal(result.fills, 1);
});

test('summarizes human auth users, excludes device logins, and links owned controllers', () => {
  const rawUsers = [
    {
      uid: 'device_AQS-0A1B2C',
      email: 'aqs-0a1b2c@devices.aquasense.invalid',
      providerData: [{ providerId: 'password' }],
      metadata: { creationTime: '2026-12-01T00:00:00Z', lastSignInTime: '2026-12-05T00:00:00Z' },
    },
    {
      uid: 'u1',
      displayName: null,
      email: null,
      emailVerified: true,
      providerData: [
        { providerId: 'google.com', uid: 'g-123', displayName: 'Asha Rao', email: 'asha@gmail.com' },
      ],
      metadata: { creationTime: '2026-12-02T10:00:00Z', lastSignInTime: '2026-12-05T06:00:00Z' },
      customClaims: { admin: false },
    },
    {
      uid: 'u2',
      displayName: 'Admin User',
      email: 'admin@quantumclk.tech',
      emailVerified: true,
      providerData: [{ providerId: 'password' }],
      metadata: { creationTime: '2026-12-01T10:00:00Z', lastSignInTime: '2026-12-04T06:00:00Z' },
      customClaims: { admin: true },
    },
  ];
  const devices = [
    { id: 'AQS-0A1B2C', name: 'Roof Tank', online: true, ownerUid: 'u1' },
  ];

  const users = summarizeAuthUsers(rawUsers, devices);
  assert.equal(users.length, 2);
  assert.equal(users[0].uid, 'u1');
  assert.equal(users[0].displayName, 'Asha Rao');
  assert.equal(users[0].email, 'asha@gmail.com');
  assert.equal(users[0].googleUid, 'g-123');
  assert.deepEqual(users[0].providers, ['google.com']);
  assert.deepEqual(users[0].devices, [{ id: 'AQS-0A1B2C', name: 'Roof Tank', online: true }]);
  assert.equal(users[1].uid, 'u2');
  assert.equal(users[1].isAdmin, true);
  assert.deepEqual(users[1].devices, []);
});

test('validates installer dry-run and sensor settings without user config', () => {
  const valid = validateAdminSettingsPayload({
    noRiseMin: 6,
    noRisePct: 4,
    linkTimeoutSec: 60,
    nodeOfflineSec: 90,
    restoreDelaySec: 45,
  }, 30);
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.adminConfig, {
    noRiseMin: 6,
    noRisePct: 4,
    linkTimeoutSec: 60,
    nodeOfflineSec: 90,
    restoreDelaySec: 45,
  });

  const badDryRun = validateAdminSettingsPayload({
    noRiseMin: 5, noRisePct: 3, linkTimeoutSec: 60, nodeOfflineSec: 60, restoreDelaySec: 60,
  }, 5);
  assert.equal(badDryRun.ok, false);
  assert.match(badDryRun.error, /less than.*max run/i);

  assert.equal(compareVersions('1.9.0', '1.8.6') > 0, true);
  assert.equal(compareVersions('1.8.6', '1.9.0') < 0, true);
});

test('renders valid and invalid family invite /join landing pages safely', () => {
  const valid = renderJoinPageHtml(new URLSearchParams('id=aqs-591a66&code=vwqq5s92&app=dev'));
  assert.equal(valid.valid, true);
  assert.match(valid.html, /View only/);
  assert.match(valid.html, /aquasense-dev:\/\/join\?id=AQS-591A66&amp;code=VWQQ5S92/);
  assert.match(valid.html, /VWQQ5S92/);
  assert.match(valid.html, /VcLA3hJ1lzBbliL7Myj92JKJNq_5CFG7MDLnHJNsJ1Y\.apk/);

  const xss = renderJoinPageHtml(new URLSearchParams('id=<script>&code=bad'));
  assert.equal(xss.valid, false);
  assert.match(xss.html, /Invalid invite link/);
  assert.doesNotMatch(xss.html, /<script><\/script>/);
});
