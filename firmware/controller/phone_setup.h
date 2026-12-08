#pragma once

// Included after the controller's config, radio and state machine definitions.
#include <algorithm>
#include <vector>

static WebServer setupServer(80);
static bool setupAp = false;
static unsigned long setupDeadline = 0;
static unsigned long wifiDeadline = 0;
static String setupNonce;
static const char* wifiMessage = "";
static const char* wifiResult = "idle";       // app API: idle | testing | connected | failed
static String setupKey;                       // hotspot password: the app sends it with every API call
static String setupId;                        // "AQS-0A1B2C"

struct SetupNetwork {
  char ssid[33];
  char password[64];
};
static SetupNetwork savedNetwork = {};
static SetupNetwork pendingNetwork = {};
static bool setupRoutesRegistered = false;
static unsigned long wifiOfflineSince = 0;
static uint8_t savedWifiChan = 1;

static const char* wifiPassOrNull(const SetupNetwork& net) {
  return net.password[0] ? net.password : nullptr;
}

static bool hexText(const String& value, unsigned int length) {
  return value.length() == length &&
         strspn(value.c_str(), "0123456789abcdef") == length;
}

// provision <id> <hotspot key> [dev|prod <Firebase login>]  (line printed by tools/register-device.mjs)
static void provisionPhoneSetup(const String& args) {
  String part[5];
  int count = 0, from = 0;
  while (count < 5 && from < (int)args.length()) {
    int sp = args.indexOf(' ', from);
    if (sp < 0) sp = args.length();
    if (sp > from) part[count++] = args.substring(from, sp);
    from = sp + 1;
  }
  if (count != 2 && count != 4) {
    LOG("[SETUP] Use the provision line printed by tools/register-device.mjs"); return;
  }
  String id = part[0];
  String key = part[1];
  if (!id.startsWith("aqs-") || !hexText(id.substring(4), 6) || !hexText(key, 16)) {
    LOG("[SETUP] Invalid controller ID or hotspot password"); return;
  }
  if (count == 4 && !cloudProvision(part[2], part[3])) return;
  id.toUpperCase();
  struct { char id[11]; char key[17]; } label = {};
  id.toCharArray(label.id, sizeof(label.id));
  key.toCharArray(label.key, sizeof(label.key));
  if (prefs.putBytes("phoneLabel", &label, sizeof(label)) != sizeof(label)) {
    LOG("[SETUP] Could not save label to flash"); return;
  }
  LOG("[SETUP] Saved label for %s. Reboot to start its setup hotspot.", label.id);
}

static bool setupRequestAllowed() {
  if (setupServer.client().localIP() != WiFi.softAPIP()) {
    setupServer.send(403, "text/plain", "Join the AquaSense setup Wi-Fi first.");
    return false;
  }
  if (setupServer.method() == HTTP_POST && setupServer.arg("nonce") != setupNonce) {
    setupServer.send(403, "text/plain", "Reopen the setup page and try again.");
    return false;
  }
  return true;
}

static bool validSetupReading() {
  return cfg.nodeId && everHeardNode && millis() - setupReadingMs < 60000UL &&
         isfinite(setupDistanceCm) && setupDistanceCm >= SENSOR_BLIND_ZONE_CM &&
         setupDistanceCm <= 830.0f;
}

