export const DEFAULT_PREFS = {
  tankFull: true,
  motorStarted: true,
  faults: true,
  batteryLow: true,
  deviceOffline: true,
  leak: true,
  pumpHealth: true,
};

export const COPY = {
  en: {
    tankFullTitle: 'Tank full',
    tankFullBody: (name, pct, min) => `${name} filled to ${pct}%. Motor stopped after ${min} min.`,
    motorTitle: 'Scheduled fill started',
    motorBody: (name, pct) => `${name} is at ${pct}%.`,
    faultTitle: 'Motor stopped — attention needed',
    faultBody: (fault) => fault,
    batteryTitle: 'Tank sensor battery low',
    batteryBody: 'Replace soon to avoid interruptions.',
    nodeOfflineTitle: 'Tank sensor offline',
    nodeOfflineBody: (name) => `${name} lost contact with the tank sensor. Auto refill is paused until it reconnects.`,
    offlineTitle: (name) => `${name} controller offline`,
    offlineBody: 'Check power and Wi-Fi.',
    leakTitle: 'Possible leak',
    leakBody: (name, pct) =>
      `${name} lost ${pct}% overnight with the pump off, two nights in a row. Check taps, toilet tanks and pipes.`,
    slowTitle: 'Pump is filling slower',
    slowBody: (name, pct) =>
      `${name} now fills ${pct}% slower than usual. Check the pump filter and the water supply.`,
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
    nodeOfflineTitle: 'टैंक सेंसर ऑफ़लाइन है',
    nodeOfflineBody: (name) => `${name} में टैंक सेंसर से संपर्क टूट गया है। दोबारा जुड़ने तक अपने आप भरना रुका रहेगा।`,
    offlineTitle: (name) => `${name} कंट्रोलर ऑफ़लाइन है`,
    offlineBody: 'बिजली और वाई-फ़ाई जाँचें।',
    leakTitle: 'रिसाव हो सकता है',
    leakBody: (name, pct) =>
      `${name} में लगातार दो रात, पंप बंद रहते हुए, पानी ${pct}% कम हुआ। नल, फ्लश टंकी और पाइप जाँचें।`,
    slowTitle: 'पंप धीरे भर रहा है',
    slowBody: (name, pct) =>
      `${name} अब सामान्य से ${pct}% धीरे भर रही है। पंप का फ़िल्टर और पानी की सप्लाई जाँचें।`,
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
    nodeOfflineTitle: 'ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್ ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿದೆ',
    nodeOfflineBody: (name) => `${name} ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್ ಸಂಪರ್ಕ ಕಡಿತಗೊಂಡಿದೆ. ಮತ್ತೆ ಸಂಪರ್ಕಗೊಳ್ಳುವವರೆಗೆ ಸ್ವಯಂ ಭರ್ತಿ ನಿಂತಿರುತ್ತದೆ.`,
    offlineTitle: (name) => `${name} ಕಂಟ್ರೋಲರ್ ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿದೆ`,
    offlineBody: 'ವಿದ್ಯುತ್ ಮತ್ತು ವೈ-ಫೈ ಪರಿಶೀಲಿಸಿ.',
    leakTitle: 'ಸೋರಿಕೆ ಇರಬಹುದು',
    leakBody: (name, pct) =>
      `ಪಂಪ್ ಆಫ್ ಇದ್ದರೂ ${name} ನಲ್ಲಿ ಸತತ ಎರಡು ರಾತ್ರಿ ನೀರು ${pct}% ಕಡಿಮೆಯಾಗಿದೆ. ನಲ್ಲಿ, ಫ್ಲಶ್ ಟ್ಯಾಂಕ್ ಮತ್ತು ಪೈಪ್ ಪರಿಶೀಲಿಸಿ.`,
    slowTitle: 'ಪಂಪ್ ನಿಧಾನವಾಗಿ ತುಂಬಿಸುತ್ತಿದೆ',
    slowBody: (name, pct) =>
      `${name} ಈಗ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ${pct}% ನಿಧಾನವಾಗಿ ತುಂಬುತ್ತಿದೆ. ಪಂಪ್ ಫಿಲ್ಟರ್ ಮತ್ತು ನೀರಿನ ಸರಬರಾಜು ಪರಿಶೀಲಿಸಿ.`,
    faults: {
      LINK_LOST: 'ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್ ಸಂಪರ್ಕ ಕಡಿತಗೊಂಡಿದೆ. ಸುರಕ್ಷತೆಗಾಗಿ ಪಂಪ್ ನಿಲ್ಲಿಸಲಾಗಿದೆ.',
      SENSOR: 'ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್‌ನಿಂದ ಓದು ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಪರಿಶೀಲಿಸಿ.',
      MAX_RUN: 'ಪಂಪ್ ಹೆಚ್ಚು ಸಮಯ ಓಡಿದೆ. ಸೋರಿಕೆ ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.',
      NO_FLOW: 'ಪಂಪ್ ಓಡಿದರೂ ಟ್ಯಾಂಕ್ ಮಟ್ಟ ಏರಲಿಲ್ಲ. ನೀರಿನ ಮೂಲ ಮತ್ತು ವಾಲ್ವ್ ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.',
      POWER: 'ಪಂಪ್ ಆನ್ ಆದಾಗಲೆಲ್ಲಾ ಕಂಟ್ರೋಲರ್ ಮರುಪ್ರಾರಂಭವಾಯಿತು. ವಿದ್ಯುತ್ ಸರಬರಾಜು ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.',
    },
  },
};

