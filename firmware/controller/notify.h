#pragma once
// ============================================================================
//  PUSH NOTIFICATIONS FROM THE CONTROLLER  (controller 1.6.0+, spec section 10)
// ============================================================================
// After an event reaches Firebase, the controller itself sends the owner's alert through the
// Expo Push API (no server needed; Expo holds the FCM key). Same alerts, texts (EN/HI/KN),
// channel and tap data as server/worker.mjs:
//   motor_off + tank_full -> tankFull    motor_on + schedule -> motorStarted
//   fault_raised          -> faults      node_battery_low    -> batteryLow
//   leak_suspected        -> leak        pump_slow           -> pumpHealth   (1.8.0, insights.h)
// Each time it reads the owner (info/ownerUid), the tank name, and the owner's alert switches,
// language and phone tokens (rules: a controller may read only its own owner's). An alert
// switched off, an unclaimed tank or an event older than 30 min (sent late after a Wi-Fi
// outage) sends nothing. "Controller offline" still needs a server (the controller can't send it).
//
// Included by cloud_sync.h (uses its REST helpers). Runs on core 0 only.

#define NOTIFY_MAX_AGE_MS   (30UL * 60000UL)
#define NOTIFY_EXPO_URL     "https://exp.host/--/api/v2/push/send"

enum NotifyLang : uint8_t { LANG_EN, LANG_HI, LANG_KN };

struct NotifyCopy {
  const char* tankFullTitle;
  const char* tankFullBody;      // name, pct, minutes
  const char* motorTitle;
  const char* motorBody;         // name, pct
  const char* faultTitle;
  const char* batteryTitle;
  const char* batteryBody;
  const char* faultLinkLost;
  const char* faultSensor;
  const char* faultMaxRun;
  const char* faultNoFlow;
  const char* faultPower;
  const char* leakTitle;
  const char* leakBody;          // name, drop %
  const char* slowTitle;
  const char* slowBody;          // name, slower %
};

