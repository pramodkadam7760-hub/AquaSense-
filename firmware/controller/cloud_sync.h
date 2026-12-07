#pragma once
// ============================================================================
//  FIREBASE SYNC  (docs/AQUASENSE_SPEC.md sections 6 and 12)
// ============================================================================
// The controller signs in to Firebase Auth as `device_<ID>` (account made by
// tools/register-device.mjs, stored here by `provision`) and uses the Realtime Database REST API:
//   writes  state (on every change and every 60 s), events, command answers, info/fw,
//           and its own settings after a local change (setup page, Serial `set`, wizard)
//   reads   settings and fill schedules (every 30 s; changes made in the app are checked, then
//           applied; schedules are kept in flash and run by schedules.h even without internet)
//           commands (live stream, answered within about 2 s)
// It also sets the controller's clock: internet time (NTP, started in schedules.h), or else the
// Firebase server time taken from each state write.
//
// Pump safety never waits for the network. All network work runs in its own FreeRTOS task on
// core 0. The control loop on core 1 only swaps small structs with it:
//   core 1 -> cloud : state snapshot + local settings (under a lock), events, command answers
//   cloud  -> core 1: commands, settings changed in the app
// Commands and app settings go through the same checks as the Serial console (requestStart,
// validateConfig). Without Wi-Fi or Firebase the tank keeps working exactly as before.
//
// Included by controller.ino after its config, state and event-log definitions.
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <sys/time.h>
#include <time.h>
#include "cloud_config.h"   // not in git: copy cloud_config.example.h

#define CLOUD_STATE_HEARTBEAT_MS   45000UL   // keep-alive friendly heartbeat; app marks offline after 180 s
#define CLOUD_STATE_MIN_GAP_MS      2000UL   // at most one state write per 2 s
#define CLOUD_CONFIG_POLL_MS       30000UL
#define CLOUD_TOKEN_RENEW_MS     3000000UL   // ID tokens last 60 min: sign in again after 50
#define CLOUD_STREAM_IDLE_MS       90000UL   // Firebase sends a keep-alive every ~30 s
#define CLOUD_COMMAND_MAX_AGE_MS   30000UL   // spec 6.3: older commands expire
#define CLOUD_CLEANUP_AGE_MS       60000UL   // answered commands older than 1 min are deleted
#define CLOUD_RETRY_MIN_MS          3000UL
#define CLOUD_RETRY_MAX_MS         30000UL
#define CLOUD_STREAM_MAX_LINE      16384     // bigger stream messages are skipped
#define CLOUD_MODEL                "AquaSense"
#define CLOCK_VALID_AFTER          1735689600L   // 2025-01-01: an earlier clock was never set
#define SCHED_MAX                  8             // same limit as the app