static void setupPage(const char* message = "") {
  String html = F("<!doctype html><html lang=en><meta charset=utf-8>"
                  "<meta name=viewport content='width=device-width,initial-scale=1'>"
                  "<title>AquaSense setup</title><style>"
                  "body{font:17px system-ui;max-width:30rem;margin:auto;padding:1rem;color:#10233a}"
                  "label{display:block;margin:.7rem 0}input:not([type=checkbox]),button{font:inherit;padding:.6rem;max-width:90%}"
                  "section{padding:.8rem 0;border-top:1px solid #ccd}</style>"
                  "<h1>AquaSense setup</h1>");
  if (*message) html += String("<p role=alert>") + message + "</p>";
  html += F("<section><h2>1. Connect home Wi-Fi</h2>");
  if (*wifiMessage) html += String("<p>") + wifiMessage + "</p>";
  if (wifiDeadline) html += F("<p><a href='/'>Check connection</a></p>");
  else {
    html += String("<form method=post action='/wifi'><input type=hidden name=nonce value='") + setupNonce + "'>";
    html += F("<label>Wi-Fi name <input name=ssid maxlength=32 required></label>"
              "<label>Wi-Fi password <input name=password type=password maxlength=63 autocomplete=off></label>"
              "<button>Connect</button></form>");
  }
  bool homeWifi = savedNetwork.ssid[0] && WiFi.status() == WL_CONNECTED && !wifiDeadline;
  if (homeWifi && !cfg.commissioned)
    html += F("<p><b>Next:</b> close this page, reconnect your phone to home Wi-Fi and open AquaSense. "
              "The app guides you through the tank setup.</p>");
  html += F("</section><section>");
  if (cfg.commissioned) {
    html += F("<h2>2. Tank</h2><p>Tank setup is already saved. Changing Wi-Fi keeps your tank settings.</p>");
  } else {
    html += F("<details><summary>Set up the tank here instead (only if the app cannot connect)</summary>");
  }
  if (cfg.commissioned) {
    // already said above
  } else if (!cfg.nodeId) {
    html += F("<p>No factory-paired sensor. Contact the installer.</p>");
  } else if (!validSetupReading()) {
    html += F("<p>Waiting for the paired sensor. Switch it off and on, then <a href='/'>check again</a>.</p>");
  } else {
    html += String("<p>Paired sensor ") + String(cfg.nodeId) + " is reporting. Distance: " +
            String(setupDistanceCm, 1) + " cm.</p>";
    html += String("<form method=post action='/activate'><input type=hidden name=nonce value='") + setupNonce + "'>";
    html += F("<label>Empty: distance from sensor to outlet level (cm)"
              "<input name=empty type=number min=45 max=800 step=0.1 required></label>"
              "<label>Full: distance from sensor to desired full waterline (cm)"
              "<input name=full type=number min=25 max=780 step=0.1 required></label>"
              "<p>Keep the full waterline at least 5 cm below the overflow. "
              "The empty distance must be at least 20 cm greater than the full distance.</p>"
              "<label>Estimated time to fill an empty tank (minutes) "
              "<input name=minutes type=number min=4 max=160 required></label>");
    html += String("<p>Automatic refill starts at ") + String(cfg.startPct) + "% and stops at " +
            String(cfg.stopPct) + "% when enabled.</p>";
    html += F("<label><input name=auto type=checkbox> Enable automatic refill</label>"
              "<p id=level aria-live=polite></p><button>Save and activate</button></form>"
              "<script>const f=document.forms[document.forms.length-1],out=document.getElementById('level');"
              "f.oninput=()=>{const e=+f.empty.value,s=+f.full.value;"
              "out.textContent=e-s>=20&&s>=25?'Estimated current level: '+Math.round(Math.max(0,Math.min(100,100*(e-");
    html += String(setupDistanceCm, 1);
    html += F(")/(e-s))))+'%':'';};</script>");
  }
  if (!cfg.commissioned) html += F("</details>");
  html += F("</section>");
  if ((cfg.commissioned || homeWifi) && !wifiDeadline) {
    html += String("<form method=post action='/finish'><input type=hidden name=nonce value='") +
            setupNonce + "'><button>Close setup hotspot</button></form>";
  }
  html += F("<p>When finished, reconnect your phone to home Wi-Fi and return to AquaSense.</p></html>");
  setupServer.sendHeader("Cache-Control", "no-store");
  setupServer.sendHeader("X-Frame-Options", "DENY");
  setupServer.send(200, "text/html; charset=utf-8", html);
}

