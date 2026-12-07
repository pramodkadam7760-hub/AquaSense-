import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildHouseholdMessages,
  buildHouseholdTargets,
  COPY,
  householdRecipientUids,
  notificationFor,
} from '../worker-utils.mjs';

test('retains uid and tokenKey targets for direct stale token removal', () => {
  const targets = buildHouseholdTargets({
    deviceId: 'AQS-591A66',
    info: { ownerUid: 'owner-1', name: 'Home tank' },
    members: { 'member-1': { role: 'control' } },
    usersByUid: {
      'owner-1': { pushTokens: { tokA: { token: 'ExponentPushToken[aaa]' } } },
      'member-1': { pushTokens: { tokB: { token: 'ExponentPushToken[bbb]' } } },
    },
    offline: true,
  });
  assert.deepEqual(
    targets.map(({ uid, tokenKey, message }) => ({ uid, tokenKey, to: message.to })),
    [
      { uid: 'owner-1', tokenKey: 'tokA', to: 'ExponentPushToken[aaa]' },
      { uid: 'member-1', tokenKey: 'tokB', to: 'ExponentPushToken[bbb]' },
    ],
  );
});

test('collects unique UIDs across owner and shared family members', () => {
  const uids = householdRecipientUids(
    { ownerUid: 'owner-1', name: 'Home tank' },
    { 'member-1': { role: 'control' }, 'owner-1': { role: 'control' }, 'member-2': { role: 'view' } },
  );
  assert.deepEqual(uids, ['owner-1', 'member-1', 'member-2']);
});

test('formats leak, node_offline, and slow-pump notifications in addition to standard alerts', () => {
  const leak = notificationFor({ type: 'leak_suspected', dropPct: 12 }, 'Home tank', COPY.en);
  assert.equal(leak.pref, 'leak');
  assert.match(leak.body, /12%/);

  const slow = notificationFor({ type: 'pump_slow', slowerPct: 35 }, 'Home tank', COPY.hi);
  assert.equal(slow.pref, 'pumpHealth');
  assert.match(slow.body, /35%/);

  const offlineNode = notificationFor({ type: 'node_offline' }, 'Home tank', COPY.en);
  assert.equal(offlineNode.pref, 'faults');
  assert.equal(offlineNode.title, 'Tank sensor offline');
  assert.match(offlineNode.body, /Home tank/);
});

test('builds localized per-user messages for owner and family members while respecting prefs', () => {
  const messages = buildHouseholdMessages({
    deviceId: 'AQS-591A66',
    info: { ownerUid: 'owner-1', name: 'Home tank' },
    members: {
      'member-kn': { role: 'control' },
      'member-muted': { role: 'control' },
    },
    usersByUid: {
      'owner-1': {
        notificationLocale: 'en',
        notificationPrefs: { tankFull: true },
        pushTokens: { k1: { token: 'ExponentPushToken[ownerTok]' } },
      },
      'member-kn': {
        notificationLocale: 'kn',
        pushTokens: { k2: { token: 'ExponentPushToken[memberTok]' } },
      },
      'member-muted': {
        notificationLocale: 'en',
        notificationPrefs: { tankFull: false },
        pushTokens: { k3: { token: 'ExponentPushToken[mutedTok]' } },
      },
    },
    event: { type: 'motor_off', stopReason: 'tank_full', levelPct: 95, ranSec: 600 },
  });

  assert.equal(messages.length, 2);
  assert.equal(messages[0].to, 'ExponentPushToken[ownerTok]');
  assert.equal(messages[0].title, 'Tank full');
  assert.equal(messages[1].to, 'ExponentPushToken[memberTok]');
  assert.equal(messages[1].title, 'ಟ್ಯಾಂಕ್ ತುಂಬಿದೆ');
});
