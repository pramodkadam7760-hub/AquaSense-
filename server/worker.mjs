import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { GoogleAuth } from 'google-auth-library';

import { buildHouseholdMessages, householdRecipientUids } from './worker-utils.mjs';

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
const OFFLINE_AFTER_MS = 90 * 1000;
const OFFLINE_CHECK_MS = 20 * 1000;
const RECEIPT_DELAY_MS = 5000;
const seenEventIds = new Set();
let offlineScanRunning = false;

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

async function removeStalePushTokens(staleTokens) {
  if (!staleTokens.size) return;
  const users = await db.ref('users').once('value');
  const removals = [];
  users.forEach((user) => {
    user.child('pushTokens').forEach((token) => {
      if (staleTokens.has(token.child('token').val())) removals.push(token.ref.remove());
    });
  });
  await Promise.all(removals);
}

async function verifyExpoReceipts(ticketToToken) {
  const ids = Object.keys(ticketToToken);
  if (!ids.length) return;
  const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
    method: 'POST',
    headers: expoHeaders(),
    body: JSON.stringify({ ids }),
  });
  if (!response.ok) {
    console.error(`Expo receipt check returned HTTP ${response.status}`);
    return;
  }
  const result = await response.json();
  const staleTokens = new Set();
  for (const [id, receipt] of Object.entries(result.data ?? {})) {
    if (receipt?.status !== 'error') continue;
    const errCode = receipt.details?.error ?? 'unknown';
    console.error('Expo push receipt error', id, errCode, receipt.message ?? '');
    if (errCode === 'DeviceNotRegistered' && ticketToToken[id]) {
      staleTokens.add(ticketToToken[id]);
    }
  }
  await removeStalePushTokens(staleTokens);
}

async function sendExpoMessages(messages) {
  if (!messages.length) return;
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: expoHeaders(),
    body: JSON.stringify(messages),
  });
  if (!response.ok) throw new Error(`Expo Push API returned HTTP ${response.status}`);
  const result = await response.json();
  const staleTokens = new Set();
  const ticketToToken = {};
  for (const [index, ticket] of (result.data ?? []).entries()) {
    const message = messages[index];
    if (ticket?.status === 'ok' && ticket.id && message?.to) {
      ticketToToken[ticket.id] = message.to;
      continue;
    }
    if (ticket?.status === 'error') {
      const errCode = ticket.details?.error ?? 'unknown';
      console.error('Expo push ticket error', errCode, ticket.message ?? '');
      if (errCode === 'DeviceNotRegistered' && message?.to) staleTokens.add(message.to);
    }
  }
  await removeStalePushTokens(staleTokens);
  if (Object.keys(ticketToToken).length > 0) {
    setTimeout(() => {
      void verifyExpoReceipts(ticketToToken).catch((error) => {
        console.error('Expo receipt check failed', error.message);
      });
    }, RECEIPT_DELAY_MS);
  }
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

  const userSnapshots = await Promise.all(uids.map((uid) => db.ref(`users/${uid}`).once('value')));
  const usersByUid = Object.fromEntries(uids.map((uid, index) => [uid, userSnapshots[index].val() ?? {}]));
  const messages = buildHouseholdMessages({ deviceId, info, members, usersByUid, event, offline });
  if (!messages.length) return false;

  await sendExpoMessages(messages);
  console.info(
    'Sent push notification',
    deviceId,
    offline ? 'deviceOffline' : event?.type,
    `to ${messages.length} phone(s)`,
  );
  return true;
}

async function handleEvent(deviceId, eventId, event) {
  if (!event || !Number.isFinite(event.at) || event.at < STARTED_AT) return;
  if (Date.now() - event.at > MAX_EVENT_AGE_MS) return;
  const key = `${deviceId}/${eventId}`;
  if (seenEventIds.has(key)) return;
  seenEventIds.add(key);
  if (seenEventIds.size > 20_000) seenEventIds.clear();

  await sendToHousehold(deviceId, event);
}

function watchDevice(deviceId) {
  if (!deviceId) return;
  db.ref(`devices/${deviceId}/events`).on('child_added', (snapshot) => {
    void handleEvent(deviceId, snapshot.key, snapshot.val()).catch((error) => {
      console.error('Event notification failed', deviceId, error.message);
    });
  });
}

if (EVENT_ALERTS) db.ref('devices').on('child_added', (snapshot) => watchDevice(snapshot.key));

async function listDeviceIds() {
  const client = await googleAuth.getClient();
  const accessToken = await client.getAccessToken();
  if (!accessToken.token) throw new Error('Could not get a Firebase admin access token');
  const response = await fetch(`${databaseURL.replace(/\/+$/, '')}/devices.json?shallow=true`, {
    headers: { authorization: `Bearer ${accessToken.token}` },
  });
  if (!response.ok) throw new Error(`Could not list controller IDs (HTTP ${response.status})`);
  const value = await response.json();
  return value && typeof value === 'object' ? Object.keys(value) : [];
}

async function checkOfflineDevices() {
  if (offlineScanRunning) return;
  offlineScanRunning = true;
  try {
    const deviceIds = await listDeviceIds();
    const now = Date.now();
    for (const deviceId of deviceIds) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(deviceId)) continue;
      const updatedAt = (await db.ref(`devices/${deviceId}/state/updatedAt`).once('value')).val();
      const marker = db.ref(`notificationState/deviceOffline/${deviceId}`);
      if (!Number.isFinite(updatedAt) || now - updatedAt <= OFFLINE_AFTER_MS) {
        await marker.remove();
        continue;
      }
      if ((await marker.once('value')).exists()) continue;
      const sent = await sendToHousehold(deviceId, null, { offline: true });
      if (sent) await marker.set(true);
    }
  } finally {
    offlineScanRunning = false;
  }
}

void checkOfflineDevices().catch((error) => console.error('Offline scan failed', error.message));
setInterval(() => {
  void checkOfflineDevices().catch((error) => console.error('Offline scan failed', error.message));
}, OFFLINE_CHECK_MS);

console.info(`AquaSense push worker is listening (eventAlerts=${EVENT_ALERTS}).`);