// Starts a 25 s test of a home Wi-Fi (page and app). Saved only if it connects.
// Returns nullptr when the test started, else a message for the page.
static const char* beginWifiTest(const String& ssid, const String& password) {
  if (wifiDeadline) return "A connection test is already running.";
  if (!ssid.length() || ssid.length() > 32 || password.length() > 63 ||
      (password.length() && password.length() < 8))
    return "Check the Wi-Fi name and password.";
  ssid.toCharArray(pendingNetwork.ssid, sizeof(pendingNetwork.ssid));
  password.toCharArray(pendingNetwork.password, sizeof(pendingNetwork.password));
  WiFi.scanDelete();
  // Disconnect even when WL_DISCONNECTED so an out-of-range saved Wi-Fi stops retrying first.
  WiFi.disconnect(false, false, 500);
  delay(50);
  WiFi.begin(pendingNetwork.ssid, wifiPassOrNull(pendingNetwork));
  wifiDeadline = millis() + 25000UL;
  wifiMessage = "Connecting. Wait a few seconds, then check the connection.";
  wifiResult = "testing";
  return nullptr;
}

static void setupWifi() {
  if (!setupRequestAllowed()) return;
  const char* error = beginWifiTest(setupServer.arg("ssid"), setupServer.arg("password"));
  setupPage(error ? error : "");
}

// ---- JSON API for the AquaSense app (Wi-Fi setup without a browser) ------------------------
// Only for phones on this hotspot, and only with the hotspot password in X-AquaSense-Key
// (a web page in the phone's browser cannot add that header, so it cannot change the Wi-Fi).
static void apiSend(int code, JsonDocument& doc) {
  String out;
  serializeJson(doc, out);
  setupServer.sendHeader("Cache-Control", "no-store");
  setupServer.send(code, "application/json", out);
}
static void apiError(int code, const char* error) {
  JsonDocument doc;
  doc["error"] = error;
  apiSend(code, doc);
}
static bool apiAllowed() {
  if (setupServer.client().localIP() != WiFi.softAPIP()) { apiError(403, "join_setup_wifi"); return false; }
  if (!setupKey.length() || setupServer.header("X-AquaSense-Key") != setupKey) {
    apiError(401, "wrong_key"); return false;
  }
  return true;
}
static bool homeWifiConnected() {
  return savedNetwork.ssid[0] && WiFi.status() == WL_CONNECTED && WiFi.SSID() == savedNetwork.ssid;
}

static void apiInfo() {
  if (!apiAllowed()) return;
  JsonDocument doc;
  doc["id"] = setupId;
  doc["fw"] = FW_VERSION;
  doc["setupDone"] = cfg.commissioned != 0;
  doc["sensorPaired"] = cfg.nodeId != 0;
  if (validSetupReading()) doc["distanceCm"] = lroundf(setupDistanceCm); else doc["distanceCm"] = nullptr;
  doc["wifi"]["ssid"] = savedNetwork.ssid;
  doc["wifi"]["connected"] = homeWifiConnected();
  apiSend(200, doc);
}

// The controller scans (it only sees 2.4 GHz networks, the ones it can join). The first call starts
// a scan and answers {scanning:true}; the app asks again until the list comes back.
static bool scanPausedHome = false;   // rejoining the saved Wi-Fi is paused for a search
static uint32_t scanPausedAtMs = 0;