// Root certificates built into the ESP32 core (same set as the IDF default bundle)
extern const uint8_t x509_crt_bundle_start[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t x509_crt_bundle_end[]   asm("_binary_x509_crt_bundle_end");

// ---------------------------------------------------------------------------
//  Data swapped between the two cores
// ---------------------------------------------------------------------------
enum class CloudCmd : uint8_t {
  MOTOR_ON, MOTOR_OFF, RESET_FAULT, ACTIVATE, FACTORY_RESET, UPDATE_FIRMWARE,
  CALIB_FULL, CALIB_EMPTY, WATCH_ON, WATCH_OFF, PAIR_SCAN, PAIR_ID, UNPAIR, REBOOT
};
// `activate` = first-time tank setup done in the app (spec TankSetup), checked by commissionTank()
struct CloudSetup { float emptyCm, fullCm, fillMin; int startPct, stopPct; bool autoRefill; };
struct CloudCommand { char id[32]; CloudCmd cmd; CloudSetup setup; uint32_t param; };
struct CloudAnswer  { char id[32]; bool done; const char* reason; };   // reason = app RejectReason

// The seven settings the app can see and change (spec DeviceConfig)
struct CloudSettings {
  float    fullCm, emptyCm;
  uint8_t  startPct, stopPct;
  bool     autoRefill;
  uint16_t minOffSec, maxRunMin;
};

// Installer / service settings synced via /adminConfig (controller 1.9.0+)
struct CloudAdminSettings {
  uint8_t  noRiseMin, noRisePct;
  uint16_t linkTimeoutSec, nodeOfflineSec, restoreDelaySec;
  uint32_t nodeId;
};

// One history entry (spec DeviceEvent). Strings are literals, so they are safe on both cores.
struct CloudEvent {
  const char* type;          // app EventType
  uint32_t    ms;            // millis() when it happened
  float       levelPct;      // NAN = unknown
  const char* startReason;   // motor_on
  const char* stopReason;    // motor_off
  uint32_t    ranSec;        // motor_off
  const char* fault;         // fault_raised / fault_cleared
  uint16_t    battMv;        // node_battery_low
  const char* fw;            // firmware_updated (new version)
  const char* skipReason;    // schedule_skipped (app RejectReason)
  char        scheduleId[24];// schedule_skipped / motor_on by schedule
  int16_t     amount;        // leak_suspected: dropPct, pump_slow: slowerPct
};

// One hourly level for the app (insights.h). pct < 0 = delete that whole day (old data).
struct CloudLevel { char date[11]; uint8_t hour; int8_t pct; };

// Fill schedules from the app (spec section 9). Pause windows are not offered in the app, so
// only `fill` entries are kept. `key` = "<entries>:<newest updatedAt>", the same key the app
// works out from its list: the app shows "Saved on the controller" when they match.
struct SchedEntry { char id[24]; uint8_t days; uint16_t minute; bool enabled; };   // days: bit0 = Monday
struct SchedTable { uint8_t count; SchedEntry s[SCHED_MAX]; char key[24]; };
static SchedTable schedTable = {};                   // core 1 (schedules.h); loaded from flash
char schedFiredId[24] = "";                          // schedule that started the pump last
char schedWaitId[24] = "";                           // fill that is waiting right now ("" = none)
const char* schedWaitReason = nullptr;               // why it waits (app RejectReason)
void schedulesApply(const SchedTable& t);            // schedules.h
void insightsReset(const char* why);                 // insights.h

// Everything the app's `state` needs (spec DeviceState)
struct CloudSnapshot {
  float       levelPct, distanceCm;   // NAN = unknown
  bool        motorOn;
  const char* mode;
  const char* fault;
  const char* lastStop;
  const char* lastStart;              // nullptr = never started since boot
  uint32_t    motorOnForMs;           // valid while motorOn
  int32_t     restLeftMs;             // < 0 = not resting
  bool        nodeOnline, nodeHeard;
  bool        setupDone;              // cfg.commissioned
  uint16_t    battMv;                 // 0 = no battery fitted
  int16_t     rssi;
  float       snr;
  char        schedulesKey[24];       // key of the schedules held in flash ("" = none received yet)
  char        waitId[24];             // a due fill waiting (rest time, start-up, sensor): its id
  const char* waitReason;
};

static portMUX_TYPE   cloudLock = portMUX_INITIALIZER_UNLOCKED;
static CloudSnapshot  cloudSnap = {};                // core 1 writes, core 0 reads (cloudLock)
static CloudSettings  cloudLocal = {};               // core 1 writes, core 0 reads (cloudLock)
static CloudAdminSettings cloudLocalAdmin = {};      // core 1 writes, core 0 reads (cloudLock)
static bool           cloudLocalSet = false;         // cfg.commissioned: only a set-up controller shares settings
static bool           cloudReady = false;            // cloudSnap / cloudLocal filled at least once
static QueueHandle_t  cloudEvents = nullptr, cloudCommands = nullptr,
                      cloudAnswers = nullptr, cloudAppSettings = nullptr,
                      cloudAdminSettings = nullptr, cloudAppSchedules = nullptr,
                      cloudLevels = nullptr;
static volatile bool  cloudPublishWanted = false;    // core 1 -> core 0: send local settings
static volatile bool  cloudAdminPublishWanted = false; // core 1 -> core 0: send adminConfig
static volatile bool  cloudDirty = false;            // local settings changed, not yet sent
static volatile bool  cloudDirtySent = false;        // core 0 -> core 1: clear the flash flag
static volatile bool  cloudConfigSyncNow = false;    // core 0 -> core 0: immediate settings refresh
static volatile bool  cloudRebootWanted = false;     // core 1 -> core 1 once answers flushed
static volatile uint32_t cloudRebootAtMs = 0;
static const char* volatile cloudStatusText = "not provisioned";
static volatile bool  cloudEverConnected = false;    // reached Firebase since boot (OTA keeps the update)

// Firmware update state (ota_update.h). Written by core 0, shown in the app through `state.ota`.
static const char* volatile otaStatus = nullptr;     // downloading|installing|restarting|failed|up_to_date
static const char* volatile otaError = nullptr;      // pump_running|download|install|verify|rolled_back
static volatile int   otaProgress = -1;
static char           otaTarget[16] = "";
static char           otaLatest[16] = "";            // newest published version (cloudLock)
static volatile bool  otaRequested = false;          // the owner tapped "Update controller"
static volatile bool  otaCheckNow = false;           // core 1 -> core 0: check the release note now
static volatile bool  otaRestartWanted = false;      // installed: core 1 restarts when the pump is off
static volatile bool  cloudSignInProblem = false;   // status text already says what is wrong

static char cloudDeviceId[11] = "";                  // "AQS-0A1B2C"
static char cloudUid[20] = "";                       // "device_AQS-0A1B2C"
static char cloudPassword[33] = "";
static const CloudProject* cloudProject = nullptr;

struct CloudCredentials { char env[5]; char password[33]; };   // flash key "cloud"

// ---------------------------------------------------------------------------
//  Names the app understands (src/types/aquasense.ts)
// ---------------------------------------------------------------------------
const char* appMode(State s) {
  switch (s) {
    case State::SETUP:         return "STARTUP_DELAY";   // not set up yet: no starts, like start-up
    case State::STARTUP_DELAY: return "STARTUP_DELAY";
    case State::IDLE:          return "IDLE";
    case State::RUNNING:       return "RUNNING";
    case State::RESTING:       return "RESTING";
    case State::FAULT:         return "FAULT";
  }
  return "IDLE";
}
const char* appFault(Fault f) {
  switch (f) {
    case Fault::NONE:      return "none";
    case Fault::LINK_LOST: return "LINK_LOST";
    case Fault::SENSOR:    return "SENSOR";
    case Fault::MAX_RUN:   return "MAX_RUN";
    case Fault::NO_FLOW:   return "NO_FLOW";
    case Fault::POWER:     return "POWER";
  }
  return "none";
}
const char* appStop(StopReason r) {
  switch (r) {
    case StopReason::NONE:      return "none";
    case StopReason::TANK_FULL: return "tank_full";
    case StopReason::MANUAL:    return "manual";
    case StopReason::LINK_LOST: return "link_lost";
    case StopReason::SENSOR:    return "sensor";
    case StopReason::MAX_RUN:   return "max_run";
    case StopReason::NO_FLOW:   return "no_flow";
  }
  return "none";
}
// requestStart()/startMotor() reasons -> app StartReason
const char* appStartReason(const char* why) {
  if (!strcmp(why, "app"))      return "manual_app";
  if (!strcmp(why, "manual"))   return "manual_local";
  if (!strcmp(why, "schedule")) return "schedule";
  return "level_low";           // "level low", "resume after power cut"
}
const char* appReject(StartResult r) {
  switch (r) {
    case StartResult::NOT_CONFIGURED:  return "startup_delay";
    case StartResult::STARTUP_DELAY:   return "startup_delay";
    case StartResult::ALREADY_RUNNING: return "already_running";
    case StartResult::FAULT:           return "fault";
    case StartResult::RESTING:         return "resting";
    case StartResult::NODE_OFFLINE:    return "node_offline";
    case StartResult::LEVEL_UNKNOWN:   return "level_unknown";
    case StartResult::TANK_FULL:       return "tank_full";
    default:                           return "fault";
  }
}

// Tank setup check shared with the controller's setup page (defined in phone_setup.h).
// Returns nullptr when saved, or the app RejectReason.
static const char* commissionTank(float emptyCm, float fullCm, float minutes, int startPct,
                                  int stopPct, bool autoRefill, const char* from);
bool applySetting(const String& key, float val);
void pairWith(uint32_t nodeId, const char* how);
void resetSensorRuntime();
void saveConfig();

// ---------------------------------------------------------------------------
//  Core 1 side: called from the control loop
// ---------------------------------------------------------------------------
const char* lastStartReason = nullptr;   // app StartReason of the last motor start

static void cloudQueueEvent(const CloudEvent& e) {
  if (cloudEvents) xQueueSend(cloudEvents, &e, 0);    // never blocks; full queue = dropped
}
void cloudEventMotorOn(float levelPct, const char* reason) {
  CloudEvent e = { "motor_on", millis(), levelPct, reason, nullptr, 0, nullptr, 0 };
  if (!strcmp(reason, "schedule")) strlcpy(e.scheduleId, schedFiredId, sizeof(e.scheduleId));
  cloudQueueEvent(e);
}
void cloudEventInsight(const char* type, int16_t amount) {
  CloudEvent e = { type, millis(), lastLevelPct, nullptr, nullptr, 0, nullptr, 0 };
  e.amount = amount;
  cloudQueueEvent(e);
}
void cloudQueueLevel(const CloudLevel& l) {
  if (cloudLevels) xQueueSend(cloudLevels, &l, 0);
}
void cloudEventScheduleSkipped(const char* scheduleId, const char* reason) {
  CloudEvent e = { "schedule_skipped", millis(), lastLevelPct, nullptr, nullptr, 0, nullptr, 0 };
  e.skipReason = reason;
  strlcpy(e.scheduleId, scheduleId, sizeof(e.scheduleId));
  cloudQueueEvent(e);
}
void cloudEventMotorOff(float levelPct, StopReason r, uint32_t ranSec) {
  cloudQueueEvent({ "motor_off", millis(), levelPct, nullptr, appStop(r), ranSec, nullptr, 0 });
}
void cloudEventFault(bool raised, Fault f) {
  cloudQueueEvent({ raised ? "fault_raised" : "fault_cleared", millis(), lastLevelPct,
                    nullptr, nullptr, 0, appFault(f), 0 });
}
void cloudEventSimple(const char* type, uint16_t battMv = 0) {
  cloudQueueEvent({ type, millis(), lastLevelPct, nullptr, nullptr, 0, nullptr, battMv });
}

static CloudSettings settingsFromCfg() {
  return { cfg.fullCm, cfg.emptyCm, cfg.startPct, cfg.stopPct, cfg.autoRefill != 0,
           cfg.minOffSec, cfg.maxRunMin };
}
static CloudAdminSettings adminSettingsFromCfg() {
  return { cfg.noRiseMin, cfg.noRisePct, cfg.linkTimeoutSec, cfg.nodeOfflineSec,
           cfg.restoreDelaySec, cfg.nodeId };
}

// A setting changed on the controller itself (setup page, app tank setup, Serial, factory): send it
// to the app. The copy core 0 sends is refreshed right here, before the flag, so it can never send
// (or delete) an older copy. The flash flag makes it survive a reboot without internet.
void cloudSettingsChanged() {
  CloudSettings l = settingsFromCfg();
  CloudAdminSettings a = adminSettingsFromCfg();
  portENTER_CRITICAL(&cloudLock);
  cloudLocal = l;
  cloudLocalAdmin = a;
  cloudLocalSet = cfg.commissioned != 0;
  portEXIT_CRITICAL(&cloudLock);
  prefs.putUChar("cfgDirty", 1);
  cloudDirty = true;
  cloudPublishWanted = true;
  cloudAdminPublishWanted = true;
}

static void runCloudCommand(const CloudCommand& c, CloudAnswer& a) {
  strlcpy(a.id, c.id, sizeof(a.id));
  a.done = false;
  a.reason = nullptr;
  switch (c.cmd) {
    case CloudCmd::MOTOR_ON: {
      StartResult r = wiz != WZ_OFF ? StartResult::NOT_CONFIGURED : requestStart("app");
      if (r == StartResult::STARTED || r == StartResult::PENDING) a.done = true;
      else a.reason = appReject(r);
      LOG("[CLOUD] App: motor on -> %s", startResultName(r));
      break;
    }
    case CloudCmd::MOTOR_OFF:
      if (state == State::RUNNING) { stopMotor(StopReason::MANUAL); enterState(State::RESTING); a.done = true; }
      else if (pendingStart)       { cancelPendingStart("stopped from app"); a.done = true; }
      else a.reason = "not_running";
      LOG("[CLOUD] App: motor off -> %s", a.done ? "done" : "not running");
      break;
    case CloudCmd::RESET_FAULT:
      if (state == State::FAULT) { noFlowRetries = 0; clearFault("reset from app"); a.done = true; }
      else a.reason = "no_fault";
      LOG("[CLOUD] App: reset -> %s", a.done ? "done" : "no fault");
      break;
    case CloudCmd::UPDATE_FIRMWARE:
      // Installs only with the pump off; the network core checks the release and downloads it
      if (relayOn) { a.reason = "already_running"; break; }
      otaCheckNow = true;
      otaRequested = true;
      a.done = true;
      LOG("[CLOUD] App: update firmware -> checking for a new version");
      break;
    case CloudCmd::FACTORY_RESET:
      if (wiz != WZ_OFF) { a.reason = "startup_delay"; break; }   // Serial setup running
      factoryReset("app");
      a.done = true;
      LOG("[CLOUD] App: factory reset -> done, tank needs setup");
      break;
    case CloudCmd::ACTIVATE: {
      const CloudSetup& t = c.setup;
      a.reason = commissionTank(t.emptyCm, t.fullCm, t.fillMin, t.startPct, t.stopPct, t.autoRefill, "app");
      a.done = a.reason == nullptr;
      LOG("[CLOUD] App: tank setup -> %s", a.done ? "saved, tank active" : a.reason);
      break;
    }
    case CloudCmd::CALIB_FULL:
    case CloudCmd::CALIB_EMPTY: {
      float dist = (setupDistanceCm > 0 && millis() - setupReadingMs < 60000UL) ? setupDistanceCm : lastDistanceCm;
      if (dist <= 0 || !isfinite(dist)) { a.reason = "level_unknown"; break; }
      bool ok = applySetting(c.cmd == CloudCmd::CALIB_FULL ? "full" : "empty", dist);
      a.done = ok;
      if (!ok) a.reason = "invalid_settings";
      break;
    }
    case CloudCmd::WATCH_ON: {
      unsigned long mins = c.param >= 1 && c.param <= 60 ? c.param : 10;
      watchUntil = millis() + mins * 60000UL;
      a.done = true;
      LOG("[CLOUD] Admin: watch %lu min", mins);
      break;
    }
    case CloudCmd::WATCH_OFF:
      watchUntil = 0;
      a.done = true;
      LOG("[CLOUD] Admin: watch off");
      break;
    case CloudCmd::PAIR_SCAN:
      if (relayOn) { a.reason = "already_running"; break; }
      pairUntil = millis() + (unsigned long)PAIRING_WINDOW_SEC * 1000UL;
      a.done = true;
      LOG("[CLOUD] Admin: pairing window opened (%d s)", PAIRING_WINDOW_SEC);
      break;
    case CloudCmd::PAIR_ID:
      if (relayOn) { a.reason = "already_running"; break; }
      if (c.param == 0) { a.reason = "invalid_settings"; break; }
      pairWith(c.param, "admin");
      a.done = true;
      break;
    case CloudCmd::UNPAIR:
      if (relayOn) { a.reason = "already_running"; break; }
      cfg.nodeId = 0;
      saveConfig();
      resetSensorRuntime();
      cloudSettingsChanged();
      a.done = true;
      LOG("[CLOUD] Admin: unpaired Tank Node");
      break;
    case CloudCmd::REBOOT:
      if (relayOn) { a.reason = "already_running"; break; }
      cloudRebootAtMs = 0;
      cloudRebootWanted = true;
      a.done = true;
      LOG("[CLOUD] Admin: restarting controller");
      break;
  }
}

// Settings changed in the app. Same checks as the Serial `set` command.
static void applyAppSettings(const CloudSettings& s) {
  if (wiz != WZ_OFF) return;
  if (!isfinite(s.fullCm) || !isfinite(s.emptyCm)) { cloudPublishWanted = true; return; }
  Config c = cfg;
  c.fullCm = s.fullCm;       c.emptyCm = s.emptyCm;
  c.startPct = s.startPct;   c.stopPct = s.stopPct;
  c.autoRefill = s.autoRefill ? 1 : 0;
  c.minOffSec = s.minOffSec; c.maxRunMin = s.maxRunMin;
  // The NO_FLOW check must fit inside the maximum run time
  if (c.maxRunMin >= 3 && c.noRiseMin >= c.maxRunMin) c.noRiseMin = c.maxRunMin - 1;
  String err;
  if (!validateConfig(c, err)) {
    LOG("[CLOUD] Settings from the app rejected (%s) - sending the controller's settings back", err.c_str());
    cloudPublishWanted = true;
    return;
  }
  bool levels = c.fullCm != cfg.fullCm || c.emptyCm != cfg.emptyCm;
  cfg = c;
  saveConfig();
  if (levels) {
    lastLevelPct = distanceToLevel(lastDistanceCm);
    lastReadingValid = !isnan(lastLevelPct);
    insightsReset("full/empty changed in the app");
  }
  if (!cfg.autoRefill) lowCount = 0;
  LOG("[CLOUD] Settings from the app applied: start %u%% stop %u%% auto refill %s | full %.0f cm "
      "empty %.0f cm | rest %u s max run %u min", cfg.startPct, cfg.stopPct,
      cfg.autoRefill ? "on" : "off", cfg.fullCm, cfg.emptyCm, cfg.minOffSec, cfg.maxRunMin);
  addEvent("Settings changed in the app");
}

// Dry-run and sensor/power safety settings changed in the admin dashboard.
static void applyAdminSettings(const CloudAdminSettings& a) {
  Config c = cfg;
  c.noRiseMin = a.noRiseMin;
  c.noRisePct = a.noRisePct;
  c.linkTimeoutSec = a.linkTimeoutSec;
  c.nodeOfflineSec = a.nodeOfflineSec;
  c.restoreDelaySec = a.restoreDelaySec;
  String err;
  if (!validateConfig(c, err)) {
    LOG("[CLOUD] Installer settings rejected (%s) - sending active settings back", err.c_str());
    cloudAdminPublishWanted = true;
    return;
  }
  cfg = c;
  saveConfig();
  LOG("[CLOUD] Installer settings applied: dry-run %u%% / %u min | link %u s offline %u s restore %u s",
      cfg.noRisePct, cfg.noRiseMin, cfg.linkTimeoutSec, cfg.nodeOfflineSec, cfg.restoreDelaySec);
  addEvent("Installer settings changed");
}

static void otaService(bool cloudOk);   // ota_update.h

// Copies the current controller state into the thread-safe snapshot for core 0.
void cloudPushSnapshot() {
  if (!cloudCommands) return;
  unsigned long now = millis();
  CloudSnapshot s;
  s.levelPct = lastReadingValid ? lastLevelPct : NAN;
  // Newest raw distance (the app's tank setup shows it live); unknown when old or no echo
  s.distanceCm = (setupDistanceCm > 0 && now - setupReadingMs < 60000UL) ? setupDistanceCm : NAN;
  s.motorOn = relayOn;
  s.mode = appMode(state);
  s.fault = appFault(fault);
  s.lastStop = appStop(lastStopReason);
  s.lastStart = lastStartReason;
  s.motorOnForMs = relayOn ? now - motorStartMs : 0;
  s.restLeftMs = (state == State::RESTING && !restDone())
                   ? (int32_t)(cfg.minOffSec * 1000UL - (now - motorStopMs)) : -1;
  s.nodeOnline = cfg.nodeId != 0 && nodeOnline();
  s.nodeHeard = everHeardNode;
  s.setupDone = cfg.commissioned != 0;
  s.battMv = lastBattMv;
  s.rssi = (int16_t)lastRssi;
  s.snr = lastSnr;
  strlcpy(s.schedulesKey, schedTable.key, sizeof(s.schedulesKey));
  strlcpy(s.waitId, schedWaitId, sizeof(s.waitId));
  s.waitReason = schedWaitId[0] ? schedWaitReason : nullptr;
  CloudSettings l = settingsFromCfg();
  CloudAdminSettings a = adminSettingsFromCfg();
  portENTER_CRITICAL(&cloudLock);
  cloudSnap = s;
  cloudLocal = l;
  cloudLocalAdmin = a;
  cloudLocalSet = cfg.commissioned != 0;
  cloudReady = true;
  portEXIT_CRITICAL(&cloudLock);
}

// Every loop on core 1. Cheap: a struct copy every 200 ms (or right away on relay/state/fault change)
// and two non-blocking queue reads.
void cloudService() {
  if (!cloudCommands) return;
  otaService(cloudEverConnected);
  static unsigned long lastSnapMs = 0;
  static bool lastSnapRelay = false;
  static bool lastSnapNodeOnline = false;
  static State lastSnapState = State::STARTUP_DELAY;
  static Fault lastSnapFault = Fault::NONE;
  unsigned long now = millis();
  bool nowNodeOnline = cfg.nodeId != 0 && nodeOnline();
  bool urgentSnap = relayOn != lastSnapRelay || state != lastSnapState ||
                    fault != lastSnapFault || nowNodeOnline != lastSnapNodeOnline;
  if (!cloudReady || urgentSnap || now - lastSnapMs >= 200) {
    lastSnapMs = now;
    lastSnapRelay = relayOn;
    lastSnapNodeOnline = nowNodeOnline;
    lastSnapState = state;
    lastSnapFault = fault;
    cloudPushSnapshot();
  }

  CloudCommand c;
  while (xQueueReceive(cloudCommands, &c, 0) == pdTRUE) {
    CloudAnswer a;
    runCloudCommand(c, a);
    xQueueSend(cloudAnswers, &a, 0);
  }
  CloudSettings in;
  if (xQueueReceive(cloudAppSettings, &in, 0) == pdTRUE) applyAppSettings(in);
  CloudAdminSettings adm;
  if (xQueueReceive(cloudAdminSettings, &adm, 0) == pdTRUE) applyAdminSettings(adm);
  static SchedTable st;                                 // static: too big for the loop's stack
  if (xQueueReceive(cloudAppSchedules, &st, 0) == pdTRUE) schedulesApply(st);
  if (cloudDirtySent) {
    cloudDirtySent = false;
    if (!cloudDirty) prefs.remove("cfgDirty");
  }
  if (cloudRebootWanted && cloudRebootAtMs && (int32_t)(millis() - cloudRebootAtMs) >= 0 && !relayOn) {
    cloudRebootWanted = false;
    LOG("[CLOUD] Restarting controller");
    Serial.flush();
    delay(100);
    ESP.restart();
  }
}

// `provision <id> <hotspot> dev|prod <password>`: the controller's Firebase login.
// Called by provisionPhoneSetup() (phone_setup.h) after the ID has been checked.
bool cloudProvision(const String& env, const String& password) {
  bool known = false;
  for (const CloudProject& p : CLOUD_PROJECTS) known |= env == p.name;
  bool hex = password.length() == 32 && strspn(password.c_str(), "0123456789abcdef") == 32;
  if (!known || !hex) { LOG("[CLOUD] Use: provision <id> <hotspot> dev|prod <32 hex characters>"); return false; }
  CloudCredentials c = {};
  env.toCharArray(c.env, sizeof(c.env));
  password.toCharArray(c.password, sizeof(c.password));
  if (prefs.putBytes("cloud", &c, sizeof(c)) != sizeof(c)) { LOG("[CLOUD] Could not save to flash"); return false; }
  prefs.putUChar("cfgDirty", 1);        // first connection sends this controller's settings
  LOG("[CLOUD] Firebase login saved (%s). Reboot to connect.", c.env);
  return true;
}

void printCloudStatus() {
  if (!cloudProject) { Serial.println(F(" Cloud      : not provisioned (run the provision line from register-device)")); return; }
  Serial.printf(" Cloud      : %s  (%s, %s)  Wi-Fi %s\n", cloudStatusText, cloudDeviceId,
                cloudProject->name, WiFi.status() == WL_CONNECTED ? WiFi.SSID().c_str() : "not connected");
}

// ---------------------------------------------------------------------------
//  Core 0 side: the network task
// ---------------------------------------------------------------------------
static WiFiClientSecure cloudDbClient;      // REST to the database (connection kept open)
static WiFiClientSecure cloudAuthClient;    // Firebase Auth (once an hour)
static WiFiClientSecure cloudStreamClient;  // command stream
static String   cloudToken;
static bool     cloudHaveToken = false;
static uint32_t cloudTokenAtMs = 0;
static bool     cloudFreshLogin = false;
// Firebase server time = cloudServerMs + (millis() - cloudServerAtMs). Taken from each state
// write, so commands can be aged and events dated without a separate time service.
static int64_t  cloudServerMs = 0;
static uint32_t cloudServerAtMs = 0;
static bool     cloudHaveTime = false;

static int64_t cloudNow() { return cloudServerMs + (int64_t)(uint32_t)(millis() - cloudServerAtMs); }
static int64_t cloudAt(uint32_t ms) { return cloudNow() - (int64_t)(uint32_t)(millis() - ms); }

static String cloudPath(const char* sub) {
  return String("https://") + cloudProject->dbHost + "/devices/" + cloudDeviceId + sub +
         ".json?auth=" + cloudToken;
}

// One REST call. Returns the HTTP status (<= 0 = no connection). 401 means the token expired.
// When reusing a keep-alive HTTPS client, Firebase can close the idle socket (~55-60 s);
// if that write fails, drop the stale socket and retry once immediately on a fresh TLS session.
static int cloudRequest(WiFiClientSecure& client, bool keepOpen, const char* method,
                        const String& url, const String& body, String* response = nullptr) {
  for (int attempt = 0; attempt < 2; attempt++) {
    bool reused = keepOpen && client.connected();
    HTTPClient http;
    http.setReuse(keepOpen);
    http.setConnectTimeout(4500);
    http.setTimeout(4500);
    if (!http.begin(client, url)) {
      if (keepOpen) client.stop();
      return -1;
    }
    if (body.length()) http.addHeader("Content-Type", "application/json");
    int code = http.sendRequest(method, (uint8_t*)body.c_str(), body.length());
    if (response) response->clear();
    if (code > 0 && code != 204 && code != 205 && code != 304 && strcmp(method, "HEAD") != 0) {
      int len = http.getSize();
      if (len > 0 || (len < 0 && response != nullptr)) {
        String text = http.getString();   // drain body cleanly so the connection can be reused
        if (response) *response = text;
      } else if (len < 0 && keepOpen) {
        client.stop();                    // unknown length on ignored body: close instead of stalling
      }
    }
    http.end();
    if (code == 401) cloudHaveToken = false;
    if (code <= 0 && keepOpen) {
      client.stop();
      if (reused && attempt == 0) continue;
    }
    return code;
  }
  return -1;
}
static bool cloudOkCode(int code) { return code == 200 || code == 204; }

static int cloudDb(const char* method, const char* sub, const String& body, String* response = nullptr) {
  String url = cloudPath(sub);
  if (response == nullptr && strcmp(method, "GET") != 0) url += "&print=silent";
  return cloudRequest(cloudDbClient, true, method, url, body, response);
}

static bool cloudSignIn() {
  cloudStatusText = "signing in";
  JsonDocument req;
  String email = String(cloudDeviceId) + "@devices.aquasense.invalid";
  email.toLowerCase();
  req["email"] = email;
  req["password"] = cloudPassword;
  req["returnSecureToken"] = true;
  String body, resp;
  serializeJson(req, body);
  String url = String("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=") +
               cloudProject->apiKey;
  int code = cloudRequest(cloudAuthClient, false, "POST", url, body, &resp);
  if (code != 200) {
    cloudStatusText = code == 400 ? "sign-in refused: run the provision line again" : "cannot reach Firebase";
    cloudSignInProblem = true;
    LOG("[CLOUD] Sign-in failed (HTTP %d)", code);
    return false;
  }
  JsonDocument filter, doc;
  filter["idToken"] = true;
  filter["localId"] = true;
  if (deserializeJson(doc, resp, DeserializationOption::Filter(filter)) || !doc["idToken"].is<const char*>() ||
      strcmp(doc["localId"] | "", cloudUid) != 0) {
    cloudStatusText = "sign-in refused: wrong account";
    cloudSignInProblem = true;
    LOG("[CLOUD] Sign-in answer not understood");
    return false;
  }
  cloudToken = doc["idToken"].as<const char*>();
  cloudHaveToken = true;
  cloudTokenAtMs = millis();
  cloudFreshLogin = true;
  cloudSignInProblem = false;
  LOG("[CLOUD] Signed in as %s (%s)", cloudUid, cloudProject->name);
  return true;
}

// ---- state --------------------------------------------------------------------------------
static CloudSnapshot cloudSent = {};
static uint32_t cloudStateAtMs = 0;
static bool     cloudStateSent = false, cloudStateAgain = false;
static int      cloudOtaKeySent = -1;
// Changes when the update status, its error or its progress (10 % steps) changes
static int cloudOtaKey() {
  const char* st = otaStatus;
  if (!st) return -1;
  return st[0] * 100 + (otaProgress < 0 ? 0 : otaProgress / 10) + (otaError ? 50 : 0);
}

static int cloudLevelKey(float pct) { return isnan(pct) ? -1 : (int)lroundf(pct); }
static bool cloudStateChanged(const CloudSnapshot& a, const CloudSnapshot& b) {
  if (a.motorOn != b.motorOn || a.mode != b.mode || a.fault != b.fault || a.lastStop != b.lastStop ||
      a.lastStart != b.lastStart || a.nodeOnline != b.nodeOnline || a.setupDone != b.setupDone ||
      cloudLevelKey(a.levelPct) != cloudLevelKey(b.levelPct) || strcmp(a.schedulesKey, b.schedulesKey) ||
      strcmp(a.waitId, b.waitId) || a.waitReason != b.waitReason)
    return true;
  // During tank setup the app shows the distance live: send each whole-cm change
  return !a.setupDone && cloudLevelKey(a.distanceCm) != cloudLevelKey(b.distanceCm);
}

static bool cloudWriteState(const CloudSnapshot& s) {
  JsonDocument doc;
  if (isnan(s.levelPct)) doc["levelPct"] = nullptr; else doc["levelPct"] = lroundf(s.levelPct);
  if (isnan(s.distanceCm)) doc["distanceCm"] = nullptr; else doc["distanceCm"] = roundf(s.distanceCm * 10) / 10;
  doc["motorOn"] = s.motorOn;
  doc["mode"] = s.mode;
  doc["fault"] = s.fault;
  doc["lastStop"] = s.lastStop;
  if (s.lastStart) doc["lastStart"] = s.lastStart; else doc["lastStart"] = nullptr;
  if (s.motorOn && cloudHaveTime) doc["motorStartedAt"] = cloudAt(millis() - s.motorOnForMs);
  else doc["motorStartedAt"] = nullptr;
  if (s.restLeftMs >= 0 && cloudHaveTime) doc["restEndsAt"] = cloudNow() + s.restLeftMs;
  else doc["restEndsAt"] = nullptr;
  doc["nodeOnline"] = s.nodeOnline;
  if (s.battMv) doc["nodeBattMv"] = s.battMv; else doc["nodeBattMv"] = nullptr;
  if (s.nodeHeard) { doc["nodeRssi"] = s.rssi; doc["nodeSnr"] = roundf(s.snr * 10) / 10; }
  else { doc["nodeRssi"] = nullptr; doc["nodeSnr"] = nullptr; }
  doc["wifiRssi"] = WiFi.RSSI();
  doc["fw"] = FW_VERSION;
  doc["setupDone"] = s.setupDone;
  if (s.schedulesKey[0]) doc["schedulesKey"] = s.schedulesKey; else doc["schedulesKey"] = nullptr;
  if (s.waitId[0] && s.waitReason) {
    doc["scheduleWait"]["scheduleId"] = s.waitId;
    doc["scheduleWait"]["reason"] = s.waitReason;
  } else {
    doc["scheduleWait"] = nullptr;
  }
  if (otaStatus) {
    JsonObject o = doc["ota"].to<JsonObject>();
    o["status"] = (const char*)otaStatus;
    if (otaProgress >= 0) o["progress"] = (int)otaProgress;
    if (otaTarget[0]) o["target"] = otaTarget;
    if (otaError) o["error"] = (const char*)otaError;
  } else {
    doc["ota"] = nullptr;
  }
  doc["updatedAt"][".sv"] = "timestamp";
  String body, resp;
  serializeJson(doc, body);
  uint32_t sentAt = millis();
  int code = cloudDb("PUT", "/state", body, &resp);
  if (code != 200) { LOG("[CLOUD] State write failed (HTTP %d)", code); return false; }
  // The answer holds the server's time for updatedAt: use it as our clock.
  JsonDocument filter, ans;
  filter["updatedAt"] = true;
  if (!deserializeJson(ans, resp, DeserializationOption::Filter(filter)) && ans["updatedAt"].is<int64_t>()) {
    bool first = !cloudHaveTime;
    cloudServerMs = ans["updatedAt"].as<int64_t>();
    cloudServerAtMs = sentAt + (millis() - sentAt) / 2;
    cloudHaveTime = true;
    // No internet time yet (NTP blocked or slow): the server's time is good enough for schedules
    if (time(nullptr) < CLOCK_VALID_AFTER) {
      int64_t ms = cloudNow();
      struct timeval tv = { (time_t)(ms / 1000), (suseconds_t)((ms % 1000) * 1000) };
      settimeofday(&tv, nullptr);
      LOG("[CLOCK] Set from Firebase server time");
    }
    // Times that needed the clock were left empty: write them again soon
    if (first && (s.motorOn || s.restLeftMs >= 0)) cloudStateAgain = true;
  }
  cloudSent = s;
  cloudOtaKeySent = cloudOtaKey();
  cloudStateSent = true;
  cloudStateAtMs = millis();
  return true;
}

static bool cloudServiceState() {
  if (!cloudReady) return true;
  CloudSnapshot s;
  portENTER_CRITICAL(&cloudLock);
  s = cloudSnap;
  portEXIT_CRITICAL(&cloudLock);
  uint32_t since = millis() - cloudStateAtMs;
  bool urgent = s.motorOn != cloudSent.motorOn || s.mode != cloudSent.mode ||
                s.fault != cloudSent.fault || s.nodeOnline != cloudSent.nodeOnline;
  bool due = !cloudStateSent || since >= CLOUD_STATE_HEARTBEAT_MS ||
             cloudOtaKey() != cloudOtaKeySent ||
             (urgent && cloudStateChanged(s, cloudSent)) ||
             ((cloudStateChanged(s, cloudSent) || cloudStateAgain) && since >= CLOUD_STATE_MIN_GAP_MS);
  if (!due) return true;
  cloudStateAgain = false;
  return cloudWriteState(s);
}

// Immediately pushes /state if relay, mode, fault, or sensor link changed while core 0 was busy elsewhere.
static bool cloudFlushUrgentState() {
  if (!cloudReady) return true;
  CloudSnapshot s;
  portENTER_CRITICAL(&cloudLock);
  s = cloudSnap;
  portEXIT_CRITICAL(&cloudLock);
  bool urgent = s.motorOn != cloudSent.motorOn || s.mode != cloudSent.mode ||
                s.fault != cloudSent.fault || s.nodeOnline != cloudSent.nodeOnline;
  if (!urgent) return true;
  cloudStateAgain = false;
  return cloudWriteState(s);
}

// Server push worker (server/worker.mjs) delivers all alerts to owner + family members with
// receipt monitoring without opening a 3rd TLS session on ESP32. Set to 1 only for standalone builds.
#ifndef CONTROLLER_DIRECT_PUSH
#define CONTROLLER_DIRECT_PUSH 0
#endif
#if CONTROLLER_DIRECT_PUSH
#include "notify.h"
#endif

// ---- events -------------------------------------------------------------------------------
static bool cloudServiceEvents() {
  CloudEvent e;
  for (int i = 0; i < 4 && xQueuePeek(cloudEvents, &e, 0) == pdTRUE; i++) {
    if (!cloudFlushUrgentState()) return false;
    JsonDocument doc;
    doc["type"] = e.type;
    if (cloudHaveTime) doc["at"] = cloudAt(e.ms); else doc["at"][".sv"] = "timestamp";
    if (isnan(e.levelPct)) doc["levelPct"] = nullptr; else doc["levelPct"] = lroundf(e.levelPct);
    if (e.startReason) doc["startReason"] = e.startReason;
    if (e.stopReason) { doc["stopReason"] = e.stopReason; doc["ranSec"] = e.ranSec; }
    if (e.fault) doc["fault"] = e.fault;
    if (e.battMv) doc["battMv"] = e.battMv;
    if (e.fw) doc["fw"] = e.fw;
    if (e.skipReason) doc["skipReason"] = e.skipReason;
    if (e.scheduleId[0]) doc["scheduleId"] = e.scheduleId;
    if (!strcmp(e.type, "leak_suspected")) doc["dropPct"] = e.amount;
    if (!strcmp(e.type, "pump_slow")) doc["slowerPct"] = e.amount;
    String body;
    serializeJson(doc, body);
    int code = cloudDb("POST", "/events", body);
    if (code <= 0 || code == 401 || code >= 500) return false;   // try again later
    if (!cloudOkCode(code)) LOG("[CLOUD] Event %s refused (HTTP %d) - dropped", e.type, code);
    xQueueReceive(cloudEvents, &e, 0);
    if (!cloudFlushUrgentState()) return false;
#if CONTROLLER_DIRECT_PUSH
    if (cloudOkCode(code)) notifyForEvent(e);            // the owner's alert, if switched on
#endif
  }
  return true;
}

// ---- command answers ----------------------------------------------------------------------
static bool cloudAnswer(const char* id, const char* status, const char* reason) {
  JsonDocument doc;
  doc["status"] = status;
  if (reason) doc["reason"] = reason;
  doc["doneAt"][".sv"] = "timestamp";
  String body, sub = String("/commands/") + id;
  serializeJson(doc, body);
  int code = cloudDb("PATCH", sub.c_str(), body);
  if (code <= 0 || code == 401 || code >= 500) return false;
  if (!cloudOkCode(code)) LOG("[CLOUD] Answer to command %s refused (HTTP %d)", id, code);
  return true;
}
static bool cloudServiceAnswers() {
  CloudAnswer a;
  while (xQueuePeek(cloudAnswers, &a, 0) == pdTRUE) {
    if (!cloudAnswer(a.id, a.done ? "done" : "rejected", a.reason)) return false;
    xQueueReceive(cloudAnswers, &a, 0);
  }
  if (cloudRebootWanted && !cloudRebootAtMs) cloudRebootAtMs = millis() + 250;
  return true;
}

// ---- settings -----------------------------------------------------------------------------
static uint32_t cloudConfigAtMs = 0;
static bool     cloudConfigFetched = false;

static bool cloudSettingsDiffer(const CloudSettings& a, const CloudSettings& b) {
  // The app works in whole centimetres
  return lroundf(a.fullCm) != lroundf(b.fullCm) || lroundf(a.emptyCm) != lroundf(b.emptyCm) ||
         a.startPct != b.startPct || a.stopPct != b.stopPct || a.autoRefill != b.autoRefill ||
         a.minOffSec != b.minOffSec || a.maxRunMin != b.maxRunMin;
}

// Sends the controller's settings to the app. A controller that is not set up yet (or was reset
// with `factory`) has only factory defaults: it removes its settings from the app instead, so the
// app shows "waiting for the controller's settings" rather than numbers that are not real.
static bool cloudPublishSettings() {
  CloudSettings l;
  bool set;
  portENTER_CRITICAL(&cloudLock);
  l = cloudLocal;
  set = cloudLocalSet;
  portEXIT_CRITICAL(&cloudLock);
  bool wasDirty = cloudDirty;
  cloudPublishWanted = false;
  if (!set) {
    int code = cloudDb("DELETE", "/config", "");
    if (code <= 0 || code == 401 || code >= 500) { cloudPublishWanted = true; return false; }
    LOG("[CLOUD] Controller not set up yet - no settings shown in the app until setup is saved");
    if (wasDirty && !cloudPublishWanted) { cloudDirty = false; cloudDirtySent = true; }
    return true;
  }
  JsonDocument doc;
  doc["startPct"] = l.startPct;
  doc["stopPct"] = l.stopPct;
  doc["autoRefill"] = l.autoRefill;
  doc["fullCm"] = lroundf(l.fullCm);
  doc["emptyCm"] = lroundf(l.emptyCm);
  doc["minOffSec"] = l.minOffSec;
  doc["maxRunMin"] = l.maxRunMin;
  doc["updatedAt"][".sv"] = "timestamp";
  doc["updatedBy"] = cloudUid;
  String body;
  serializeJson(doc, body);
  int code = cloudDb("PUT", "/config", body);
  if (code <= 0 || code == 401 || code >= 500) { cloudPublishWanted = true; return false; }
  if (!cloudOkCode(code)) LOG("[CLOUD] Settings outside the app's limits (HTTP %d) - not shown in the app", code);
  else LOG("[CLOUD] Controller settings sent to the app");
  if (wasDirty && !cloudPublishWanted) { cloudDirty = false; cloudDirtySent = true; }
  return true;
}

static bool cloudFetchSettings() {
  String resp;
  int code = cloudDb("GET", "/config", "", &resp);
  if (code != 200) return code > 0 && code != 401 && code < 500;
  cloudConfigAtMs = millis();
  cloudConfigFetched = true;
  JsonDocument doc;
  if (deserializeJson(doc, resp)) return true;
  bool set;
  portENTER_CRITICAL(&cloudLock);
  set = cloudLocalSet;
  portEXIT_CRITICAL(&cloudLock);
  if (!set) {                                                // not set up: share nothing
    if (doc.isNull()) {
      if (cloudDirty) { cloudDirty = false; cloudDirtySent = true; }
      return true;
    }
    // Our old settings (e.g. before `factory`) are removed; the app cannot change an unset controller.
    if (cloudDirty || strcmp(doc["updatedBy"] | "", cloudUid) == 0) return cloudPublishSettings();
    return true;
  }
  if (doc.isNull()) return cloudPublishSettings();           // nothing there yet: ours is it
  for (const char* k : { "fullCm", "emptyCm", "startPct", "stopPct", "minOffSec", "maxRunMin" })
    if (!doc[k].is<float>()) return cloudPublishSettings();  // incomplete: replace with ours
  if (!doc["autoRefill"].is<bool>()) return cloudPublishSettings();
  CloudSettings app = {
    doc["fullCm"] | NAN, doc["emptyCm"] | NAN,
    (uint8_t)(doc["startPct"] | 0), (uint8_t)(doc["stopPct"] | 0), doc["autoRefill"] | false,
    (uint16_t)(doc["minOffSec"] | 0), (uint16_t)(doc["maxRunMin"] | 0) };
  CloudSettings l;
  portENTER_CRITICAL(&cloudLock);
  l = cloudLocal;
  portEXIT_CRITICAL(&cloudLock);
  if (!cloudSettingsDiffer(app, l)) {
    portENTER_CRITICAL(&cloudLock);
    bool unchanged = !cloudSettingsDiffer(app, cloudLocal);
    if (unchanged && cloudDirty) { cloudDirty = false; cloudDirtySent = true; }
    portEXIT_CRITICAL(&cloudLock);
    return true;
  }
  // Changed here and not sent yet, or the newest copy there is ours: ours wins.
  if (cloudDirty || strcmp(doc["updatedBy"] | "", cloudUid) == 0) return cloudPublishSettings();
  xQueueOverwrite(cloudAppSettings, &app);                    // changed in the app: core 1 checks it
  return true;
}

static bool cloudServiceSettings() {
  if (cloudPublishWanted) return cloudPublishSettings();
  if (!cloudConfigFetched || millis() - cloudConfigAtMs >= CLOUD_CONFIG_POLL_MS) return cloudFetchSettings();
  return true;
}

// ---- admin / installer settings (/adminConfig) --------------------------------------------
static uint32_t cloudAdminAtMs = 0;
static bool     cloudAdminFetched = false;

static bool cloudAdminSettingsDiffer(const CloudAdminSettings& a, const CloudAdminSettings& b) {
  return a.noRiseMin != b.noRiseMin || a.noRisePct != b.noRisePct ||
         a.linkTimeoutSec != b.linkTimeoutSec || a.nodeOfflineSec != b.nodeOfflineSec ||
         a.restoreDelaySec != b.restoreDelaySec;
}

static bool cloudPublishAdminSettings() {
  CloudAdminSettings l;
  portENTER_CRITICAL(&cloudLock);
  l = cloudLocalAdmin;
  portEXIT_CRITICAL(&cloudLock);
  cloudAdminPublishWanted = false;
  JsonDocument doc;
  doc["noRiseMin"] = l.noRiseMin;
  doc["noRisePct"] = l.noRisePct;
  doc["linkTimeoutSec"] = l.linkTimeoutSec;
  doc["nodeOfflineSec"] = l.nodeOfflineSec;
  doc["restoreDelaySec"] = l.restoreDelaySec;
  doc["nodeId"] = l.nodeId;
  doc["updatedAt"][".sv"] = "timestamp";
  doc["updatedBy"] = cloudUid;
  String body;
  serializeJson(doc, body);
  int code = cloudDb("PUT", "/adminConfig", body);
  if (code <= 0 || code == 401 || code >= 500) { cloudAdminPublishWanted = true; return false; }
  if (cloudOkCode(code)) LOG("[CLOUD] Installer settings sent to admin dashboard");
  else LOG("[CLOUD] Admin settings write failed (HTTP %d)", code);
  return true;
}

static bool cloudFetchAdminSettings() {
  String resp;
  int code = cloudDb("GET", "/adminConfig", "", &resp);
  if (code != 200) return code > 0 && code != 401 && code < 500;
  cloudAdminAtMs = millis();
  cloudAdminFetched = true;
  JsonDocument doc;
  if (deserializeJson(doc, resp) || doc.isNull()) return cloudPublishAdminSettings();
  for (const char* k : { "noRiseMin", "noRisePct", "linkTimeoutSec", "nodeOfflineSec", "restoreDelaySec" })
    if (!doc[k].is<int>()) return cloudPublishAdminSettings();
  CloudAdminSettings adm = {
    (uint8_t)(doc["noRiseMin"] | 0), (uint8_t)(doc["noRisePct"] | 0),
    (uint16_t)(doc["linkTimeoutSec"] | 0), (uint16_t)(doc["nodeOfflineSec"] | 0),
    (uint16_t)(doc["restoreDelaySec"] | 0), (uint32_t)(doc["nodeId"] | 0)
  };
  CloudAdminSettings l;
  portENTER_CRITICAL(&cloudLock);
  l = cloudLocalAdmin;
  portEXIT_CRITICAL(&cloudLock);
  bool nodeDiffers = adm.nodeId != l.nodeId;
  if (!cloudAdminSettingsDiffer(adm, l)) {
    if (nodeDiffers) return cloudPublishAdminSettings();
    return true;
  }
  if (strcmp(doc["updatedBy"] | "", cloudUid) == 0) return cloudPublishAdminSettings();
  xQueueOverwrite(cloudAdminSettings, &adm);
  return true;
}

static bool cloudServiceAdminSettings() {
  if (!cloudReady) return true;
  if (cloudAdminPublishWanted) return cloudPublishAdminSettings();
  if (!cloudAdminFetched || millis() - cloudAdminAtMs >= CLOUD_CONFIG_POLL_MS) return cloudFetchAdminSettings();
  return true;
}

// ---- hourly levels (insights.h) -----------------------------------------------------------
static bool cloudServiceLevels() {
  CloudLevel l;
  for (int i = 0; i < 4 && xQueuePeek(cloudLevels, &l, 0) == pdTRUE; i++) {
    String sub = String("/levels/") + l.date;
    int code;
    if (l.pct < 0) {
      code = cloudDb("DELETE", sub.c_str(), "");
    } else {
      char body[16];
      snprintf(body, sizeof(body), "{\"%02u\":%d}", l.hour, l.pct);
      code = cloudDb("PATCH", sub.c_str(), body);
    }
    if (code <= 0 || code == 401 || code >= 500) return false;   // try again later
    if (!cloudOkCode(code)) LOG("[CLOUD] Level %s %02u refused (HTTP %d) - dropped", l.date, l.hour, code);
    xQueueReceive(cloudLevels, &l, 0);
  }
  return true;
}

// ---- fill schedules -----------------------------------------------------------------------
static uint32_t cloudSchedAtMs = 0;
static bool     cloudSchedFetched = false;

static void cloudAddDay(uint8_t& mask, JsonVariantConst d) {
  int n = d | 0;
  if (n >= 1 && n <= 7) mask |= 1 << (n - 1);
}

// Reads all schedules; core 1 gets them only when the key differs from the ones it holds.
// Nothing there (no schedules, or the tank was removed from the account) = an empty list.
static bool cloudFetchSchedules() {
  String resp;
  int code = cloudDb("GET", "/schedules", "", &resp);
  if (code != 200) return code > 0 && code != 401 && code < 500;
  cloudSchedAtMs = millis();
  cloudSchedFetched = true;
  JsonDocument doc;
  if (deserializeJson(doc, resp)) return true;
  static SchedTable t;
  t = {};
  unsigned total = 0;
  long long newest = 0;
  if (doc.is<JsonObjectConst>()) {
    for (JsonPairConst kv : doc.as<JsonObjectConst>()) {
      total++;
      JsonVariantConst v = kv.value();
      long long up = v["updatedAt"] | 0LL;
      if (up > newest) newest = up;
      if (t.count >= SCHED_MAX || strcmp(v["type"] | "", "fill") != 0) continue;
      const char* hm = v["time"] | "";
      int h = -1, m = -1;
      if (strlen(hm) != 5 || sscanf(hm, "%2d:%2d", &h, &m) != 2 || h < 0 || h > 23 || m < 0 || m > 59) continue;
      uint8_t mask = 0;
      JsonVariantConst days = v["days"];
      if (days.is<JsonArrayConst>()) for (JsonVariantConst d : days.as<JsonArrayConst>()) cloudAddDay(mask, d);
      else if (days.is<JsonObjectConst>()) for (JsonPairConst d : days.as<JsonObjectConst>()) cloudAddDay(mask, d.value());
      if (!mask || strlen(kv.key().c_str()) >= sizeof(t.s[0].id)) continue;
      SchedEntry& e = t.s[t.count++];
      strlcpy(e.id, kv.key().c_str(), sizeof(e.id));
      e.days = mask;
      e.minute = h * 60 + m;
      e.enabled = v["enabled"] | false;
    }
  }
  snprintf(t.key, sizeof(t.key), "%u:%lld", total, newest);
  char held[24];
  portENTER_CRITICAL(&cloudLock);
  strlcpy(held, cloudSnap.schedulesKey, sizeof(held));
  portEXIT_CRITICAL(&cloudLock);
  if (strcmp(held, t.key) != 0) xQueueOverwrite(cloudAppSchedules, &t);
  return true;
}

static bool cloudServiceSchedules() {
  if (!cloudReady) return true;
  if (cloudSchedFetched && millis() - cloudSchedAtMs < CLOUD_CONFIG_POLL_MS) return true;
  return cloudFetchSchedules();
}

// ---- command stream (server-sent events) --------------------------------------------------
static String   cloudLine, cloudEventName, cloudData;
static bool     cloudStreamOpen = false, cloudStreamFirst = false, cloudLineTooLong = false;
static bool     cloudStreamChunked = false;
static uint32_t cloudChunkRem = 0;
static uint8_t  cloudChunkState = 0;    // 0 = len line, 1 = payload, 2 = crlf after payload
static char     cloudChunkLenBuf[12];
static uint8_t  cloudChunkLenPos = 0;
static uint32_t cloudStreamByteMs = 0, cloudCmdPollAtMs = 0;
#define CLOUD_CMD_REST_POLL_MS 4000UL
static uint32_t cloudStreamRetryAt = 0, cloudStreamBackoff = 0;
static char     cloudHandled[8][32];
static uint8_t  cloudHandledNext = 0;

static void cloudStreamClose() {
  cloudStreamClient.stop();
  cloudStreamOpen = false;
}

static bool cloudStreamConnect() {
  String host = cloudProject->dbHost;
  String path = String("/devices/") + cloudDeviceId + "/commands.json?auth=" + cloudToken;
  for (int hop = 0; hop < 3; hop++) {
    cloudStreamClient.stop();
    cloudStreamClient.setConnectionTimeout(4500);
    cloudStreamClient.setHandshakeTimeout(5);
    cloudStreamClient.setTimeout(4000);   // bound readStringUntil() header reads
    if (!cloudStreamClient.connect(host.c_str(), 443, 4500)) return false;
    cloudStreamClient.printf("GET %s HTTP/1.1\r\nHost: %s\r\nAccept: text/event-stream\r\n"
                             "Cache-Control: no-cache\r\n\r\n", path.c_str(), host.c_str());
    String status = cloudStreamClient.readStringUntil('\n');
    int code = status.length() > 12 ? status.substring(9, 12).toInt() : 0;
    String location;
    bool chunked = false;
    for (;;) {                          // headers
      String h = cloudStreamClient.readStringUntil('\n');
      h.trim();
      if (!h.length()) break;
      if (h.startsWith("Location:") || h.startsWith("location:")) location = h.substring(9);
      String lower = h;
      lower.toLowerCase();
      if (lower.startsWith("transfer-encoding:") && lower.indexOf("chunked") >= 0) chunked = true;
      if (!cloudStreamClient.connected() && !cloudStreamClient.available()) break;
    }
    if (code == 200) {
      cloudStreamOpen = true;
      cloudStreamFirst = true;
      cloudStreamChunked = chunked;
      cloudChunkRem = 0;
      cloudChunkState = 0;
      cloudChunkLenPos = 0;
      cloudStreamByteMs = millis();
      cloudLine = cloudEventName = cloudData = "";
      cloudLine.reserve(256);
      cloudLineTooLong = false;
      return true;
    }
    if ((code == 307 || code == 302) && location.length()) {   // Firebase may move the stream
      location.trim();
      int start = location.indexOf("://");
      int slash = location.indexOf('/', start + 3);
      if (start < 0 || slash < 0) return false;
      host = location.substring(start + 3, slash);
      path = location.substring(slash);
      continue;
    }
    if (code == 401) cloudHaveToken = false;
    LOG("[CLOUD] Command stream refused (HTTP %d)", code);
    return false;
  }
  return false;
}

static bool cloudAlreadyHandled(const char* id) {
  for (auto& h : cloudHandled) if (!strcmp(h, id)) return true;
  return false;
}

// One command entry from the stream. Old answered ones are tidied away when the stream opens.
static bool cloudExamine(const char* id, JsonVariantConst cmd, bool tidy) {
  if (!cmd.is<JsonObjectConst>() || strlen(id) == 0 || strlen(id) >= 32) return true;
  const char* status = cmd["status"] | "";
  int64_t at = cmd["at"] | (int64_t)0;
  if (strcmp(status, "pending") != 0) {
    if (tidy && cloudHaveTime && at > 0 && cloudNow() - at > (int64_t)CLOUD_CLEANUP_AGE_MS) {
      String sub = String("/commands/") + id;
      int code = cloudDb("DELETE", sub.c_str(), "");
      if (code <= 0 || code == 401) return false;
    }
    return true;
  }
  if (cloudAlreadyHandled(id)) return true;
  strlcpy(cloudHandled[cloudHandledNext], id, 32);
  cloudHandledNext = (cloudHandledNext + 1) % 8;
  if (cloudHaveTime && cloudNow() - at > (int64_t)CLOUD_COMMAND_MAX_AGE_MS) {
    LOG("[CLOUD] Command %s is too old - expired", id);
    return cloudAnswer(id, "expired", nullptr);
  }
  const char* name = cmd["cmd"] | "";
  CloudCommand c = {};
  strlcpy(c.id, id, sizeof(c.id));
  if (!strcmp(name, "motor_on"))         c.cmd = CloudCmd::MOTOR_ON;
  else if (!strcmp(name, "motor_off"))   c.cmd = CloudCmd::MOTOR_OFF;
  else if (!strcmp(name, "reset_fault")) c.cmd = CloudCmd::RESET_FAULT;
  else if (!strcmp(name, "factory_reset")) c.cmd = CloudCmd::FACTORY_RESET;
  else if (!strcmp(name, "update_firmware")) c.cmd = CloudCmd::UPDATE_FIRMWARE;
  else if (!strcmp(name, "sync_config")) {
    cloudConfigSyncNow = true;
    return cloudAnswer(id, "done", nullptr);
  }
  else if (!strcmp(name, "calib_full"))  c.cmd = CloudCmd::CALIB_FULL;
  else if (!strcmp(name, "calib_empty")) c.cmd = CloudCmd::CALIB_EMPTY;
  else if (!strcmp(name, "watch"))     { c.cmd = CloudCmd::WATCH_ON; c.param = (uint32_t)(cmd["minutes"] | 10); }
  else if (!strcmp(name, "watch_off"))   c.cmd = CloudCmd::WATCH_OFF;
  else if (!strcmp(name, "pair"))        c.cmd = CloudCmd::PAIR_SCAN;
  else if (!strcmp(name, "pair_id"))   { c.cmd = CloudCmd::PAIR_ID; c.param = (uint32_t)(cmd["nodeId"] | 0); }
  else if (!strcmp(name, "unpair"))      c.cmd = CloudCmd::UNPAIR;
  else if (!strcmp(name, "reboot"))      c.cmd = CloudCmd::REBOOT;
  else if (!strcmp(name, "activate")) {
    JsonVariantConst t = cmd["settings"];
    if (!t.is<JsonObjectConst>()) return cloudAnswer(id, "rejected", "invalid_settings");
    c.cmd = CloudCmd::ACTIVATE;
    c.setup = { t["emptyCm"] | NAN, t["fullCm"] | NAN, t["fillMin"] | NAN,
                t["startPct"] | -1, t["stopPct"] | -1, t["autoRefill"] | false };
  }
  else return cloudAnswer(id, "rejected", nullptr);
  if (xQueueSend(cloudCommands, &c, 0) != pdTRUE) return cloudAnswer(id, "rejected", "fault");
  return true;
}

static bool cloudStreamMessage() {
  if (cloudEventName == "keep-alive") return true;
  if (cloudEventName == "cancel" || cloudEventName == "auth_revoked") {
    if (cloudEventName == "auth_revoked") cloudHaveToken = false;
    cloudStreamClose();
    return true;
  }
  if (cloudEventName != "put" && cloudEventName != "patch") return true;
  JsonDocument doc;
  if (deserializeJson(doc, cloudData)) return true;
  const char* path = doc["path"] | "/";
  JsonVariantConst data = doc["data"];
  bool tidy = cloudStreamFirst;
  cloudStreamFirst = false;
  if (!strcmp(path, "/")) {
    if (!data.is<JsonObjectConst>()) return true;
    bool didTidy = false;
    for (JsonPairConst kv : data.as<JsonObjectConst>()) {
      bool allowTidy = tidy && cloudEventName == "put" && !didTidy;
      const char* st = kv.value()["status"] | "";
      int64_t at = kv.value()["at"] | (int64_t)0;
      if (allowTidy && strcmp(st, "pending") != 0 && cloudHaveTime && at > 0 &&
          cloudNow() - at > (int64_t)CLOUD_CLEANUP_AGE_MS) {
        didTidy = true;
      }
      if (!cloudExamine(kv.key().c_str(), kv.value(), allowTidy)) return false;
      if (!cloudFlushUrgentState()) return false;
    }
    return true;
  }
  if (strchr(path + 1, '/')) return true;       // a single field changed: nothing new to run
  return cloudExamine(path + 1, data, false);
}

// A failed stream never stops the state / events / settings sync: it retries on its own timer.
static bool cloudServiceStream() {
  if (!cloudStreamOpen) {
    if ((int32_t)(millis() - cloudStreamRetryAt) < 0) return true;
    if (!cloudStreamConnect()) {
      cloudStreamClient.stop();
      cloudStreamBackoff = cloudStreamBackoff ? min(cloudStreamBackoff * 2, (uint32_t)120000) : 5000;
      cloudStreamRetryAt = millis() + cloudStreamBackoff;
      LOG("[CLOUD] Command stream retry in %lu s", (unsigned long)(cloudStreamBackoff / 1000));
      return true;
    }
    cloudStreamBackoff = 0;
    LOG("[CLOUD] Command stream open - app commands arrive live");
  }
  if (!cloudStreamClient.connected()) { cloudStreamClose(); return true; }   // reopen next round
  auto feedSseChar = [&](char ch) -> int {
    if (ch == '\r') return 1;
    if (ch != '\n') {
      if (cloudLine.length() < CLOUD_STREAM_MAX_LINE) cloudLine += ch;
      else cloudLineTooLong = true;
      return 1;
    }
    if (cloudLine.length() == 0) {              // blank line: the message is complete
      bool ok = cloudStreamMessage();
      cloudEventName = cloudData = "";
      cloudLine = "";
      cloudLineTooLong = false;
      if (!ok) return -1;
      if (!cloudStreamOpen) return 0;
      return 1;
    } else if (cloudLine.startsWith("event:")) {
      cloudEventName = cloudLine.substring(6);
      cloudEventName.trim();
    } else if (cloudLine.startsWith("data:")) {
      if (cloudLineTooLong) LOG("[CLOUD] Stream message too large - skipped");
      else cloudData = cloudLine.substring(5);
    }
    cloudLine = "";
    cloudLineTooLong = false;
    return 1;
  };
  int budget = 2048;
  while (budget-- > 0 && cloudStreamClient.available()) {
    char ch = (char)cloudStreamClient.read();
    cloudStreamByteMs = millis();
    if (cloudStreamChunked) {
      if (cloudChunkState == 0) {
        if (ch == '\r') continue;
        if (ch == '\n') {
          cloudChunkLenBuf[cloudChunkLenPos] = '\0';
          cloudChunkLenPos = 0;
          if (!cloudChunkLenBuf[0]) continue;
          cloudChunkRem = (uint32_t)strtoul(cloudChunkLenBuf, nullptr, 16);
          if (cloudChunkRem == 0) { cloudStreamClose(); return true; }
          cloudChunkState = 1;
        } else if (cloudChunkLenPos + 1 < sizeof(cloudChunkLenBuf) && ch != ';') {
          cloudChunkLenBuf[cloudChunkLenPos++] = ch;
        }
        continue;
      }
      if (cloudChunkState == 2) {
        if (ch == '\n') cloudChunkState = 0;
        continue;
      }
      if (cloudChunkRem > 0) cloudChunkRem--;
      if (cloudChunkRem == 0) cloudChunkState = 2;
    }
    int r = feedSseChar(ch);
    if (r < 0) return false;
    if (r == 0) return true;
  }
  if (millis() - cloudStreamByteMs > CLOUD_STREAM_IDLE_MS) {
    LOG("[CLOUD] Command stream silent - reconnecting");
    cloudStreamClose();
  }
  return true;
}

// Unconditional 4 s REST poll keeps commands working within ~4 s even when the SSE stream misses
// push events or only delivers keep-alives, and keeps the cloudDb keep-alive TLS socket warm.
static bool cloudServiceCommandsRest() {
  if (cloudCmdPollAtMs && millis() - cloudCmdPollAtMs < CLOUD_CMD_REST_POLL_MS) return true;
  cloudCmdPollAtMs = millis();

  String resp;
  int code = cloudDb("GET", "/commands", "", &resp);
  if (code <= 0 || code == 401 || code >= 500) return false;
  if (code != 200 || resp == "null" || !resp.length()) return true;

  JsonDocument doc;
  if (deserializeJson(doc, resp) || !doc.is<JsonObjectConst>()) return true;
  bool didTidy = false;
  for (JsonPairConst kv : doc.as<JsonObjectConst>()) {
    const char* st = kv.value()["status"] | "";
    int64_t at = kv.value()["at"] | (int64_t)0;
    bool allowTidy = !didTidy && strcmp(st, "pending") != 0 && cloudHaveTime && at > 0 &&
                     cloudNow() - at > (int64_t)CLOUD_CLEANUP_AGE_MS;
    if (allowTidy) didTidy = true;
    if (!cloudExamine(kv.key().c_str(), kv.value(), allowTidy)) return false;
    if (!cloudFlushUrgentState()) return false;
  }
  return true;
}

#include "ota_update.h"

// ---- the task -----------------------------------------------------------------------------
static bool cloudStep() {
  if (!cloudHaveToken || millis() - cloudTokenAtMs >= CLOUD_TOKEN_RENEW_MS) {
    cloudStreamClose();
    cloudDbClient.stop();
    if (!cloudSignIn()) return false;
  }
  if (cloudFreshLogin) {
    JsonDocument doc;
    doc["fw"] = FW_VERSION;
    doc["model"] = CLOUD_MODEL;
    String body;
    serializeJson(doc, body);
    int code = cloudDb("PATCH", "/info", body);
    if (!cloudOkCode(code)) { LOG("[CLOUD] info write failed (HTTP %d)", code); return false; }
    cloudStateSent = false;          // full state right away (it also sets the clock)
    cloudConfigFetched = false;      // and compare settings right away
    cloudAdminFetched = false;       // and installer/dry-run settings right away
    cloudSchedFetched = false;       // and schedules
    cloudFreshLogin = false;
  }
  if (cloudConfigSyncNow) {
    cloudConfigSyncNow = false;
    cloudConfigFetched = false;
    cloudAdminFetched = false;
  }
  if (!cloudServiceState()) return false;
  cloudStatusText = "connected";
  if (!cloudServiceAnswers()) return false;
  if (!cloudServiceEvents()) return false;
  if (!cloudServiceState()) return false;
  if (!cloudServiceStream()) return false;
  if (!cloudServiceCommandsRest()) return false;
  if (!cloudServiceAnswers()) return false;
  if (!cloudServiceLevels()) return false;
  if (!cloudFlushUrgentState()) return false;
  if (!cloudServiceSettings()) return false;
  if (!cloudFlushUrgentState()) return false;
  if (!cloudServiceAdminSettings()) return false;
  if (!cloudFlushUrgentState()) return false;
  if (!cloudServiceSchedules()) return false;
  if (!cloudFlushUrgentState()) return false;
  if (!cloudServiceAnswers()) return false;
  if (!otaServiceCloud()) return false;
  return cloudFlushUrgentState();
}

static bool cloudUrgentPending() {
  CloudSnapshot s;
  portENTER_CRITICAL(&cloudLock);
  s = cloudSnap;
  portEXIT_CRITICAL(&cloudLock);
  return !cloudStateSent || s.motorOn != cloudSent.motorOn ||
         s.mode != cloudSent.mode || s.fault != cloudSent.fault ||
         s.nodeOnline != cloudSent.nodeOnline;
}

static void cloudTask(void*) {
  size_t bundleSize = x509_crt_bundle_end - x509_crt_bundle_start;
  cloudDbClient.setCACertBundle(x509_crt_bundle_start, bundleSize);
  cloudDbClient.setConnectionTimeout(4500);
  cloudDbClient.setTimeout(4500);
  cloudDbClient.setHandshakeTimeout(5);
  cloudAuthClient.setCACertBundle(x509_crt_bundle_start, bundleSize);
  cloudAuthClient.setConnectionTimeout(4500);
  cloudAuthClient.setTimeout(4500);
  cloudAuthClient.setHandshakeTimeout(5);
  cloudStreamClient.setCACertBundle(x509_crt_bundle_start, bundleSize);
  cloudStreamClient.setConnectionTimeout(4500);
  cloudStreamClient.setTimeout(4000);
  cloudStreamClient.setHandshakeTimeout(5);
  uint32_t retryAt = 0, lastAttemptAt = 0, backoff = CLOUD_RETRY_MIN_MS;
  bool wasConnected = false;
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(20));
    if (WiFi.status() != WL_CONNECTED) {
      if (wasConnected) { cloudStreamClose(); cloudDbClient.stop(); wasConnected = false; }
      retryAt = 0;
      backoff = CLOUD_RETRY_MIN_MS;
      cloudStatusText = "waiting for home Wi-Fi";
      vTaskDelay(pdMS_TO_TICKS(250));
      continue;
    }
    if ((int32_t)(millis() - retryAt) < 0) {
      // If motor/mode/fault just changed during backoff (e.g. pump resumed after power cut), retry promptly.
      if (cloudSignInProblem || !cloudUrgentPending() || millis() - lastAttemptAt < CLOUD_RETRY_MIN_MS) {
        continue;
      }
    }
    lastAttemptAt = millis();
    if (cloudStep()) {
      if (!wasConnected) LOG("[CLOUD] Connected to Firebase (free memory %u bytes)", (unsigned)ESP.getFreeHeap());
      wasConnected = true;
      cloudEverConnected = true;
      backoff = CLOUD_RETRY_MIN_MS;
    } else {
      cloudStreamClose();
      cloudDbClient.stop();
      if (!cloudSignInProblem) cloudStatusText = "Firebase error, retrying";
      LOG("[CLOUD] Offline from Firebase - retrying in %lu s", (unsigned long)(backoff / 1000));
      retryAt = millis() + backoff;
      backoff = min(backoff * 2, (uint32_t)CLOUD_RETRY_MAX_MS);
      wasConnected = false;
    }
  }
}

