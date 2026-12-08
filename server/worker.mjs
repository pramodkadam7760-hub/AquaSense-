import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { GoogleAuth } from 'google-auth-library';

import { buildHouseholdTargets, householdRecipientUids } from './worker-utils.mjs';

const databaseURL = process.env.FIREBASE_DATABASE_URL;
if (!databaseURL) throw new Error('FIREBASE_DATABASE_URL is required');

initializeApp({
  credential: applicationDefault(),
  databaseURL,
});

const db = getDatabase();
const googleAuth = new GoogleAuth({
  scopes: [
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/firebase.database',
  ],
});
const STARTED_AT = Date.now();
const EVENT_ALERTS = process.env.EVENT_ALERTS !== 'false';
const MAX_EVENT_AGE_MS = 30 * 60 * 1000;
const OFFLINE_AFTER_MS = 180 * 1000;
const OFFLINE_CHECK_MS = 20 * 1000;
const RECEIPT_DELAY_MS = 15_000;
const FETCH_TIMEOUT_MS = 10_000;
// The app's Usage "Month" view compares the last 30 days with the 30 before (61 days loaded).
const EVENTS_RETENTION_DAYS = 65;
// Controllers ignore commands older than 60 s, so day-old ones are dead weight that an offline
// controller would otherwise download in one go when it reconnects.
const COMMANDS_RETENTION_MS = 24 * 60 * 60 * 1000;
const EVENTS_PRUNE_EVERY_MS = 6 * 60 * 60 * 1000;
const MAX_SEEN_EVENT_IDS = 10_000;

const seenEventIds = new Set();
const watchedDevices = new Map();
const lastLinkLostFaultAt = new Map();
let offlineScanRunning = false;
let lastPrunedAt = 0;

function expoHeaders() {
  const headers = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  };
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }
  return headers;
}

async function removeStalePushTargets(targets) {
  if (!targets.length) return;
  await Promise.all(
    targets.map(({ uid, tokenKey }) =>
      uid && tokenKey
        ? db.ref(`users/${uid}/pushTokens/${tokenKey}`).remove().catch(() => undefined)
        : Promise.resolve(),
    ),
  );
}

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

async function verifyExpoReceipts(ticketToTarget) {
  const ids = Object.keys(ticketToTarget);
  if (!ids.length) return;
  const staleTargets = [];
  for (const chunkIds of chunkArray(ids, 1000)) {
    const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
      method: 'POST',
      headers: expoHeaders(),
      body: JSON.stringify({ ids: chunkIds }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`Expo receipt check returned HTTP ${response.status}`);
      continue;
    }
    const result = await response.json();
    for (const [id, receipt] of Object.entries(result.data ?? {})) {
      if (receipt?.status !== 'error') continue;
      const errCode = receipt.details?.error ?? 'unknown';
      console.error('Expo push receipt error', id, errCode, receipt.message ?? '');
      if (errCode === 'DeviceNotRegistered' && ticketToTarget[id]) {
        staleTargets.push(ticketToTarget[id]);
      }
    }
  }
  await removeStalePushTargets(staleTargets);
}