static void apiScan() {
  if (!apiAllowed()) return;
  JsonDocument doc;
  int n = WiFi.scanComplete();
  if (n == WIFI_SCAN_FAILED) {
    // A saved home Wi-Fi that is out of range (controller moved, router changed) keeps the radio
    // busy rejoining it, and the ESP32 then refuses to search: pause that while searching.
    // (1.8.1 fix: the app showed "No networks found" and "The controller did not answer".)
    if (WiFi.status() != WL_CONNECTED && !wifiDeadline) {
      WiFi.disconnect(false, false);
      scanPausedHome = true;
      scanPausedAtMs = millis();
    }
    if (!WiFi.scanNetworks(true, false)) {
      if (scanPausedHome && !wifiDeadline && savedNetwork.ssid[0])
        WiFi.begin(savedNetwork.ssid, wifiPassOrNull(savedNetwork));
      scanPausedHome = false;
      doc["scanning"] = false;
      doc["networks"].to<JsonArray>();
      apiSend(200, doc);
      return;
    }
    n = WiFi.scanComplete();
  }
  if (n < 0) { doc["scanning"] = true; apiSend(200, doc); return; }
  std::vector<int> order;
  for (int i = 0; i < n; i++) order.push_back(i);
  std::sort(order.begin(), order.end(), [](int a, int b) { return WiFi.RSSI(a) > WiFi.RSSI(b); });
  doc["scanning"] = false;
  JsonArray list = doc["networks"].to<JsonArray>();
  for (int i : order) {
    String name = WiFi.SSID(i);
    if (!name.length()) continue;                 // hidden network
    bool seen = false;
    for (JsonObject x : list) seen |= name == (const char*)x["ssid"];
    if (seen) continue;                           // same name on several access points: strongest
    JsonObject x = list.add<JsonObject>();
    x["ssid"] = name;
    x["rssi"] = WiFi.RSSI(i);
    x["secure"] = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
    if (list.size() >= 20) break;
  }
  WiFi.scanDelete();
  apiSend(200, doc);
  // The list is out: try the saved Wi-Fi again (unless the app is testing a new one)
  if (scanPausedHome && !wifiDeadline && savedNetwork.ssid[0] && WiFi.status() != WL_CONNECTED)
    WiFi.begin(savedNetwork.ssid, wifiPassOrNull(savedNetwork));
  scanPausedHome = false;
}

static void apiWifiPost() {
  if (!apiAllowed()) return;
  JsonDocument body;
  if (deserializeJson(body, setupServer.arg("plain"))) { apiError(400, "bad_request"); return; }
  const char* error = beginWifiTest(String(body["ssid"] | ""), String(body["password"] | ""));
  if (error) { apiError(wifiDeadline ? 409 : 400, wifiDeadline ? "busy" : "invalid"); return; }
  JsonDocument doc;
  doc["state"] = wifiResult;
  apiSend(200, doc);
}

static void apiWifiGet() {
  if (!apiAllowed()) return;
  JsonDocument doc;
  doc["state"] = (!strcmp(wifiResult, "idle") && homeWifiConnected()) ? "connected" : wifiResult;
  doc["ssid"] = wifiDeadline ? pendingNetwork.ssid : savedNetwork.ssid;
  apiSend(200, doc);
}

static void apiFinish() {
  if (!apiAllowed()) return;
  if (wifiDeadline || (!cfg.commissioned && !homeWifiConnected())) { apiError(409, "wifi_not_connected"); return; }
  JsonDocument doc;
  doc["closing"] = true;
  apiSend(200, doc);
  setupDeadline = millis() + 2000;                // let the answer go out first
}

static float setupNumber(const char* field) {
  String text = setupServer.arg(field);
  char* end = nullptr;
  float value = strtof(text.c_str(), &end);
  return text.length() && end == text.c_str() + text.length() && isfinite(value) ? value : NAN;
}