static const NotifyCopy NOTIFY_COPY[3] = {
  { "Tank full",
    "%s filled to %s%%. Motor stopped after %d min.",
    "Scheduled fill started",
    "%s is at %s%%.",
    "Motor stopped \xE2\x80\x94 attention needed",
    "Tank sensor battery low",
    "Replace soon to avoid interruptions.",
    "Lost contact with the tank sensor. Pump stopped for safety.",
    "No reading from the tank sensor. Please check it.",
    "The pump ran too long. Check for leaks, then reset.",
    "The pump ran but the tank level did not rise. Check the water source and valve, then reset.",
    "The controller restarted each time the pump switched on. Check its power supply, then reset.",
    "Possible leak",
    "%s lost %d%% overnight with the pump off, two nights in a row. Check taps, toilet tanks and pipes.",
    "Pump is filling slower",
    "%s now fills %d%% slower than usual. Check the pump filter and the water supply." },
  { "टंकी भर गई",
    "%s %s%% भर गई। मोटर %d मिनट बाद रुकी।",
    "अनुसूचित भराव शुरू हुआ",
    "%s का स्तर %s%% है।",
    "मोटर रुक गई — ध्यान दें",
    "टैंक सेंसर की बैटरी कम है",
    "रुकावट से बचने के लिए जल्द बदलें।",
    "टैंक सेंसर से संपर्क टूट गया। सुरक्षा के लिए पंप रोक दिया गया।",
    "टैंक सेंसर की रीडिंग नहीं मिल रही। कृपया जाँचें।",
    "पंप बहुत देर चला। रिसाव जाँचें, फिर रीसेट करें।",
    "पंप चला, पर टंकी का स्तर नहीं बढ़ा। पानी का स्रोत और वाल्व जाँचें, फिर रीसेट करें।",
    "पंप चालू होते ही कंट्रोलर बार-बार रीस्टार्ट हुआ। बिजली सप्लाई जाँचें, फिर रीसेट करें।",
    "रिसाव हो सकता है",
    "%s में लगातार दो रात, पंप बंद रहते हुए, पानी %d%% कम हुआ। नल, फ्लश टंकी और पाइप जाँचें।",
    "पंप धीरे भर रहा है",
    "%s अब सामान्य से %d%% धीरे भर रही है। पंप का फ़िल्टर और पानी की सप्लाई जाँचें।" },
  { "ಟ್ಯಾಂಕ್ ತುಂಬಿದೆ",
    "%s %s%% ತುಂಬಿದೆ. ಮೋಟಾರ್ %d ನಿಮಿಷಗಳ ನಂತರ ನಿಂತಿದೆ.",
    "ನಿಗದಿತ ಭರ್ತಿ ಪ್ರಾರಂಭವಾಗಿದೆ",
    "%s ಈಗ %s%% ಮಟ್ಟದಲ್ಲಿದೆ.",
    "ಮೋಟಾರ್ ನಿಂತಿದೆ — ಗಮನ ಅಗತ್ಯ",
    "ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್ ಬ್ಯಾಟರಿ ಕಡಿಮೆಯಾಗಿದೆ",
    "ಅಡಚಣೆ ತಪ್ಪಿಸಲು ಶೀಘ್ರದಲ್ಲೇ ಬದಲಾಯಿಸಿ.",
    "ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್ ಸಂಪರ್ಕ ಕಡಿತಗೊಂಡಿದೆ. ಸುರಕ್ಷತೆಗಾಗಿ ಪಂಪ್ ನಿಲ್ಲಿಸಲಾಗಿದೆ.",
    "ಟ್ಯಾಂಕ್ ಸೆನ್ಸರ್‌ನಿಂದ ಓದು ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಪರಿಶೀಲಿಸಿ.",
    "ಪಂಪ್ ಹೆಚ್ಚು ಸಮಯ ಓಡಿದೆ. ಸೋರಿಕೆ ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.",
    "ಪಂಪ್ ಓಡಿದರೂ ಟ್ಯಾಂಕ್ ಮಟ್ಟ ಏರಲಿಲ್ಲ. ನೀರಿನ ಮೂಲ ಮತ್ತು ವಾಲ್ವ್ ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.",
    "ಪಂಪ್ ಆನ್ ಆದಾಗಲೆಲ್ಲಾ ಕಂಟ್ರೋಲರ್ ಮರುಪ್ರಾರಂಭವಾಯಿತು. ವಿದ್ಯುತ್ ಸರಬರಾಜು ಪರಿಶೀಲಿಸಿ, ನಂತರ ಮರುಹೊಂದಿಸಿ.",
    "ಸೋರಿಕೆ ಇರಬಹುದು",
    "ಪಂಪ್ ಆಫ್ ಇದ್ದರೂ %s ನಲ್ಲಿ ಸತತ ಎರಡು ರಾತ್ರಿ ನೀರು %d%% ಕಡಿಮೆಯಾಗಿದೆ. ನಲ್ಲಿ, ಫ್ಲಶ್ ಟ್ಯಾಂಕ್ ಮತ್ತು ಪೈಪ್ ಪರಿಶೀಲಿಸಿ.",
    "ಪಂಪ್ ನಿಧಾನವಾಗಿ ತುಂಬಿಸುತ್ತಿದೆ",
    "%s ಈಗ ಸಾಮಾನ್ಯಕ್ಕಿಂತ %d%% ನಿಧಾನವಾಗಿ ತುಂಬುತ್ತಿದೆ. ಪಂಪ್ ಫಿಲ್ಟರ್ ಮತ್ತು ನೀರಿನ ಸರಬರಾಜು ಪರಿಶೀಲಿಸಿ." },
};

// Which alert switch an event belongs to (nullptr = no notification)
static const char* notifyPref(const CloudEvent& e) {
  if (!strcmp(e.type, "motor_off") && e.stopReason && !strcmp(e.stopReason, "tank_full")) return "tankFull";
  if (!strcmp(e.type, "motor_on") && e.startReason && !strcmp(e.startReason, "schedule")) return "motorStarted";
  if (!strcmp(e.type, "fault_raised")) return "faults";
  if (!strcmp(e.type, "node_battery_low")) return "batteryLow";
  if (!strcmp(e.type, "leak_suspected")) return "leak";
  if (!strcmp(e.type, "pump_slow")) return "pumpHealth";
  return nullptr;
}

static const char* notifyFaultText(const NotifyCopy& c, const char* fault) {
  if (fault && !strcmp(fault, "LINK_LOST")) return c.faultLinkLost;
  if (fault && !strcmp(fault, "MAX_RUN"))   return c.faultMaxRun;
  if (fault && !strcmp(fault, "NO_FLOW"))   return c.faultNoFlow;
  if (fault && !strcmp(fault, "POWER"))     return c.faultPower;
  return c.faultSensor;
}

