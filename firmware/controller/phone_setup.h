#pragma once

// Included after the controller's config, radio and state machine definitions.
static WebServer setupServer(80);
static bool setupAp = false;
static unsigned long setupDeadline = 0;
static unsigned long wifiDeadline = 0;
static String setupNonce;
static const char* wifiMessage = "";

struct SetupNetwork {
  char ssid[33];
  char password[64];
};
static SetupNetwork savedNetwork = {};
static SetupNetwork pendingNetwork = {};

static bool hexText(const String& value, unsigned int length) {
  return value.length() == length &&
         strspn(value.c_str(), "0123456789abcdef") == length;
}

static void provisionPhoneSetup(const String& args) {
  int split = args.indexOf(' ');
  if (split < 0) { LOG("[SETUP] Use provision aqs-0a1b2c <16 lowercase hex characters>"); return; }
  String id = args.substring(0, split);
  String key = args.substring(split + 1);
  if (!id.startsWith("aqs-") || !hexText(id.substring(4), 6) || !hexText(key, 16)) {
    LOG("[SETUP] Invalid controller ID or hotspot password"); return;
  }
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
  html += F("</section><section><h2>2. Check tank sensor and set levels</h2>");
  if (cfg.commissioned) {
    html += F("<p>Tank setup is already saved. Changing Wi-Fi keeps your tank settings.</p>");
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
  html += F("</section>");
  if (cfg.commissioned && !wifiDeadline) {
    html += String("<form method=post action='/finish'><input type=hidden name=nonce value='") +
            setupNonce + "'><button>Close setup hotspot</button></form>";
  }
  html += F("<p>When finished, reconnect your phone to home Wi-Fi and return to AquaSense.</p></html>");
  setupServer.sendHeader("Cache-Control", "no-store");
  setupServer.sendHeader("X-Frame-Options", "DENY");
  setupServer.send(200, "text/html; charset=utf-8", html);
}

static void setupWifi() {
  if (!setupRequestAllowed()) return;
  if (wifiDeadline) { setupPage("A connection test is already running."); return; }
  String ssid = setupServer.arg("ssid");
  String password = setupServer.arg("password");
  if (!ssid.length() || ssid.length() > 32 || password.length() > 63 ||
      (password.length() && password.length() < 8)) {
    setupPage("Check the Wi-Fi name and password."); return;
  }
  ssid.toCharArray(pendingNetwork.ssid, sizeof(pendingNetwork.ssid));
  password.toCharArray(pendingNetwork.password, sizeof(pendingNetwork.password));
  if (WiFi.status() == WL_CONNECTED && !WiFi.disconnect(false, false, 500)) {
    pendingNetwork = {};
    setupPage("Could not start the connection test. Please try again.");
    return;
  }
  WiFi.begin(pendingNetwork.ssid, pendingNetwork.password);
  wifiDeadline = millis() + 25000UL;
  wifiMessage = "Connecting. Wait a few seconds, then check the connection.";
  setupPage();
}

static float setupNumber(const char* field) {
  String text = setupServer.arg(field);
  char* end = nullptr;
  float value = strtof(text.c_str(), &end);
  return text.length() && end == text.c_str() + text.length() && isfinite(value) ? value : NAN;
}

static void activateFromPhone() {
  if (!setupRequestAllowed()) return;
  if (cfg.commissioned || state != State::SETUP || wiz != WZ_OFF || !validSetupReading()) {
    setupPage("Setup cannot be saved now. Check for a fresh sensor reading."); return;
  }
  float minutes = setupNumber("minutes");
  Config next = cfg;
  next.emptyCm = setupNumber("empty");
  next.fullCm = setupNumber("full");
  if (!isfinite(next.emptyCm) || !isfinite(next.fullCm) ||
      !(minutes >= 4 && minutes <= 160 && floorf(minutes) == minutes)) {
    setupPage("Enter two valid distances and a fill time from 4 to 160 minutes."); return;
  }
  next.maxRunMin = (uint16_t)ceilf(minutes * 1.5f);
  next.autoRefill = setupServer.hasArg("auto");
  next.commissioned = 1;
  String error;
  if (!validateConfig(next, error) || setupDistanceCm > next.emptyCm + 30) {
    setupPage("Check the measurements and fill time. The live distance must be within the tank range."); return;
  }
  if (prefs.putBytes("cfg", &next, sizeof(next)) != sizeof(next)) {
    setupPage("Could not save settings. Please try again."); return;
  }
  cfg = next;
  lastDistanceCm = setupDistanceCm;
  lastLevelPct = distanceToLevel(lastDistanceCm);
  lastReadingValid = true;
  lowCount = fullCount = 0;
  enterState(State::RESTING);
  addEvent("Phone setup completed");
  setupPage("Tank setup saved.");
}

static void startPhoneSetup() {
  struct { char id[11]; char key[17]; } label = {};
  prefs.getBytes("phoneLabel", &label, sizeof(label));
  prefs.getBytes("homeWifi", &savedNetwork, sizeof(savedNetwork));
  WiFi.persistent(false);
  if (label.id[0] && label.key[0]) {
    WiFi.mode(WIFI_AP_STA);
    setupAp = WiFi.softAP(String("AquaSense-") + (label.id + 4), label.key, 1, false, 1);
  }
  if (!setupAp) WiFi.mode(savedNetwork.ssid[0] ? WIFI_STA : WIFI_OFF);
  if (savedNetwork.ssid[0]) {
    WiFi.begin(savedNetwork.ssid, savedNetwork.password);
    wifiMessage = "Previously saved Wi-Fi settings are available.";
  }
  if (!setupAp) return;
  char nonce[17];
  snprintf(nonce, sizeof(nonce), "%08lx%08lx", (unsigned long)esp_random(), (unsigned long)esp_random());
  setupNonce = nonce;
  setupDeadline = millis() + 15 * 60000UL;
  setupServer.on("/", HTTP_GET, [] { if (setupRequestAllowed()) setupPage(); });
  setupServer.on("/wifi", HTTP_POST, setupWifi);
  setupServer.on("/activate", HTTP_POST, activateFromPhone);
  setupServer.on("/finish", HTTP_POST, [] {
    if (!setupRequestAllowed()) return;
    if (!cfg.commissioned || wifiDeadline) { setupPage("Finish setup before closing the hotspot."); return; }
    setupServer.send(200, "text/plain", "Setup hotspot is closing. Reconnect to home Wi-Fi and return to AquaSense.");
    setupDeadline = millis() + 2000;
  });
  setupServer.begin();
  LOG("[SETUP] Hotspot AquaSense-%s available for 15 minutes", label.id + 4);
}

static void servicePhoneSetup() {
  if (wifiDeadline) {
    if (WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress() &&
        WiFi.SSID() == pendingNetwork.ssid) {
      if (prefs.putBytes("homeWifi", &pendingNetwork, sizeof(pendingNetwork)) == sizeof(pendingNetwork)) {
        savedNetwork = pendingNetwork;
        wifiMessage = "Connected to home Wi-Fi.";
      } else {
        WiFi.disconnect();
        if (savedNetwork.ssid[0]) WiFi.begin(savedNetwork.ssid, savedNetwork.password);
        wifiMessage = "Connected, but could not save Wi-Fi. Please try again.";
      }
      wifiDeadline = 0;
      pendingNetwork = {};
    } else if ((long)(millis() - wifiDeadline) >= 0) {
      WiFi.disconnect();
      if (savedNetwork.ssid[0]) WiFi.begin(savedNetwork.ssid, savedNetwork.password);
      wifiDeadline = 0;
      pendingNetwork = {};
      wifiMessage = "Could not connect. Check the Wi-Fi name and password and try again.";
    }
  }
  if (!setupAp) return;
  if ((long)(millis() - setupDeadline) >= 0) {
    setupServer.stop();
    WiFi.softAPdisconnect(true);
    setupAp = false;
    return;
  }
  // The HTTP parser can wait for a slow phone. Never service it with the relay on.
  if (!relayOn) setupServer.handleClient();
}