// First-time tank setup, from the app (`activate` command) or from this page. Same checks for both;
// the pump can run only after this succeeds. Returns nullptr when saved, else the app RejectReason.
static const char* commissionTank(float emptyCm, float fullCm, float minutes, int startPct,
                                  int stopPct, bool autoRefill, const char* from) {
  if (cfg.commissioned || state != State::SETUP) return "already_set_up";
  if (wiz != WZ_OFF)                              return "startup_delay";   // Serial setup running
  if (!cfg.nodeId)                                return "not_paired";
  if (!validSetupReading())                       return "no_reading";
  if (!isfinite(emptyCm) || !isfinite(fullCm) ||
      !(minutes >= 4 && minutes <= 160 && floorf(minutes) == minutes) ||
      startPct < 0 || startPct > 100 || stopPct < 0 || stopPct > 100)
    return "invalid_settings";
  Config next = cfg;
  next.emptyCm = emptyCm;
  next.fullCm = fullCm;
  next.startPct = (uint8_t)startPct;
  next.stopPct = (uint8_t)stopPct;
  next.maxRunMin = (uint16_t)ceilf(minutes * 1.5f);
  if (next.noRiseMin >= next.maxRunMin) next.noRiseMin = next.maxRunMin - 1;   // NO_FLOW fits inside
  next.autoRefill = autoRefill ? 1 : 0;
  next.commissioned = 1;
  String error;
  if (!validateConfig(next, error) || setupDistanceCm > next.emptyCm + 30) {
    LOG("[SETUP] Tank setup from %s refused: %s", from, error.length() ? error.c_str() : "reading beyond empty");
    return "invalid_settings";
  }
  if (prefs.putBytes("cfg", &next, sizeof(next)) != sizeof(next)) return "fault";
  cfg = next;
  cloudSettingsChanged();                       // the app shows the saved settings
  lastDistanceCm = setupDistanceCm;
  lastLevelPct = distanceToLevel(lastDistanceCm);
  lastReadingValid = !isnan(lastLevelPct);
  lowCount = fullCount = 0;
  enterState(State::RESTING);
  LOG("[SETUP] Tank setup saved from %s: empty %.0f cm, full %.0f cm, start %u%% stop %u%%, auto refill %s",
      from, cfg.emptyCm, cfg.fullCm, cfg.startPct, cfg.stopPct, cfg.autoRefill ? "on" : "off");
  addEvent("Tank setup completed (%s)", from);
  return nullptr;
}

static void activateFromPhone() {
  if (!setupRequestAllowed()) return;
  const char* why = commissionTank(setupNumber("empty"), setupNumber("full"), setupNumber("minutes"),
                                   cfg.startPct, cfg.stopPct, setupServer.hasArg("auto"), "setup page");
  if (!why) { setupPage("Tank setup saved."); return; }
  if (!strcmp(why, "no_reading") || !strcmp(why, "not_paired"))
    setupPage("Setup cannot be saved now. Check for a fresh sensor reading.");
  else if (!strcmp(why, "invalid_settings"))
    setupPage("Check the measurements and fill time (4 to 160 minutes). The live distance must be within the tank range.");
  else if (!strcmp(why, "fault"))
    setupPage("Could not save settings. Please try again.");
  else
    setupPage("Setup cannot be saved now.");
}

static void openSetupHotspot(uint32_t durationMs = 15 * 60000UL) {
  if (!setupId.length() || !setupKey.length()) return;
  if (!(WiFi.getMode() & WIFI_AP)) WiFi.mode(WIFI_AP_STA);
  int apChan = WiFi.status() == WL_CONNECTED ? WiFi.channel() : (int)savedWifiChan;
  if (apChan < 1 || apChan > 13) apChan = 1;
  setupAp = WiFi.softAP(String("AquaSense-") + setupId.substring(4), setupKey, apChan, false, 1);
  if (!setupAp) return;
  char nonce[17];
  snprintf(nonce, sizeof(nonce), "%08lx%08lx", (unsigned long)esp_random(), (unsigned long)esp_random());
  setupNonce = nonce;
  setupDeadline = millis() + durationMs;
  if (!setupRoutesRegistered) {
    setupServer.on("/", HTTP_GET, [] { if (setupRequestAllowed()) setupPage(); });
    setupServer.on("/wifi", HTTP_POST, setupWifi);
    setupServer.on("/activate", HTTP_POST, activateFromPhone);
    setupServer.on("/api/info", HTTP_GET, apiInfo);
    setupServer.on("/api/scan", HTTP_GET, apiScan);
    setupServer.on("/api/wifi", HTTP_GET, apiWifiGet);
    setupServer.on("/api/wifi", HTTP_POST, apiWifiPost);
    setupServer.on("/api/finish", HTTP_POST, apiFinish);
    static const char* headerKeys[] = { "X-AquaSense-Key" };
    setupServer.collectHeaders(headerKeys, 1);
    setupServer.on("/finish", HTTP_POST, [] {
      if (!setupRequestAllowed()) return;
      bool homeWifi = savedNetwork.ssid[0] && WiFi.status() == WL_CONNECTED;
      if ((!cfg.commissioned && !homeWifi) || wifiDeadline) {
        setupPage("Connect home Wi-Fi before closing the hotspot."); return;
      }
      setupServer.send(200, "text/plain", "Setup hotspot is closing. Reconnect to home Wi-Fi and return to AquaSense.");
      setupDeadline = millis() + 2000;
    });
    setupRoutesRegistered = true;
  }
  setupServer.begin();
  LOG("[SETUP] Hotspot AquaSense-%s available for 15 minutes", setupId.substring(4).c_str());
}

