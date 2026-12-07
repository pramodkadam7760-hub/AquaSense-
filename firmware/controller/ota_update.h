#pragma once
// ============================================================================
//  FIRMWARE UPDATE OVER THE AIR  (controller 1.5.0+)
// ============================================================================
// tools/release-firmware.mjs uploads controller-<version>.bin to Firebase Hosting and writes the
// release note /firmware/controller {version, url, size, md5, auto} (no app can write it).
// The owner taps "Update controller" in the app (command `update_firmware`), or the note says
// `auto: true`. Then, on core 0, only while the pump is off:
//   1. download over HTTPS (certificate checked), exactly `size` bytes, into the spare OTA slot
//   2. check the MD5 from the note; a wrong or damaged file is thrown away
//   3. core 1 restarts when the pump is off
//   4. the new version must reach Firebase and run for 60 s, or it is rolled back: verifyRollbackLater()
//      keeps the image "pending" and a restart before esp_ota_mark_app_valid_cancel_rollback()
//      boots the previous version again (ESP-IDF bootloader rollback, enabled in the core).
// Settings, calibration, Wi-Fi and the Firebase login live in NVS and are not touched.
//
// Included by cloud_sync.h (uses its REST helpers, lock and snapshot).
#include <Update.h>
#include <esp_ota_ops.h>

#define OTA_CHECK_EVERY_MS     (6UL * 3600000UL)   // release note check
#define OTA_AUTO_RETRY_MS      (30UL * 60000UL)    // after a failed automatic attempt
#define OTA_VERIFY_AFTER_MS    60000UL             // healthy this long (and online) = keep the update
#define OTA_ROLLBACK_AFTER_MS  (10UL * 60000UL)    // still not healthy: restart into the old version
#define OTA_STALL_MS           20000UL    // no data this long during the download = failed

// Keep a freshly installed image "pending" until we have proved it works (see above).
// The core declares it as a weak C function (esp32-hal-misc.c): extern "C" or it is never used.
extern "C" bool verifyRollbackLater() { return true; }

struct OtaRelease { char version[16]; char url[160]; uint32_t size; char md5[33]; bool autoInstall; };
static OtaRelease otaRelease = {};
static bool       otaChecked = false;
static uint32_t   otaCheckedAt = 0, otaAutoRetryAt = 0;
static bool       otaAutoRetryActive = false;
static bool       otaPendingVerify = false;      // core 1 only
static bool       otaJustUpdated = false;        // core 1 only: send "firmware_updated" once verified

