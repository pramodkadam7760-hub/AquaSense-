import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { GoogleAuth } from 'google-auth-library';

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
// Controllers 1.6.0+ send tank full / scheduled fill / fault / battery alerts themselves
// (firmware/controller/notify.h). Only set EVENT_ALERTS=true for older controllers, or every
// alert arrives twice. The "controller offline" alert below always runs: only a server can send it.
const EVENT_ALERTS = process.env.EVENT_ALERTS === 'true';
const OFFLINE_AFTER_MS = 90 * 1000;
const OFFLINE_CHECK_MS = 20 * 1000;
const seenEventIds = new Set();
let offlineScanRunning = false;

const DEFAULT_PREFS = {
  tankFull: true,
  motorStarted: true,
  faults: true,
  batteryLow: true,
  deviceOffline: true,
};

const COPY = {
  en: {
    tankFullTitle: 'Tank full',
    tankFullBody: (name, pct, min) => `${name} filled to ${pct}%. Motor stopped after ${min} min.`,
    motorTitle: 'Scheduled fill started',
    motorBody: (name, pct) => `${name} is at ${pct}%.`,
    faultTitle: 'Motor stopped — attention needed',
    faultBody: (fault) => fault,
    batteryTitle: 'Tank sensor battery low',
    batteryBody: 'Replace soon to avoid interruptions.',
    offlineTitle: (name) => `${name} controller offline`,
    offlineBody: 'Check power and Wi-Fi.',
    faults: {
      LINK_LOST: 'Lost contact with the tank sensor. Pump stopped for safety.',
      SENSOR: 'No reading from the tank sensor. Please check it.',
      MAX_RUN: 'The pump ran too long. Check for leaks, then reset.',
      NO_FLOW: 'The pump ran but the tank level did not rise. Check the water source and valve, then reset.',
      POWER: 'The controller restarted each time the pump switched on. Check its power supply, then reset.',
    },
  },
  hi: {
    tankFullTitle: 'टंकी भर गई',
    tankFullBody: (name, pct, min) => `${name} ${pct}% भर गई। मोटर ${min} मिनट बाद रुकी।`,
    motorTitle: 'अनुसूचित भराव शुरू हुआ',
    motorBody: (name, pct) => `${name} का स्तर ${pct}% है।`,
    faultTitle: 'मोटर रुक गई — ध्यान दें',
    faultBody: (fault) => fault,
    batteryTitle: 'टैंक सेंसर की बैटरी कम है',
    batteryBody: 'रुकावट से बचने के लिए जल्द बदलें।',
    offlineTitle: (name) => `${name} कंट्रोलर ऑफ़लाइन है`,
    offlineBody: 'बिजली और वाई-फ़ाई जाँचें।',
    faults: {
      LINK_LOST: 'टैंक सेंसर से संपर्क टूट गया। सुरक्षा के लिए पंप रोक दिया गया।',
      SENSOR: 'टैंक सेंसर की रीडिंग नहीं मिल रही। कृपया जाँचें।',
      MAX_RUN: 'पंप बहुत देर चला। रिसाव जाँचें, फिर रीसेट करें।',
      NO_FLOW: 'पंप चला, पर टंकी का स्तर नहीं बढ़ा। पानी का स्रोत और वाल्व जाँचें, फिर रीसेट करें।',
      POWER: 'पंप चालू होते ही कंट्रोलर बार-बार रीस्टार्ट हुआ। बिजली सप्लाई जाँचें, फिर रीसेट करें।',
    },
  },
  kn: {
    tankFullTitle: 'ಟ್ಯಾಂಕ್ ತುಂಬಿದೆ',
    tankFullBody: (name, pct, min) => `${name} ${pct}% ತುಂಬಿದೆ. ಮೋಟಾರ್ ${min} ನಿಮಿಷಗಳ ನಂತರ ನಿಂತಿದೆ.`,
    motorTitle: 'ನಿಗದಿತ ಭರ್ತಿ ಪ್ರಾರಂಭವಾಗಿದೆ',
    motorBody: (name, pct) => `${name} ಈಗ ${pct}% ಮಟ್ಟದಲ್ಲಿದೆ.`,
    faultTitle: 'ಮೋಟಾರ್ ನಿಂತಿದೆ — ಗಮನ ಅಗತ್ಯ',
    faultBody: (fault) => fault,
    batteryTitle: 'ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್ ಬ್ಯಾಟರಿ ಕಡಿಮೆಯಾಗಿದೆ',
    batteryBody: 'ಅಡಚಣೆ ತಪ್ಪಿಸಲು ಶೀಘ್ರದಲ್ಲೇ ಬದಲಾಯಿಸಿ.',
    offlineTitle: (name) => `${name} ಕಂಟ್ರೋಲರ್ ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿದೆ`,
    offlineBody: 'ವಿದ್ಯುತ್ ಮತ್ತು ವೈ-ಫೈ ಪರಿಶೀಲಿಸಿ.',
    faults: {
      LINK_LOST: 'ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್ ಸಂಪರ್ಕ ಕಡಿತಗೊಂಡಿದೆ. ಸುರಕ್ಷತೆಗಾಗಿ ಪಂಪ್ ನಿಲ್ಲಿಸಲಾಗಿದೆ.',
      SENSOR: 'ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್‌ನಿಂದ ಓದು ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಪರಿಶೀಲಿಸಿ.',
      MAX_RUN: 'ಪಂಪ್ ಹೆಚ್ಚು ಸಮಯ ಓಡಿದೆ. ಸೋರಿಕೆ ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.',
      NO_FLOW: 'ಪಂಪ್ ಓಡಿದರೂ ಟ್ಯಾಂಕ್ ಮಟ್ಟ ಏರಲಿಲ್ಲ. ನೀರಿನ ಮೂಲ ಮತ್ತು ವಾಲ್ವ್ ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.',
      POWER: 'ಪಂಪ್ ಆನ್ ಆದಾಗಲೆಲ್ಲಾ ಕಂಟ್ರೋಲರ್ ಮರುಪ್ರಾರಂಭವಾಯಿತು. ವಿದ್ಯುತ್ ಸರಬರಾಜು ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.',
    },
  },
};