// GET a database path (outside this device's own node) as JSON. false = network problem.
static bool notifyGet(const String& path, JsonDocument& out) {
  String resp;
  String url = String("https://") + cloudProject->dbHost + path + ".json?auth=" + cloudToken;
  int code = cloudRequest(cloudDbClient, true, "GET", url, "", &resp);
  if (code <= 0 || code == 401 || code >= 500) return false;
  out.clear();
  if (code == 200) deserializeJson(out, resp);   // anything else (e.g. 403) = nothing to read
  return true;
}

// Sends the owner's alert for an event that has just been saved. Never blocks the event upload:
// a failure is logged and the alert is skipped (alerts are a convenience, the history has it all).
static void notifyForEvent(const CloudEvent& e) {
  const char* pref = notifyPref(e);
  if (!pref) return;
  if ((uint32_t)(millis() - e.ms) > NOTIFY_MAX_AGE_MS) {
    LOG("[NOTIFY] %s is older than 30 min - no alert", e.type);
    return;
  }

  JsonDocument info, prefs, locale, tokens;
  if (!notifyGet(String("/devices/") + cloudDeviceId + "/info", info)) return;
  const char* owner = info["ownerUid"] | "";
  if (!owner[0]) return;                                   // nobody has added this tank yet
  String user = String("/users/") + owner;
  if (!notifyGet(user + "/notificationPrefs", prefs) || !notifyGet(user + "/pushTokens", tokens) ||
      !notifyGet(user + "/notificationLocale", locale)) {
    LOG("[NOTIFY] Could not read the owner's alert settings - %s alert skipped", pref);
    return;
  }
  if (!(prefs[pref] | true)) return;                       // switched off (missing = on, like the app)

  const char* lang = locale.as<const char*>();
  NotifyLang l = (lang && !strcmp(lang, "hi")) ? LANG_HI : (lang && !strcmp(lang, "kn")) ? LANG_KN : LANG_EN;
  const NotifyCopy& c = NOTIFY_COPY[l];
  String name = info["name"] | cloudDeviceId;
  char pct[8];
  if (isnan(e.levelPct)) strlcpy(pct, "\xE2\x80\x94", sizeof(pct)); else snprintf(pct, sizeof(pct), "%ld", lroundf(e.levelPct));

  const char* title;
  char body[512];
  if (!strcmp(pref, "tankFull")) {
    title = c.tankFullTitle;
    int min = (int)((e.ranSec + 30) / 60);
    snprintf(body, sizeof(body), c.tankFullBody, name.c_str(), pct, min < 1 ? 1 : min);
  } else if (!strcmp(pref, "motorStarted")) {
    title = c.motorTitle;
    snprintf(body, sizeof(body), c.motorBody, name.c_str(), pct);
  } else if (!strcmp(pref, "faults")) {
    title = c.faultTitle;
    strlcpy(body, notifyFaultText(c, e.fault), sizeof(body));
  } else if (!strcmp(pref, "leak")) {
    title = c.leakTitle;
    snprintf(body, sizeof(body), c.leakBody, name.c_str(), (int)e.amount);
  } else if (!strcmp(pref, "pumpHealth")) {
    title = c.slowTitle;
    snprintf(body, sizeof(body), c.slowBody, name.c_str(), (int)e.amount);
  } else {
    title = c.batteryTitle;
    strlcpy(body, c.batteryBody, sizeof(body));
  }

  JsonDocument msgs;
  JsonArray list = msgs.to<JsonArray>();
  if (tokens.is<JsonObject>()) {
    for (JsonPair t : tokens.as<JsonObject>()) {
      const char* to = t.value()["token"] | "";
      if (strncmp(to, "ExponentPushToken[", 18) != 0) continue;
      JsonObject m = list.add<JsonObject>();
      m["to"] = to;
      m["sound"] = "default";
      m["title"] = title;
      m["body"] = body;
      m["priority"] = "high";
      m["channelId"] = "aquasense-alerts";
      m["data"]["deviceId"] = cloudDeviceId;
      m["data"]["route"] = "/";
    }
  }
  if (list.size() == 0) return;                            // no phone registered
  String payload, resp;
  serializeJson(msgs, payload);
  int code = cloudRequest(cloudAuthClient, false, "POST", NOTIFY_EXPO_URL, payload, &resp);
  if (code == 200) LOG("[NOTIFY] '%s' sent to %u phone(s)", title, (unsigned)list.size());
  else LOG("[NOTIFY] Expo refused the '%s' alert (HTTP %d)", title, code);
}