static int fwCompare(const char* a, const char* b) {
  int x[3] = {0, 0, 0}, y[3] = {0, 0, 0};
  sscanf(a, "%d.%d.%d", &x[0], &x[1], &x[2]);
  sscanf(b, "%d.%d.%d", &y[0], &y[1], &y[2]);
  for (int i = 0; i < 3; i++) if (x[i] != y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

// ---- core 1 (setup / loop) -----------------------------------------------------------------
// From cloudBegin(): is this the first boot of a new update, or did the last update roll back?
static void otaBoot() {
  const esp_partition_t* running = esp_ota_get_running_partition();
  esp_ota_img_states_t st;
  otaPendingVerify = running && esp_ota_get_state_partition(running, &st) == ESP_OK &&
                     st == ESP_OTA_IMG_PENDING_VERIFY;
  if (!otaPendingVerify) esp_ota_mark_app_valid_cancel_rollback();   // USB flash or already verified
  else LOG("[OTA] New firmware on probation: kept once online for %lu s, else rolled back",
           OTA_VERIFY_AFTER_MS / 1000);
  String to = prefs.getString("otaTo", "");
  if (to.length()) {
    if (to == FW_VERSION) {
      otaJustUpdated = true;
      LOG("[OTA] Running new firmware %s - checking it works before keeping it", FW_VERSION);
      // Keep "otaTo" in NVS until probation passes so a mid-probation rollback still reports it.
      if (!otaPendingVerify) prefs.remove("otaTo");
    } else {
      strlcpy(otaTarget, to.c_str(), sizeof(otaTarget));
      otaError = "rolled_back";
      otaStatus = "failed";
      LOG("[OTA] Update to %s did not work - back on %s", to.c_str(), FW_VERSION);
      cloudQueueEvent({ "firmware_rollback", millis(), lastLevelPct, nullptr, nullptr, 0, nullptr, 0, otaTarget });
      prefs.remove("otaTo");
    }
  }
}

// Every loop on core 1: restart into a downloaded update, and keep or roll back a new one.
static void otaService(bool cloudOk) {
  if (otaRestartWanted && !relayOn && state != State::RUNNING) {
    prefs.putString("otaTo", otaTarget);
    relayWrite(false);
    LOG("[OTA] Restarting into firmware %s", otaTarget);
    Serial.flush();
    delay(200);
    ESP.restart();
  }
  // History entry once the new version is confirmed (or right away if it was never on probation)
  if (otaJustUpdated && !otaPendingVerify && cloudOk) {
    otaJustUpdated = false;
    cloudQueueEvent({ "firmware_updated", millis(), lastLevelPct, nullptr, nullptr, 0, nullptr, 0, FW_VERSION });
  }
  if (!otaPendingVerify) return;
  if (millis() > OTA_VERIFY_AFTER_MS && (cloudOk || !cloudProject)) {
    esp_ota_mark_app_valid_cancel_rollback();
    otaPendingVerify = false;
    prefs.remove("otaTo");
    LOG("[OTA] Firmware %s works - update kept", FW_VERSION);
  } else if (millis() > OTA_ROLLBACK_AFTER_MS && !relayOn) {
    LOG("[OTA] Firmware %s could not get online - going back to the previous version", FW_VERSION);
    Serial.flush();
    delay(200);
    ESP.restart();   // the bootloader sees the image was never confirmed and boots the old one
  }
}

// ---- core 0 (network task) -----------------------------------------------------------------
static bool otaPumpIdle() {
  bool on;
  portENTER_CRITICAL(&cloudLock);
  on = cloudSnap.motorOn;
  portEXIT_CRITICAL(&cloudLock);
  return !on;
}

static bool otaCheckRelease() {
  String resp;
  String url = String("https://") + cloudProject->dbHost + "/firmware/controller.json?auth=" + cloudToken;
  int code = cloudRequest(cloudDbClient, true, "GET", url, "", &resp);
  if (code != 200) return code > 0 && code != 401 && code < 500;
  otaChecked = true;
  otaCheckedAt = millis();
  JsonDocument d;
  OtaRelease r = {};
  if (!deserializeJson(d, resp) && d.is<JsonObject>()) {
    strlcpy(r.version, d["version"] | "", sizeof(r.version));
    strlcpy(r.url, d["url"] | "", sizeof(r.url));
    strlcpy(r.md5, d["md5"] | "", sizeof(r.md5));
    r.size = d["size"] | 0;
    r.autoInstall = d["auto"] | false;
    const esp_partition_t* slot = esp_ota_get_next_update_partition(nullptr);
    bool ok = r.version[0] && !strncmp(r.url, "https://", 8) && r.size > 0 && slot &&
              r.size <= slot->size && strlen(r.md5) == 32 && strspn(r.md5, "0123456789abcdef") == 32;
    if (!ok) r = {};
  }
  otaRelease = r;
  portENTER_CRITICAL(&cloudLock);
  strlcpy(otaLatest, r.version, sizeof(otaLatest));
  portEXIT_CRITICAL(&cloudLock);
  return true;
}

static void otaFail(const char* why) {
  otaError = why;
  otaStatus = "failed";
  otaProgress = -1;
  otaRequested = false;
  otaAutoRetryAt = millis() + OTA_AUTO_RETRY_MS;
  otaAutoRetryActive = true;
  LOG("[OTA] Update to %s stopped: %s", otaTarget, why);
}

// Receives the download for HTTPClient::writeToStream(), which handles both a Content-Length and
// "Transfer-Encoding: chunked" answer (Firebase Hosting sends chunked). Writing 0 bytes stops it.
class OtaSink : public Stream {
 public:
  explicit OtaSink(size_t total) : total_(total) {}
  size_t done = 0;
  bool pumpStarted = false, tooBig = false;
  size_t write(const uint8_t* data, size_t n) override {
    if (!otaPumpIdle()) { pumpStarted = true; return 0; }
    if (done + n > total_) { tooBig = true; return 0; }
    size_t w = Update.write(const_cast<uint8_t*>(data), n);
    done += w;
    int pct = (int)((uint64_t)done * 100 / total_);
    if (pct / 10 != shown_ / 10) {                         // every 10 %
      shown_ = pct;
      otaProgress = pct;
    }
    return w;
  }
  size_t write(uint8_t c) override { return write(&c, 1); }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}
 private:
  size_t total_;
  int shown_ = 0;
};

// Downloads and installs otaRelease. Pump control keeps running on core 1 the whole time.
static void otaInstall() {
  const OtaRelease& r = otaRelease;
  strlcpy(otaTarget, r.version, sizeof(otaTarget));
  otaError = nullptr;
  otaProgress = 0;
  otaStatus = "downloading";
  LOG("[OTA] Downloading firmware %s (%lu bytes)", r.version, (unsigned long)r.size);
  cloudServiceAnswers();                                   // send any pending "done" reply first
  cloudServiceState();                                     // the app shows "Downloading"
  // Close background Firebase TLS sessions so only 1 TLS socket uses DRAM during download.
  cloudStreamClose();
  cloudDbClient.stop();

  auto setAuthTimeouts = [](uint32_t ms, unsigned long hsSec) {
    cloudAuthClient.setConnectionTimeout(ms);
    cloudAuthClient.setHandshakeTimeout(hsSec);
    cloudAuthClient.setTimeout(ms);
  };
  setAuthTimeouts(OTA_STALL_MS, 10);
  HTTPClient http;
  http.setReuse(false);
  http.setConnectTimeout(10000);
  http.setTimeout(OTA_STALL_MS);                           // no data this long = failed
  if (!http.begin(cloudAuthClient, r.url)) { setAuthTimeouts(4500, 5); otaFail("download"); return; }
  int code = http.GET();
  int announced = http.getSize();                          // -1 when chunked
  if (code != 200 || (announced > 0 && announced != (int)r.size)) {
    LOG("[OTA] Download refused: HTTP %d, %d bytes announced", code, announced);
    http.end(); setAuthTimeouts(4500, 5); otaFail("download"); return;
  }
  if (!Update.begin(r.size, U_FLASH) || !Update.setMD5(r.md5)) {
    http.end(); setAuthTimeouts(4500, 5); otaFail("install"); return;
  }

  OtaSink sink(r.size);
  int got = http.writeToStream(&sink);
  http.end();
  setAuthTimeouts(4500, 5);
  if (sink.pumpStarted) { Update.abort(); otaFail("pump_running"); return; }
  if (got < 0 || sink.tooBig || sink.done != r.size) {
    LOG("[OTA] Download incomplete: %u of %lu bytes (HTTP client %d)", (unsigned)sink.done,
        (unsigned long)r.size, got);
    Update.abort(); otaFail("download"); return;
  }
  otaStatus = "installing";
  cloudServiceState();
  if (!Update.end(true)) {
    otaFail(Update.getError() == UPDATE_ERROR_MD5 ? "verify" : "install");
    return;
  }
  otaProgress = 100;
  otaStatus = "restarting";
  otaRequested = false;
  cloudServiceState();
  LOG("[OTA] Firmware %s checked and installed - restarting when the pump is off", r.version);
  otaRestartWanted = true;                                 // core 1 restarts (pump off)
}

// From cloudStep() on core 0, after state / events / settings.
static bool otaServiceCloud() {
  if (otaRestartWanted) return true;                       // installed, waiting for core 1
  bool checkNow = otaCheckNow;
  bool due = !otaChecked || millis() - otaCheckedAt >= OTA_CHECK_EVERY_MS || checkNow;
  if (due) {
    otaCheckNow = false;
    if (!otaCheckRelease()) return false;
  }
  bool newer = otaRelease.version[0] && fwCompare(otaRelease.version, FW_VERSION) > 0;
  if (otaRequested && !newer && !otaCheckNow) {
    otaRequested = false;
    otaError = nullptr;
    otaStatus = "up_to_date";
    strlcpy(otaTarget, FW_VERSION, sizeof(otaTarget));
    cloudServiceState();
    return true;
  }
  if (otaAutoRetryActive && (int32_t)(millis() - otaAutoRetryAt) >= 0) otaAutoRetryActive = false;
  bool automatic = otaRelease.autoInstall && millis() > 10UL * 60000UL &&
                   !otaAutoRetryActive && !otaPendingVerify;
  if (newer && (otaRequested || automatic) && otaPumpIdle()) otaInstall();
  return true;
}