function localeFor(value) {
  return value === 'hi' || value === 'kn' ? value : 'en';
}

function notificationFor(event, tankName, copy) {
  const pct = Number.isFinite(event.levelPct) ? Math.round(event.levelPct) : '—';
  if (event.type === 'motor_off' && event.stopReason === 'tank_full') {
    return {
      pref: 'tankFull',
      title: copy.tankFullTitle,
      body: copy.tankFullBody(tankName, pct, Math.max(1, Math.round((event.ranSec ?? 0) / 60))),
    };
  }
  if (event.type === 'motor_on' && event.startReason === 'schedule') {
    return { pref: 'motorStarted', title: copy.motorTitle, body: copy.motorBody(tankName, pct) };
  }
  if (event.type === 'fault_raised') {
    const fault = copy.faults[event.fault] ?? copy.faults.SENSOR;
    return { pref: 'faults', title: copy.faultTitle, body: copy.faultBody(fault) };
  }
  if (event.type === 'node_battery_low') {
    return { pref: 'batteryLow', title: copy.batteryTitle, body: copy.batteryBody };
  }
  return null;
}

async function sendExpoMessages(messages) {
  if (!messages.length) return;
  const headers = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  };
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers,
    body: JSON.stringify(messages),
  });
  if (!response.ok) throw new Error(`Expo Push API returned HTTP ${response.status}`);
  const result = await response.json();
  for (const [index, ticket] of (result.data ?? []).entries()) {
    if (ticket.status !== 'error' || ticket.details?.error !== 'DeviceNotRegistered') continue;
    const message = messages[index];
    if (message?.to) {
      const users = await db.ref('users').once('value');
      const removals = [];
      users.forEach((user) => {
        user.child('pushTokens').forEach((token) => {
          if (token.child('token').val() === message.to) removals.push(token.ref.remove());
        });
      });
      await Promise.all(removals);
    }
  }
}

async function sendToOwner(deviceId, event, { offline = false } = {}) {
  const infoSnapshot = await db.ref(`devices/${deviceId}/info`).once('value');
  const info = infoSnapshot.val();
  const uid = info?.ownerUid;
  if (!uid) return false;

  const userSnapshot = await db.ref(`users/${uid}`).once('value');
  const user = userSnapshot.val() ?? {};
  const prefs = { ...DEFAULT_PREFS, ...(user.notificationPrefs ?? {}) };
  const copy = COPY[localeFor(user.notificationLocale)];
  const notification = offline
    ? {
        pref: 'deviceOffline',
        title: copy.offlineTitle(info?.name || deviceId),
        body: copy.offlineBody,
      }
    : notificationFor(event, info?.name || deviceId, copy);
  if (!notification || !prefs[notification.pref]) return false;

  const messages = Object.values(user.pushTokens ?? {})
    .filter((record) => typeof record?.token === 'string' && record.token.startsWith('ExponentPushToken['))
    .map((record) => ({
      to: record.token,
      sound: 'default',
      title: notification.title,
      body: notification.body,
      priority: 'high',
      channelId: 'aquasense-alerts',
      data: { deviceId, route: '/' },
    }));
  await sendExpoMessages(messages);
  return messages.length > 0;
}

async function handleEvent(deviceId, eventId, event) {
  if (!event || !Number.isFinite(event.at) || event.at < STARTED_AT) return;
  const key = `${deviceId}/${eventId}`;
  if (seenEventIds.has(key)) return;
  seenEventIds.add(key);
  if (seenEventIds.size > 20_000) seenEventIds.clear();

  await sendToOwner(deviceId, event);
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
      const sent = await sendToOwner(deviceId, null, { offline: true });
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

console.info('AquaSense push worker is listening for device events.');