async function sendExpoTargets(targets) {
  if (!targets.length) return;
  const staleTargets = [];
  const ticketToTarget = {};
  for (const chunk of chunkArray(targets, 100)) {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: expoHeaders(),
      body: JSON.stringify(chunk.map((t) => t.message)),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Expo Push API returned HTTP ${response.status}`);
    const result = await response.json();
    for (const [index, ticket] of (result.data ?? []).entries()) {
      const target = chunk[index];
      if (ticket?.status === 'ok' && ticket.id && target) {
        ticketToTarget[ticket.id] = target;
        continue;
      }
      if (ticket?.status === 'error') {
        const errCode = ticket.details?.error ?? 'unknown';
        console.error('Expo push ticket error', errCode, ticket.message ?? '');
        if (errCode === 'DeviceNotRegistered' && target) staleTargets.push(target);
      }
    }
  }
  await removeStalePushTargets(staleTargets);
  if (Object.keys(ticketToTarget).length > 0) {
    setTimeout(() => {
      void verifyExpoReceipts(ticketToTarget).catch((error) => {
        console.error('Expo receipt check failed', error.message);
      });
    }, RECEIPT_DELAY_MS);
  }
}

async function loadRecipientData(uid) {
  const [prefsSnap, localeSnap, tokensSnap] = await Promise.all([
    db.ref(`users/${uid}/notificationPrefs`).once('value'),
    db.ref(`users/${uid}/notificationLocale`).once('value'),
    db.ref(`users/${uid}/pushTokens`).once('value'),
  ]);
  return {
    notificationPrefs: prefsSnap.val() ?? undefined,
    notificationLocale: localeSnap.val() ?? undefined,
    pushTokens: tokensSnap.val() ?? undefined,
  };
}

async function sendToHousehold(deviceId, event, { offline = false } = {}) {
  const [infoSnapshot, membersSnapshot] = await Promise.all([
    db.ref(`devices/${deviceId}/info`).once('value'),
    db.ref(`devices/${deviceId}/members`).once('value'),
  ]);
  const info = infoSnapshot.val();
  const members = membersSnapshot.val();
  const uids = householdRecipientUids(info, members);
  if (!uids.length) return false;

  const userEntries = await Promise.all(
    uids.map(async (uid) => [uid, await loadRecipientData(uid)]),
  );
  const usersByUid = Object.fromEntries(userEntries);
  const targets = buildHouseholdTargets({ deviceId, info, members, usersByUid, event, offline });
  if (!targets.length) return false;

  await sendExpoTargets(targets);
  console.info(
    'Sent push notification',
    deviceId,
    offline ? 'deviceOffline' : event?.type,
    `to ${targets.length} phone(s)`,
  );
  return true;
}

async function handleEvent(deviceId, eventId, event) {
  if (!event || !Number.isFinite(event.at) || event.at < STARTED_AT) return;
  if (Date.now() - event.at > MAX_EVENT_AGE_MS) return;
  const key = `${deviceId}/${eventId}`;
  if (seenEventIds.has(key)) return;
  seenEventIds.add(key);
  while (seenEventIds.size > MAX_SEEN_EVENT_IDS) {
    seenEventIds.delete(seenEventIds.values().next().value);
  }

  if (event.type === 'fault_raised' && event.fault === 'LINK_LOST') {
    lastLinkLostFaultAt.set(deviceId, Date.now());
  }
  // When the pump was running, LINK_LOST arrives right after node_offline; wait briefly so we
  // don't send both alerts at once when the pump stopped for the same sensor drop.
  if (event.type === 'node_offline') {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    if (Date.now() - (lastLinkLostFaultAt.get(deviceId) ?? 0) < 5000) return;
  }

  await sendToHousehold(deviceId, event);
}

function syncWatchedDevices(deviceIds) {
  if (!EVENT_ALERTS) return;
  const active = new Set(deviceIds.filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id)));
  for (const deviceId of active) {
    if (watchedDevices.has(deviceId)) continue;
    const eventsQuery = db.ref(`devices/${deviceId}/events`).orderByChild('at').startAt(STARTED_AT);
    const listener = (snapshot) => {
      void handleEvent(deviceId, snapshot.key, snapshot.val()).catch((error) => {
        console.error('Event notification failed', deviceId, error.message);
      });
    };
    const onCancel = (error) => {
      console.error('Event listener cancelled', deviceId, error?.message || error);
      watchedDevices.delete(deviceId);
    };
    eventsQuery.on('child_added', listener, onCancel);
    watchedDevices.set(deviceId, { ref: eventsQuery, listener });
  }
  for (const [deviceId, entry] of watchedDevices.entries()) {
    if (active.has(deviceId)) continue;
    entry.ref.off('child_added', entry.listener);
    watchedDevices.delete(deviceId);
    lastLinkLostFaultAt.delete(deviceId);
  }
}

async function listDeviceIds() {
  const client = await googleAuth.getClient();
  const accessToken = await client.getAccessToken();
  if (!accessToken.token) throw new Error('Could not get a Firebase admin access token');
  const response = await fetch(`${databaseURL.replace(/\/+$/, '')}/devices.json?shallow=true`, {
    headers: { authorization: `Bearer ${accessToken.token}` },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Could not list controller IDs (HTTP ${response.status})`);
  const value = await response.json();
  return value && typeof value === 'object' ? Object.keys(value) : [];
}