// From setup(): queues always (so events can be recorded), the task only once provisioned.
void cloudBegin() {
  cloudEvents      = xQueueCreate(24, sizeof(CloudEvent));
  cloudCommands    = xQueueCreate(4, sizeof(CloudCommand));
  cloudAnswers     = xQueueCreate(8, sizeof(CloudAnswer));
  cloudAppSettings = xQueueCreate(1, sizeof(CloudSettings));
  cloudAdminSettings = xQueueCreate(1, sizeof(CloudAdminSettings));
  cloudAppSchedules = xQueueCreate(1, sizeof(SchedTable));
  cloudLevels      = xQueueCreate(30, sizeof(CloudLevel));   // a day of levels while offline
  cloudDirty = prefs.getUChar("cfgDirty", 0) == 1;
  cloudAdminPublishWanted = cloudDirty;
  otaBoot();                     // new firmware: verify it; last update rolled back: tell the app

  struct { char id[11]; char key[17]; } label = {};
  CloudCredentials creds = {};
  prefs.getBytes("phoneLabel", &label, sizeof(label));
  prefs.getBytes("cloud", &creds, sizeof(creds));
  for (const CloudProject& p : CLOUD_PROJECTS) if (!strcmp(creds.env, p.name)) cloudProject = &p;
  if (!label.id[0] || !creds.password[0] || !cloudProject) {
    cloudProject = nullptr;
    LOG("[CLOUD] Not provisioned - the app cannot see this controller yet");
    return;
  }
  strlcpy(cloudDeviceId, label.id, sizeof(cloudDeviceId));
  snprintf(cloudUid, sizeof(cloudUid), "device_%s", cloudDeviceId);
  strlcpy(cloudPassword, creds.password, sizeof(cloudPassword));
  cloudStatusText = "waiting for home Wi-Fi";
  xTaskCreatePinnedToCore(cloudTask, "cloud", 16384, nullptr, 1, nullptr, 0);
  LOG("[CLOUD] %s will sync with Firebase (%s) once home Wi-Fi is connected", cloudDeviceId, cloudProject->name);
}