static void startPhoneSetup() {
  struct { char id[11]; char key[17]; } label = {};
  prefs.getBytes("phoneLabel", &label, sizeof(label));
  prefs.getBytes("homeWifi", &savedNetwork, sizeof(savedNetwork));
  savedWifiChan = prefs.getUChar("wifiChan", 1);
  if (savedWifiChan < 1 || savedWifiChan > 13) savedWifiChan = 1;
  WiFi.persistent(false);
  WiFi.setSleep(false);
  if (label.id[0] && label.key[0]) {
    setupKey = label.key;
    setupId = label.id;
    WiFi.mode(WIFI_AP_STA);
    // Short 2-min window on boot when home Wi-Fi is already saved, avoiding prolonged AP+STA interference.
    openSetupHotspot(cfg.commissioned && savedNetwork.ssid[0] ? 2 * 60000UL : 15 * 60000UL);
  }
  if (!setupAp) WiFi.mode(savedNetwork.ssid[0] ? WIFI_STA : WIFI_OFF);
  if (savedNetwork.ssid[0]) {
    WiFi.begin(savedNetwork.ssid, wifiPassOrNull(savedNetwork));
    WiFi.setSleep(false);
    wifiMessage = "Previously saved Wi-Fi settings are available.";
  }
}

// Serial `wifi` (1.8.2): set the home Wi-Fi over the USB cable when the phone setup can't be used.
//   wifi                     saved network, connection, last test
//   wifi scan                networks the controller can see (2.4 GHz only)
//   wifi <name>|<password>   the same 25 s test as the app; saved only if it connects
// handleCommand() passes the text as typed (Wi-Fi names and passwords keep their capitals).
static void wifiCommand(const String& rest) {
  if (!rest.length() || rest.equalsIgnoreCase("status")) {
    bool on = WiFi.status() == WL_CONNECTED;
    Serial.printf(" Saved Wi-Fi : %s\n", savedNetwork.ssid[0] ? savedNetwork.ssid : "(none)");
    Serial.printf(" Status      : %s", on ? "connected" : "not connected");
    if (on) Serial.printf("  to '%s'  IP %s  signal %d dBm", WiFi.SSID().c_str(),
                          WiFi.localIP().toString().c_str(), WiFi.RSSI());
    Serial.printf("\n Last test   : %s - %s\n", wifiResult, wifiMessage);
    return;
  }
  if (rest.equalsIgnoreCase("scan")) {
    // rejoining an out-of-range saved Wi-Fi blocks the search: pause it, as apiScan() does
    if (WiFi.status() != WL_CONNECTED && !wifiDeadline) WiFi.disconnect(false, false);
    WiFi.scanDelete();
    int n = WiFi.scanNetworks(true, false);
    if (n == WIFI_SCAN_RUNNING) {
      unsigned long waitStart = millis();
      while (n == WIFI_SCAN_RUNNING && millis() - waitStart < 10000UL) {
        radioService();
        esp_task_wdt_reset();
        delay(20);
        n = WiFi.scanComplete();
      }
    }
    if (n < 0) {
      LOG("[WIFI] Search failed (%d) - try again", n);
    } else {
      LOG("[WIFI] %d network(s) (2.4 GHz):", n);
      for (int i = 0; i < n; i++)
        Serial.printf("   %-32s %4d dBm  channel %2d%s\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i),
                      WiFi.channel(i), WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "  (open)" : "");
    }
    WiFi.scanDelete();
    if (WiFi.status() != WL_CONNECTED && !wifiDeadline && savedNetwork.ssid[0])
      WiFi.begin(savedNetwork.ssid, wifiPassOrNull(savedNetwork));
    return;
  }
  int bar = rest.lastIndexOf('|');
  if (bar < 0) { LOG("[WIFI] Use: wifi | wifi scan | wifi <name>|<password>"); return; }
  const char* err = beginWifiTest(rest.substring(0, bar), rest.substring(bar + 1));
  if (err) LOG("[WIFI] %s", err);
  else LOG("[WIFI] Testing '%s' for up to 25 s...", pendingNetwork.ssid);
}