export function localeFor(value) {
  return value === 'hi' || value === 'kn' ? value : 'en';
}

export function notificationFor(event, tankName, copy) {
  if (!event || typeof event !== 'object') return null;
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
  if (event.type === 'node_offline') {
    return { pref: 'faults', title: copy.nodeOfflineTitle, body: copy.nodeOfflineBody(tankName) };
  }
  if (event.type === 'node_battery_low') {
    return { pref: 'batteryLow', title: copy.batteryTitle, body: copy.batteryBody };
  }
  if (event.type === 'leak_suspected') {
    const dropPct = Number.isFinite(event.dropPct) ? Math.round(event.dropPct) : 0;
    return { pref: 'leak', title: copy.leakTitle, body: copy.leakBody(tankName, dropPct) };
  }
  if (event.type === 'pump_slow') {
    const slowerPct = Number.isFinite(event.slowerPct) ? Math.round(event.slowerPct) : 0;
    return { pref: 'pumpHealth', title: copy.slowTitle, body: copy.slowBody(tankName, slowerPct) };
  }
  return null;
}

export function householdRecipientUids(info, members) {
  const uids = new Set();
  if (typeof info?.ownerUid === 'string' && info.ownerUid) uids.add(info.ownerUid);
  if (members && typeof members === 'object') {
    for (const [uid, entry] of Object.entries(members)) {
      if (uid && entry) uids.add(uid);
    }
  }
  return [...uids];
}

export function buildHouseholdTargets({
  deviceId,
  info,
  members,
  usersByUid,
  event = null,
  offline = false,
}) {
  const tankName = info?.name || deviceId;
  const uids = householdRecipientUids(info, members);
  const seenTokens = new Set();
  const targets = [];

  for (const uid of uids) {
    const user = usersByUid?.[uid] ?? {};
    const prefs = { ...DEFAULT_PREFS, ...(user.notificationPrefs ?? {}) };
    const copy = COPY[localeFor(user.notificationLocale)];
    const notification = offline
      ? {
          pref: 'deviceOffline',
          title: copy.offlineTitle(tankName),
          body: copy.offlineBody,
        }
      : notificationFor(event, tankName, copy);
    if (!notification || !prefs[notification.pref]) continue;

    for (const [tokenKey, record] of Object.entries(user.pushTokens ?? {})) {
      const token = record?.token;
      if (typeof token !== 'string' || !token.startsWith('ExponentPushToken[')) continue;
      if (seenTokens.has(token)) continue;
      seenTokens.add(token);
      targets.push({
        uid,
        tokenKey,
        message: {
          to: token,
          sound: 'default',
          title: notification.title,
          body: notification.body,
          priority: 'high',
          channelId: 'aquasense-alerts',
          data: { deviceId, route: '/' },
        },
      });
    }
  }

  return targets;
}

export function buildHouseholdMessages(args) {
  return buildHouseholdTargets(args).map((entry) => entry.message);
}