async function pruneChildrenOlderThan(path, cutoff) {
  const oldSnap = await db.ref(path).orderByChild('at').endAt(cutoff).limitToFirst(500).once('value');
  const val = oldSnap.val();
  if (!val || typeof val !== 'object') return;
  const removals = {};
  for (const key of Object.keys(val)) removals[key] = null;
  if (Object.keys(removals).length > 0) await db.ref(path).update(removals);
}

async function pruneOldEvents(deviceIds) {
  const now = Date.now();
  if (now - lastPrunedAt < EVENTS_PRUNE_EVERY_MS) return;
  lastPrunedAt = now;
  const eventsCutoff = now - EVENTS_RETENTION_DAYS * 86400_000;
  const commandsCutoff = now - COMMANDS_RETENTION_MS;
  for (const deviceId of deviceIds) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(deviceId)) continue;
    // One device failing must not stop the rest.
    await pruneChildrenOlderThan(`devices/${deviceId}/events`, eventsCutoff).catch((e) =>
      console.warn(`[prune] events ${deviceId}: ${e?.message ?? e}`),
    );
    await pruneChildrenOlderThan(`devices/${deviceId}/commands`, commandsCutoff).catch((e) =>
      console.warn(`[prune] commands ${deviceId}: ${e?.message ?? e}`),
    );
  }
}

async function checkOfflineDevices() {
  if (offlineScanRunning) return;
  offlineScanRunning = true;
  try {
    const [deviceIds, markersSnap] = await Promise.all([
      listDeviceIds(),
      db.ref('notificationState/deviceOffline').once('value'),
    ]);
    syncWatchedDevices(deviceIds);
    const markedOffline = new Set(Object.keys(markersSnap.val() ?? {}));
    const validIds = deviceIds.filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id));
    for (let start = 0; start < validIds.length; start += 25) {
      const results = await Promise.allSettled(
        validIds.slice(start, start + 25).map(async (deviceId) => {
          const updatedAt = (await db.ref(`devices/${deviceId}/state/updatedAt`).once('value')).val();
          const hasMarker = markedOffline.has(deviceId);
          if (!Number.isFinite(updatedAt) || Date.now() - updatedAt <= OFFLINE_AFTER_MS) {
            if (hasMarker) await db.ref(`notificationState/deviceOffline/${deviceId}`).remove();
            return;
          }
          if (hasMarker) return;
          await sendToHousehold(deviceId, null, { offline: true });
          // Mark this offline period even when muted/tokenless so we don't rescan every 20 s.
          await db.ref(`notificationState/deviceOffline/${deviceId}`).set(true);
        }),
      );
      for (const item of results) {
        if (item.status === 'rejected') {
          console.error('Offline device check failed:', item.reason?.message || item.reason);
        }
      }
    }
    await pruneOldEvents(validIds);
  } finally {
    offlineScanRunning = false;
  }
}

void checkOfflineDevices().catch((error) => console.error('Offline scan failed', error.message));
setInterval(() => {
  void checkOfflineDevices().catch((error) => console.error('Offline scan failed', error.message));
}, OFFLINE_CHECK_MS);

console.info(`AquaSense push worker is listening (eventAlerts=${EVENT_ALERTS}).`);