static void servicePhoneSetup() {
  if (scanPausedHome && !wifiDeadline && savedNetwork.ssid[0] &&
      WiFi.scanComplete() != WIFI_SCAN_RUNNING && (long)(millis() - scanPausedAtMs) >= 15000L) {
    if (WiFi.status() != WL_CONNECTED) WiFi.begin(savedNetwork.ssid, wifiPassOrNull(savedNetwork));
    scanPausedHome = false;
  }
  if (wifiDeadline) {
    if (WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress() &&
        WiFi.SSID() == pendingNetwork.ssid) {
      if (prefs.putBytes("homeWifi", &pendingNetwork, sizeof(pendingNetwork)) == sizeof(pendingNetwork)) {
        savedNetwork = pendingNetwork;
        wifiMessage = "Connected to home Wi-Fi.";
        wifiResult = "connected";
        LOG("[WIFI] Connected to '%s' (signal %d dBm) - saved", savedNetwork.ssid, WiFi.RSSI());
      } else {
        WiFi.disconnect();
        if (savedNetwork.ssid[0]) WiFi.begin(savedNetwork.ssid, wifiPassOrNull(savedNetwork));
        wifiMessage = "Connected, but could not save Wi-Fi. Please try again.";
        wifiResult = "failed";
      }
      wifiDeadline = 0;
      pendingNetwork = {};
    } else if ((long)(millis() - wifiDeadline) >= 0) {
      WiFi.disconnect();
      if (savedNetwork.ssid[0]) WiFi.begin(savedNetwork.ssid, wifiPassOrNull(savedNetwork));
      wifiDeadline = 0;
      pendingNetwork = {};
      wifiMessage = "Could not connect. Check the Wi-Fi name and password and try again.";
      wifiResult = "failed";
      LOG("[WIFI] Could not connect - check the Wi-Fi name and password (2.4 GHz only)");
    }
  }
  if (WiFi.status() == WL_CONNECTED) {
    int ch = WiFi.channel();
    if (ch >= 1 && ch <= 13 && ch != savedWifiChan) {
      savedWifiChan = (uint8_t)ch;
      prefs.putUChar("wifiChan", savedWifiChan);
    }
  }
  if (!setupAp) {
    // Reopen the setup hotspot automatically if saved Wi-Fi drops for 60 s so family can switch networks.
    if (savedNetwork.ssid[0] && WiFi.status() != WL_CONNECTED && !wifiDeadline && !relayOn) {
      if (!wifiOfflineSince) wifiOfflineSince = millis();
      else if ((long)(millis() - wifiOfflineSince) >= 60000L) {
        wifiOfflineSince = 0;
        openSetupHotspot();
      }
    } else {
      wifiOfflineSince = 0;
    }
    return;
  }
  if ((long)(millis() - setupDeadline) >= 0) {
    setupServer.stop();
    WiFi.softAPdisconnect(true);
    setupAp = false;
    return;
  }
  // The HTTP parser can wait for a slow phone. Never service it with the relay on.
  if (!relayOn) setupServer.handleClient();
}
