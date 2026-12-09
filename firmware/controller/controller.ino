/*
  ============================================================================
   AquaSense Motor Controller  —  firmware v1.1.1
   QuantumClk Technologies
  ============================================================================
   Hardware : ESP32 + Ra-02 (SX1278) LoRa + 30A relay module (load on NO)
              (for motors above 1 HP drive a contactor from this relay)
   Partner  : AquaSense Tank Node firmware v1.1.1 (protocol AQ1)

   WHAT IT DOES
   - Converts the Tank Node's distance reading into a tank level in %, using
     per-tank calibration (full / empty distance) stored in flash.
   - Starts the motor at or below START level (default 30 %), stops it at or
     above STOP level (default 95 %).
   - Installer command menu on Serial (115200 baud) - type "help".

   NEW IN v1.1.1
   - Quick resume after a relay-switching reset: if the ESP32 restarts within
     30 s of a motor start (supply dip / spark from the relay), the fill resumes
     in ~5 s instead of waiting the 60 s power-restore delay. After 3 such resets
     in a row the controller stops trying and raises a latched POWER fault, so
     the motor is never switched on and off in a loop. A real power cut still
     waits the full restore delay (motor protection).
   - Brownout hint at boot (reset reason 9 = supply dipped).
   - A single "no echo" reading no longer resets the start/stop confirmation
     and no longer shows the level as unknown: the last good level is kept
     until 3 misses in a row (then level unknown / SENSOR fault while running).

   NEW IN v1.1.0 (production hardening)
   - Safe pairing: the controller no longer pairs with the first node it hears
     (that could be a neighbour's tank). It pairs only while its pairing window
     is open ("pair" command or setup wizard step 1) AND the node was just
     powered on (FLAG_PAIRING), or by typing the ID printed on the node label.
   - Auto refill on/off ("set autorefill 0|1"). Off: no automatic start on low
     level; manual starts and the power-cut resume still work.
   - Manual start is blocked during the power-restore delay.
   - Pending start: if the node is asleep (battery mode, reports every 5 min),
     "on" is accepted as PENDING and the motor starts at the node's next report
     instead of being refused or tripping LINK_LOST.
   - Start requests return the same reasons the app shows (tank_full, resting,
     fault, node_offline, level_unknown, already_running, startup_delay,
     not_configured) - ready for app commands.
   - Tank Node low-battery alert (FLAG_LOW_BATT), "no battery" when 0 mV.
   - Long range within the legal limit: 10 dBm + spreading factor 10 (~5 dB more
     range than SF8). Both boards must use the same SF. See firmware/README.md.
   - Settings from v1.0.x are kept on update (migrated, auto refill = on).

   NEW IN v1.0.6  Fast confirmation (node asked to report again in 3 s).
   NEW IN v1.0.5  Resume after power cut; fast readings during the restore delay.
   NEW IN v1.0.2  Guided installation (SETUP), real-time stop reporting.
   NEW IN v1.0.1  NO_FLOW protection, 2-reading stop, latched faults, event log.

   STATE MACHINE
     SETUP -> STARTUP_DELAY -> IDLE -> RUNNING -> RESTING -> IDLE ...
                                  \        |
                                   \       v
                                    +--> FAULT (link / sensor / max run / no flow)

   PROTOCOL AQ1 (plain text over LoRa, LoRa CRC on)
     Node -> Controller : AQ1,<nodeId>,<seq>,<distance_mm>,<batt_mV>,<flags>
                          flags: 0x01 no echo, 0x02 battery low, 0x04 pairing request
     Controller -> Node : AK1,<nodeId>,<seq>,<motorOn 0/1>,<nextReportSec 0=node default>
  ============================================================================
*/

#include <SPI.h>
#include <LoRa.h>
#include <Preferences.h>
#include <esp_task_wdt.h>
#include <WiFi.h>
#include <WebServer.h>
#include <esp_random.h>

// ============================================================================
//  HARDWARE CONFIGURATION
// ============================================================================
#define PIN_LORA_SS     5
#define PIN_LORA_RST    14
#define PIN_LORA_DIO0   2
#define PIN_RELAY       27

// Set to the value that worked in your bulb test:
//   true  = relay turns ON when IN = LOW
//   false = relay turns ON when IN = HIGH
#define RELAY_ACTIVE_LOW  false

// ============================================================================
//  RADIO CONFIGURATION  (must match the Tank Node exactly)
// ============================================================================
#define LORA_FREQ_HZ    433E6
#define LORA_SYNC_WORD  0xF3
#define LORA_SF         10         // 10 = long range (~5 dB more than SF8). Same on both boards.
#define LORA_BW_HZ      125E3
#define LORA_CR_DENOM   5
// India 433.05-434.79 MHz licence-exempt limit: 10 mW e.r.p. (= 10 dBm).
// 10 = legal for products you sell. The Ra-02 can do up to 20 (bench only:
// above the limit, not allowed in sold units).
#define LORA_TX_DBM     10

// ============================================================================
//  FIXED PRODUCT CONSTANTS
// ============================================================================
#define FW_VERSION              "1.9.14"
#define SENSOR_BLIND_ZONE_CM    20.0f     // AJ-SR04M cannot see closer than this
#define START_CONFIRM_COUNT     2         // consecutive low readings before start
#define STOP_CONFIRM_COUNT      2         // consecutive full readings before stop
#define SENSOR_FAULT_COUNT      3         // consecutive bad readings -> fault
#define SENSOR_RECOVER_COUNT    3         // consecutive good readings -> clear
#define NOFLOW_RETRY_MIN        30        // wait before retrying after NO_FLOW
#define NOFLOW_MAX_RETRIES      3         // then latch until "reset"
#define RADIO_HEALTH_MS         2000UL
#define STATUS_PRINT_MS         30000UL
#define WDT_TIMEOUT_S           8
#define REG_OP_MODE             0x01
#define MODE_RX_CONTINUOUS_LORA 0x85
#define REG_SYNC_WORD           0x39
#define REG_IRQ_FLAGS           0x12
#define REG_HOP_CHANNEL         0x1C
#define HOP_CRC_ON_MASK         0x40
#define IRQ_RX_DONE_MASK        0x40
#define IRQ_TX_DONE_MASK        0x08
#define EVENT_LOG_SIZE          30
#define PAIRING_WINDOW_SEC      180       // "pair" listens this long
#define PENDING_START_MAX_SEC   660       // pending start gives up after 11 min (2 battery reports)
#define QUICK_RESTORE_SEC       5         // resume this fast after a reset caused by the motor switching
#define STABLE_RUN_SEC          30        // a fill running this long without a reset is healthy
#define MAX_SWITCH_RESETS       3         // resets right after motor start before the POWER fault

// Flags from the Tank Node
#define FLAG_NO_ECHO            0x01
#define FLAG_LOW_BATT           0x02
#define FLAG_PAIRING            0x04

// Tank Node reporting interval, sent to the node in every ACK (seconds)
#define REPORT_SETUP_SEC        3         // live readings during setup
#define REPORT_RUN_SEC          10        // motor running
#define REPORT_NEAR_FULL_SEC    3         // motor running and level within NEAR_FULL_BAND of stop
#define NEAR_FULL_BAND_PCT      10

#define RELAY_ON_LEVEL   (RELAY_ACTIVE_LOW ? LOW  : HIGH)
#define RELAY_OFF_LEVEL  (RELAY_ACTIVE_LOW ? HIGH : LOW)

// ============================================================================
//  USER SETTINGS (stored in flash, changeable from the command menu)
// ============================================================================
struct Config {
  uint16_t magic;            // layout marker
  float    fullCm;           // sensor-to-water distance when tank is FULL  (100 %)
  float    emptyCm;          // sensor-to-water distance when tank is EMPTY (0 %)
  uint8_t  startPct;         // motor starts at or below this level
  uint8_t  stopPct;          // motor stops at or above this level
  uint16_t minOffSec;        // rest time between motor starts
  uint16_t maxRunMin;        // maximum continuous run time
  uint16_t linkTimeoutSec;   // no packet for this long while RUNNING -> stop
  uint16_t nodeOfflineSec;   // no packet for this long while idle -> "offline"
  uint16_t restoreDelaySec;  // wait after power-up before any start
  uint8_t  noRiseMin;        // level must rise within this many minutes...
  uint8_t  noRisePct;        // ...by at least this many %, or NO_FLOW
  uint32_t nodeId;           // paired Tank Node (0 = not paired)
  uint8_t  commissioned;     // 1 = setup wizard completed; motor never runs before this
  uint8_t  autoRefill;       // 1 = start automatically at START level (new in v1.1.0)
};

// Layout used by v1.0.2 - v1.0.6, read once to migrate settings on update
struct ConfigV1 {
  uint16_t magic;
  float    fullCm, emptyCm;
  uint8_t  startPct, stopPct;
  uint16_t minOffSec, maxRunMin, linkTimeoutSec, nodeOfflineSec, restoreDelaySec;
  uint8_t  noRiseMin, noRisePct;
  uint32_t nodeId;
  uint8_t  commissioned;
};

const uint16_t CONFIG_MAGIC    = 0xA520;  // v1.8.3 (60 s sensor-offline timeout)
const uint16_t CONFIG_MAGIC_V2 = 0xA51F;  // v1.1.0 - v1.8.2
const uint16_t CONFIG_MAGIC_V1 = 0xA51E;  // v1.0.2 - v1.0.6
const Config DEFAULT_CONFIG = {
  CONFIG_MAGIC,
  25.0f,   // fullCm   (keep >= blind zone + 5 cm)
  150.0f,  // emptyCm  (measure on your tank)
  30,      // startPct
  95,      // stopPct
  180,     // minOffSec   (3 min)
  30,      // maxRunMin   (set to ~1.5x your measured full-fill time)
  60,      // linkTimeoutSec
  60,      // nodeOfflineSec (1 min)
  60,      // restoreDelaySec
  5,       // noRiseMin
  3,       // noRisePct
  0,       // nodeId
  0,       // commissioned
  1        // autoRefill
};

Config cfg;
Preferences prefs;

// ============================================================================
//  RUNTIME STATE
// ============================================================================
enum class State : uint8_t { SETUP, STARTUP_DELAY, IDLE, RUNNING, RESTING, FAULT };
// Values are stored in flash (latched faults): only ever add at the end.
enum class Fault : uint8_t { NONE, LINK_LOST, SENSOR, MAX_RUN, NO_FLOW, POWER };
enum class StopReason : uint8_t { NONE, TANK_FULL, MANUAL, LINK_LOST, SENSOR, MAX_RUN, NO_FLOW };

// Result of a start request. Names match the app's reject reasons.
enum class StartResult : uint8_t {
  STARTED, PENDING, NOT_CONFIGURED, STARTUP_DELAY, ALREADY_RUNNING, FAULT,
  RESTING, NODE_OFFLINE, LEVEL_UNKNOWN, TANK_FULL
};

State state = State::STARTUP_DELAY;
Fault fault = Fault::NONE;
StopReason lastStopReason = StopReason::NONE;

bool          relayOn          = false;
unsigned long bootMs           = 0;
unsigned long stateSinceMs     = 0;
unsigned long motorStartMs     = 0;
unsigned long motorStopMs      = 0;
unsigned long lastPacketMs     = 0;
unsigned long lastValidReadingMs = 0;
bool          everHeardNode    = false;
bool          nodeOfflineSent  = false;    // "Tank Node offline" sent to the app (once per outage)
float         setupDistanceCm  = NAN;      // newest raw distance from the paired node (also invalid ones)
unsigned long setupReadingMs   = 0;        // when it arrived

float   lastDistanceCm  = -1;
float   lastLevelPct    = NAN;
bool    lastReadingValid = false;
int     lowCount        = 0;
int     fullCount       = 0;
int     badCount        = 0;
int     goodCount       = 0;

// NO_FLOW tracking
float         riseRefLevel   = NAN;
unsigned long riseRefMs      = 0;
uint8_t       noFlowRetries  = 0;
unsigned long noFlowRetryAt  = 0;

// Pairing / pending start / node battery
unsigned long pairUntil      = 0;        // 0 = pairing window closed
bool          pendingStart   = false;    // start when the sleeping node reports next
unsigned long pendingUntil   = 0;
const char*   pendingWhy     = "manual";
bool          nodeBattLow    = false;

uint32_t lastSeq        = 0;
uint32_t rxCount        = 0;
uint32_t lostCount      = 0;
uint32_t dupCount       = 0;
int      lastRssi       = 0;
float    lastSnr        = 0;
uint16_t lastBattMv     = 0;
uint32_t radioRestarts  = 0;
uint32_t motorStarts    = 0;
unsigned long lastHealthMs = 0, lastStatusMs = 0, lastRadioInitMs = 0;

String cliLine;

unsigned long watchUntil = 0;            // "watch" command: fast node reports for testing
bool resumePending = false;              // motor was filling when power was lost
bool quickResume = false;                // reset was caused by the motor switching: resume fast
bool fillStable = false;                 // current fill has run STABLE_RUN_SEC without a reset

// Setup wizard state (functions further below)
enum WizStep : uint8_t { WZ_OFF, WZ_PAIR, WZ_EMPTY, WZ_FULL, WZ_START, WZ_STOP, WZ_FILLTIME, WZ_REST, WZ_CONFIRM };
WizStep wiz = WZ_OFF;
Config  wizCfg;

// ============================================================================
//  LOGGING + EVENT LOG
// ============================================================================
#define LOG(fmt, ...) Serial.printf("[%8lu] " fmt "\n", millis() / 1000UL, ##__VA_ARGS__)

struct EventEntry { unsigned long ms; char text[56]; };
EventEntry eventLog[EVENT_LOG_SIZE];
int eventHead = 0, eventCount = 0;

void addEvent(const char* fmt, ...) {
  va_list args;
  va_start(args, fmt);
  vsnprintf(eventLog[eventHead].text, sizeof(eventLog[eventHead].text), fmt, args);
  va_end(args);
  eventLog[eventHead].ms = millis();
  eventHead = (eventHead + 1) % EVENT_LOG_SIZE;
  if (eventCount < EVENT_LOG_SIZE) eventCount++;
}

void printEventLog() {
  Serial.println(F("------------- Event log (newest first) -------------"));
  if (eventCount == 0) Serial.println(F(" (empty)"));
  for (int i = 0; i < eventCount; i++) {
    int idx = (eventHead - 1 - i + EVENT_LOG_SIZE) % EVENT_LOG_SIZE;
    unsigned long ago = (millis() - eventLog[idx].ms) / 1000UL;
    Serial.printf(" %4lu min %2lu s ago  %s\n", ago / 60, ago % 60, eventLog[idx].text);
  }
  Serial.println(F("----------------------------------------------------"));
}

#include "cloud_sync.h"     // Firebase sync for the app (network work runs on core 0)
#include "schedules.h"      // fill schedules from the app, run here even without internet
#include "insights.h"       // hourly level log, night leak check, pump health

const char* stateName(State s) {
  switch (s) {
    case State::SETUP:         return "SETUP (not configured)";
    case State::STARTUP_DELAY: return "STARTUP_DELAY";
    case State::IDLE:          return "IDLE";
    case State::RUNNING:       return "RUNNING";
    case State::RESTING:       return "RESTING";
    case State::FAULT:         return "FAULT";
  }
  return "?";
}
const char* faultName(Fault f) {
  switch (f) {
    case Fault::NONE:      return "none";
    case Fault::LINK_LOST: return "LINK_LOST";
    case Fault::SENSOR:    return "SENSOR";
    case Fault::MAX_RUN:   return "MAX_RUN (latched - type 'reset')";
    case Fault::NO_FLOW:   return "NO_FLOW (level not rising)";
    case Fault::POWER:     return "POWER (controller restarts when the motor switches - check supply, then 'reset')";
  }
  return "?";
}
const char* stopName(StopReason r) {
  switch (r) {
    case StopReason::NONE:      return "-";
    case StopReason::TANK_FULL: return "tank full";
    case StopReason::MANUAL:    return "manual";
    case StopReason::LINK_LOST: return "link lost";
    case StopReason::SENSOR:    return "sensor fault";
    case StopReason::MAX_RUN:   return "max run time";
    case StopReason::NO_FLOW:   return "no flow";
  }
  return "?";
}
// Same words as the app's RejectReason (plus "started" / "pending")
const char* startResultName(StartResult r) {
  switch (r) {
    case StartResult::STARTED:         return "started";
    case StartResult::PENDING:         return "pending";
    case StartResult::NOT_CONFIGURED:  return "not_configured";
    case StartResult::STARTUP_DELAY:   return "startup_delay";
    case StartResult::ALREADY_RUNNING: return "already_running";
    case StartResult::FAULT:           return "fault";
    case StartResult::RESTING:         return "resting";
    case StartResult::NODE_OFFLINE:    return "node_offline";
    case StartResult::LEVEL_UNKNOWN:   return "level_unknown";
    case StartResult::TANK_FULL:       return "tank_full";
  }
  return "?";
}

// ============================================================================
//  CONFIG + LATCHED FAULT STORAGE
// ============================================================================
bool validateConfig(const Config& c, String& err) {
  if (c.fullCm < SENSOR_BLIND_ZONE_CM + 5) { err = "full must be >= blind zone + 5 cm (25 cm)"; return false; }
  if (c.emptyCm < c.fullCm + 20)           { err = "empty must be at least 20 cm more than full"; return false; }
  if (c.emptyCm > 800)                     { err = "empty must be <= 800 cm (sensor range)"; return false; }
  if (c.startPct < 5 || c.startPct > 80)   { err = "start must be 5..80 %"; return false; }
  if (c.stopPct < 50 || c.stopPct > 100)   { err = "stop must be 50..100 %"; return false; }
  if (c.stopPct < c.startPct + 15)         { err = "stop must be at least 15 % above start"; return false; }
  if (c.minOffSec < 30)                    { err = "minoff must be >= 30 s"; return false; }
  if (c.maxRunMin < 1 || c.maxRunMin > 240){ err = "maxrun must be 1..240 min"; return false; }
  if (c.linkTimeoutSec < 20)               { err = "linktimeout must be >= 20 s"; return false; }
  if (c.nodeOfflineSec < 60)               { err = "offline must be >= 60 s"; return false; }
  if (c.restoreDelaySec < 30)              { err = "restore must be >= 30 s"; return false; }
  if (c.noRiseMin < 2 || c.noRiseMin > 30) { err = "norisemin must be 2..30 min"; return false; }
  if (c.noRisePct < 1 || c.noRisePct > 20) { err = "norisepct must be 1..20 %"; return false; }
  if (c.noRiseMin >= c.maxRunMin)          { err = "norisemin must be less than maxrun"; return false; }
  if (c.autoRefill > 1)                    { err = "autorefill must be 0 or 1"; return false; }
  return true;
}

void saveConfig() {
  prefs.putBytes("cfg", &cfg, sizeof(cfg));
  LOG("[CONFIG] Saved to flash");
}

void loadConfig() {
  String err;
  size_t len = prefs.getBytesLength("cfg");

  if (len == sizeof(Config)) {
    Config tmp;
    prefs.getBytes("cfg", &tmp, sizeof(tmp));
    if (tmp.magic == CONFIG_MAGIC && validateConfig(tmp, err)) {
      cfg = tmp;
      LOG("[CONFIG] Loaded from flash");
      return;
    }
    if (tmp.magic == CONFIG_MAGIC_V2 && validateConfig(tmp, err)) {
      tmp.magic = CONFIG_MAGIC;
      tmp.nodeOfflineSec = 60;
      cfg = tmp;
      saveConfig();
      LOG("[CONFIG] Migrated sensor-offline timeout to 60 s");
      return;
    }
  } else if (len == sizeof(ConfigV1)) {         // settings from v1.0.x: keep them
    ConfigV1 old;
    prefs.getBytes("cfg", &old, sizeof(old));
    if (old.magic == CONFIG_MAGIC_V1) {
      Config tmp = DEFAULT_CONFIG;
      tmp.fullCm = old.fullCm;           tmp.emptyCm = old.emptyCm;
      tmp.startPct = old.startPct;       tmp.stopPct = old.stopPct;
      tmp.minOffSec = old.minOffSec;     tmp.maxRunMin = old.maxRunMin;
      tmp.linkTimeoutSec = old.linkTimeoutSec;
      tmp.nodeOfflineSec = 60;
      tmp.restoreDelaySec = old.restoreDelaySec;
      tmp.noRiseMin = old.noRiseMin;     tmp.noRisePct = old.noRisePct;
      tmp.nodeId = old.nodeId;           tmp.commissioned = old.commissioned;
      tmp.autoRefill = 1;
      if (validateConfig(tmp, err)) {
        cfg = tmp;
        saveConfig();
        LOG("[CONFIG] Settings from v1.0.x migrated (auto refill ON)");
        return;
      }
    }
  }
  cfg = DEFAULT_CONFIG;
  saveConfig();
  LOG("[CONFIG] No valid settings found - defaults written. Type 'setup' to install.");
}

void saveLatchedFault() {
  prefs.putUChar("lfault", (uint8_t)fault);
  prefs.putUChar("lretry", noFlowRetries);
}
void clearLatchedFault() {
  prefs.remove("lfault");
  prefs.remove("lretry");
  prefs.remove("swreset");              // relay-switching reset counter
}

// ============================================================================
//  RELAY
// ============================================================================
void relayWrite(bool on) {
  relayOn = on;
  digitalWrite(PIN_RELAY, on ? RELAY_ON_LEVEL : RELAY_OFF_LEVEL);
}

// ============================================================================
//  LEVEL CALCULATION
// ============================================================================
// Returns level in % (0..100) or NAN if reading is invalid.
float distanceToLevel(float d) {
  if (d <= 0) return NAN;                                 // no echo
  if (d > cfg.emptyCm + 30) return NAN;                   // beyond tank bottom = garbage
  if (d < SENSOR_BLIND_ZONE_CM) return 100.0f;            // water in blind zone = overfull
  float pct = (cfg.emptyCm - d) / (cfg.emptyCm - cfg.fullCm) * 100.0f;
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  return pct;
}

bool nodeOnline() {
  return everHeardNode && (millis() - lastPacketMs) < (unsigned long)cfg.nodeOfflineSec * 1000UL;
}
bool readingFresh() {
  return everHeardNode && lastReadingValid && lastValidReadingMs != 0 &&
         (millis() - lastValidReadingMs) < (unsigned long)cfg.linkTimeoutSec * 1000UL;
}
bool pairingOpen() {
  return pairUntil != 0 && (long)(pairUntil - millis()) > 0;
}

// ============================================================================
//  STATE MACHINE
// ============================================================================
void resetSensorRuntime() {
  rxCount = 0;
  lostCount = 0;
  dupCount = 0;
  lastSeq = 0;
  everHeardNode = false;
  nodeOfflineSent = false;
  nodeBattLow = false;
  lastBattMv = 0;
  lastRssi = 0;
  lastSnr = 0;
  lastPacketMs = 0;
  lastValidReadingMs = 0;
  lastReadingValid = false;
  lastLevelPct = NAN;
  lastDistanceCm = NAN;
  setupDistanceCm = NAN;
  setupReadingMs = 0;
  lowCount = fullCount = badCount = goodCount = 0;
  cancelPendingStart("unpaired");
  cloudPushSnapshot();
}

void cancelPendingStart(const char* why) {
  if (!pendingStart) return;
  pendingStart = false;
  LOG("[START] Pending start cancelled: %s", why);
  addEvent("Start cancelled: %s", why);
}

void enterState(State s) {
  if (s == state) return;
  if (s != State::RUNNING) cancelPendingStart(stateName(s));
  LOG("[STATE] %s -> %s", stateName(state), stateName(s));
  state = s;
  stateSinceMs = millis();
  cloudPushSnapshot();
}

void startMotor(const char* why) {
  pendingStart = false;
  prefs.putUChar("filling", 1);         // persist before energizing relay (brownout-loop guard)
  prefs.putUChar("fstart", 1);          // cleared once the fill has run STABLE_RUN_SEC
  relayWrite(true);
  motorStartMs = millis();
  motorStarts++;
  lowCount = fullCount = badCount = 0;
  fillStable = false;
  resumePending = false;
  riseRefLevel = lastLevelPct;          // NO_FLOW reference point
  riseRefMs = motorStartMs;
  insightsMotorOn();
  LOG(">>> MOTOR ON  (%s) level %.0f%%", why, lastLevelPct);
  addEvent("Motor ON (%s) at %.0f%%", why, lastLevelPct);
  lastStartReason = appStartReason(why);
  cloudEventMotorOn(lastLevelPct, lastStartReason);
  enterState(State::RUNNING);
  cloudPushSnapshot();
}

void stopMotor(StopReason reason) {
  prefs.putUChar("filling", 0);         // a deliberate stop: nothing to resume
  prefs.putUChar("fstart", 0);
  if (reason == StopReason::MANUAL || reason == StopReason::TANK_FULL) prefs.remove("swreset");
  resumePending = false;
  quickResume = false;
  if (relayOn) {
    relayWrite(false);
    motorStopMs = millis();
    unsigned long ran = (motorStopMs - motorStartMs) / 1000UL;
    LOG(">>> MOTOR OFF (%s) ran %lu s, level %.0f%%", stopName(reason), ran, lastLevelPct);
    addEvent("Motor OFF (%s) ran %lum%lus at %.0f%%", stopName(reason), ran / 60, ran % 60, lastLevelPct);
    cloudEventMotorOff(lastLevelPct, reason, ran);
    insightsMotorOff(reason, ran);
  }
  lastStopReason = reason;
  cloudPushSnapshot();
}

void raiseFault(Fault f) {
  StopReason r = (f == Fault::LINK_LOST) ? StopReason::LINK_LOST :
                 (f == Fault::SENSOR)    ? StopReason::SENSOR    :
                 (f == Fault::MAX_RUN)   ? StopReason::MAX_RUN   : StopReason::NO_FLOW;
  stopMotor(r);
  fault = f;
  cloudEventFault(true, f);

  if (f == Fault::NO_FLOW) {
    noFlowRetries++;
    noFlowRetryAt = millis() + (unsigned long)NOFLOW_RETRY_MIN * 60000UL;
    if (noFlowRetries > NOFLOW_MAX_RETRIES)
      LOG("[FAULT] NO_FLOW %d times - LATCHED. Check water source / valve, then type 'reset'.", noFlowRetries - 1);
    else
      LOG("[FAULT] NO_FLOW - retry %d/%d in %d min", noFlowRetries, NOFLOW_MAX_RETRIES, NOFLOW_RETRY_MIN);
  } else {
    LOG("[FAULT] %s", faultName(f));
  }
  addEvent("FAULT %s", faultName(f));

  if (f == Fault::MAX_RUN || f == Fault::NO_FLOW) saveLatchedFault();   // survives power cuts
  enterState(State::FAULT);
}

void clearFault(const char* why) {
  LOG("[FAULT] Cleared (%s)", why);
  addEvent("Fault cleared (%s)", why);
  cloudEventFault(false, fault);
  fault = Fault::NONE;
  goodCount = badCount = lowCount = fullCount = 0;
  clearLatchedFault();
  enterState(State::RESTING);          // always respect the rest time after a fault
}

bool restDone() {
  return motorStopMs == 0 || (millis() - motorStopMs) >= (unsigned long)cfg.minOffSec * 1000UL;
}

// One place that decides whether the motor may start on request (serial "on"
// today, app commands and schedules later). The protections always apply.
StartResult requestStart(const char* why) {
  if (state == State::SETUP)                       return StartResult::NOT_CONFIGURED;
  if (state == State::STARTUP_DELAY)               return StartResult::STARTUP_DELAY;
  if (state == State::RUNNING)                     return StartResult::ALREADY_RUNNING;
  if (state == State::FAULT)                       return StartResult::FAULT;
  if (state == State::RESTING || !restDone())      return StartResult::RESTING;
  bool canPendingStart = cfg.nodeId != 0 && (millis() - lastPacketMs) <= (unsigned long)PENDING_START_MAX_SEC * 1000UL;
  if (!nodeOnline() && (!canPendingStart || readingFresh())) return StartResult::NODE_OFFLINE;
  if (lastReadingValid && lastLevelPct >= cfg.stopPct) return StartResult::TANK_FULL;
  if (nodeOnline() && !lastReadingValid)               return StartResult::LEVEL_UNKNOWN;
  if (!readingFresh()) {
    // Node is asleep (battery mode): start on its next report, which re-checks the level.
    pendingStart = true;
    pendingWhy = why;
    pendingUntil = millis() + (unsigned long)PENDING_START_MAX_SEC * 1000UL;
    LOG("[START] Pending: motor starts at the next Tank Node report (within %d min)",
        PENDING_START_MAX_SEC / 60);
    addEvent("Start pending (%s)", why);
    return StartResult::PENDING;
  }
  if (!lastReadingValid)                           return StartResult::LEVEL_UNKNOWN;
  startMotor(why);
  return StartResult::STARTED;
}

// Called for every accepted packet from the paired Tank Node

void onReading(float distanceCm) {
  setupDistanceCm = distanceCm;
  setupReadingMs = millis();
  float pct = distanceToLevel(distanceCm);
  if (isnan(pct)) {
    // No echo / impossible distance. A single miss is common with ultrasonic
    // sensors: keep the last good level and do not reset the start/stop
    // confirmations. Only SENSOR_FAULT_COUNT misses in a row mean "unknown".
    goodCount = 0;
    badCount++;
    if (badCount >= SENSOR_FAULT_COUNT) {
      lastDistanceCm = distanceCm;
      lastLevelPct = NAN;
      lastReadingValid = false;
      lowCount = fullCount = 0;
      if (state == State::RUNNING) raiseFault(Fault::SENSOR);
    }
    return;
  }

  lastDistanceCm = distanceCm;
  lastLevelPct = pct;
  lastValidReadingMs = millis();
  lastReadingValid = true;
  badCount = 0;
  goodCount++;

  switch (state) {
    case State::STARTUP_DELAY:
      // keep confirming during the delay so the decision is ready when it ends
      if (lastReadingValid && lastLevelPct <= cfg.startPct) lowCount++;
      else lowCount = 0;
      break;

    case State::SETUP:
    case State::RESTING:
      lowCount = 0;
      break;

    case State::IDLE:
      if (pendingStart) {                             // node woke up: decide the pending start now
        if (!lastReadingValid)                   cancelPendingStart("tank level unknown");
        else if (lastLevelPct >= cfg.stopPct)    cancelPendingStart("tank already full");
        else { startMotor(pendingWhy); break; }
      }
      if (cfg.autoRefill && lastReadingValid && lastLevelPct <= cfg.startPct) {
        lowCount++;
        LOG("[LEVEL] %.0f%% <= start %u%% (confirm %d/%d)", lastLevelPct, cfg.startPct,
            lowCount, START_CONFIRM_COUNT);
        if (lowCount >= START_CONFIRM_COUNT) startMotor("level low");
      } else {
        lowCount = 0;
      }
      break;

    case State::RUNNING:
      if (lastReadingValid && distanceCm < SENSOR_BLIND_ZONE_CM) {
        // Water at the sensor: overflow danger, stop immediately
        stopMotor(StopReason::TANK_FULL);
        noFlowRetries = 0; clearLatchedFault();
        enterState(State::RESTING);
      } else if (lastReadingValid && lastLevelPct >= cfg.stopPct) {
        fullCount++;
        if (fullCount >= STOP_CONFIRM_COUNT) {
          stopMotor(StopReason::TANK_FULL);
          noFlowRetries = 0; clearLatchedFault();               // a successful fill resets NO_FLOW retries
          enterState(State::RESTING);
        }
      } else {
        fullCount = 0;
        // NO_FLOW tracking: move the reference forward each time the level rises enough
        if (isnan(riseRefLevel)) { riseRefLevel = lastLevelPct; riseRefMs = millis(); }
        else if (lastLevelPct >= riseRefLevel + cfg.noRisePct) {
          riseRefLevel = lastLevelPct;
          riseRefMs = millis();
        }
      }
      break;

    case State::FAULT:
      if (fault == Fault::LINK_LOST) {
        clearFault("link restored");
      } else if (fault == Fault::SENSOR && goodCount >= SENSOR_RECOVER_COUNT) {
        clearFault("sensor readings valid again");
      }
      break;
  }
}

// Called every loop for time-based transitions
void tickStateMachine() {
  unsigned long now = millis();

  switch (state) {
    case State::STARTUP_DELAY: {
      // After a relay-switching reset, go on as soon as the Tank Node has reported
      // (about 5 s) instead of waiting the full power-restore delay.
      bool quickReady = quickResume && now - bootMs >= (unsigned long)QUICK_RESTORE_SEC * 1000UL &&
                        readingFresh() && lastReadingValid;
      if (quickReady || now - bootMs >= (unsigned long)cfg.restoreDelaySec * 1000UL) {
        bool fresh = readingFresh();
        quickResume = false;
        enterState(State::IDLE);
        if (resumePending && fresh && lastReadingValid && lastLevelPct < cfg.stopPct) {
          LOG("[BOOT] Power was cut during a fill - resuming");
          startMotor("resume after power cut");
        } else if (cfg.autoRefill && fresh && lowCount >= START_CONFIRM_COUNT) {
          startMotor("level low");
        } else if (resumePending) {
          LOG("[BOOT] Fill was interrupted, but %s - not resuming",
              !fresh ? "no recent tank reading" : "tank is already full");
          resumePending = false;
          prefs.putUChar("filling", 0);
          prefs.remove("swreset");
        }
      }
      break;
    }

    case State::IDLE:
      if (pendingStart && (long)(now - pendingUntil) >= 0)
        cancelPendingStart("no reading from Tank Node");
      break;

    case State::RESTING:
      if (restDone()) enterState(State::IDLE);
      break;

    case State::RUNNING:
      if (!fillStable && now - motorStartMs >= (unsigned long)STABLE_RUN_SEC * 1000UL) {
        fillStable = true;                // ran 30 s without a reset: the supply is OK
        prefs.putUChar("fstart", 0);
        prefs.remove("swreset");
      }
      if (now - lastPacketMs >= (unsigned long)cfg.linkTimeoutSec * 1000UL) {
        raiseFault(Fault::LINK_LOST);
      } else if (now - motorStartMs >= (unsigned long)cfg.maxRunMin * 60000UL) {
        raiseFault(Fault::MAX_RUN);
      } else if (now - riseRefMs >= (unsigned long)cfg.noRiseMin * 60000UL) {
        raiseFault(Fault::NO_FLOW);
      }
      break;

    case State::FAULT:
      // NO_FLOW auto-retry (unless retries are used up)
      if (fault == Fault::NO_FLOW && noFlowRetries <= NOFLOW_MAX_RETRIES &&
          (long)(now - noFlowRetryAt) >= 0) {
        clearLatchedFault();
        cloudEventFault(false, Fault::NO_FLOW);
        fault = Fault::NONE;
        LOG("[FAULT] NO_FLOW auto-retry %d/%d", noFlowRetries, NOFLOW_MAX_RETRIES);
        addEvent("NO_FLOW auto-retry %d/%d", noFlowRetries, NOFLOW_MAX_RETRIES);
        saveLatchedFault();               // keep retry count across reboots
        prefs.remove("lfault");
        enterState(State::IDLE);          // starts again only if level is still low
      }
      break;

    case State::SETUP:
      break;
  }

  // Pairing window closes on its own
  if (pairUntil && !pairingOpen()) {
    pairUntil = 0;
    LOG("[PAIR] No Tank Node heard - pairing window closed. Type 'pair' to try again.");
  }

  // Belt and braces: relay may only be ON in RUNNING
  if (relayOn && state != State::RUNNING) {
    LOG("[SAFETY] Relay ON outside RUNNING - forcing OFF");
    relayWrite(false);
  }
}

// ============================================================================
//  RADIO
// ============================================================================
uint8_t readLoraReg(uint8_t addr) {
  SPI.beginTransaction(SPISettings(8E6, MSBFIRST, SPI_MODE0));
  digitalWrite(PIN_LORA_SS, LOW);
  SPI.transfer(addr & 0x7F);
  uint8_t v = SPI.transfer(0x00);
  digitalWrite(PIN_LORA_SS, HIGH);
  SPI.endTransaction();
  return v;
}

void writeLoraReg(uint8_t addr, uint8_t val) {
  SPI.beginTransaction(SPISettings(8E6, MSBFIRST, SPI_MODE0));
  digitalWrite(PIN_LORA_SS, LOW);
  SPI.transfer(addr | 0x80);
  SPI.transfer(val);
  digitalWrite(PIN_LORA_SS, HIGH);
  SPI.endTransaction();
}

static bool radioReady = false;

bool radioInit() {
  LoRa.setPins(PIN_LORA_SS, PIN_LORA_RST, PIN_LORA_DIO0);
  if (!LoRa.begin(LORA_FREQ_HZ)) {
    lastRadioInitMs = millis();
    radioReady = false;
    return false;
  }
  LoRa.setSyncWord(LORA_SYNC_WORD);
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW_HZ);
  LoRa.setCodingRate4(LORA_CR_DENOM);
  LoRa.setTxPower(LORA_TX_DBM);
  LoRa.enableCrc();
  LoRa.receive();
  lastRadioInitMs = millis();
  radioReady = true;
  return true;
}

void radioRestart(const char* why) {
  radioRestarts++;
  LOG("[RADIO] Restart #%lu: %s", (unsigned long)radioRestarts, why);
  for (int attempt = 0; attempt < 5; attempt++) {
    if (radioInit()) return;
    if (relayOn) raiseFault(Fault::LINK_LOST);   // never run blind
    LOG("[RADIO] Init failed - retrying");
    esp_task_wdt_reset();
    delay(250);
  }
  LOG("[RADIO] Hardware unavailable - continuing without LoRa");
}

// Tells the Tank Node when to report next (0 = node uses its own default)
uint16_t nextReportSec();
void wizPrompt();

void sendAck(uint32_t nodeId, uint32_t seq) {
  if (readLoraReg(REG_SYNC_WORD) != LORA_SYNC_WORD) {
    radioRestart("radio registers lost before ACK");
  }
  char ack[48];
  snprintf(ack, sizeof(ack), "AK1,%lu,%lu,%d,%u", (unsigned long)nodeId, (unsigned long)seq,
           relayOn ? 1 : 0, nextReportSec());
  if (!LoRa.beginPacket()) {
    radioRestart("radio stuck before ACK");
    if (!LoRa.beginPacket()) return;
  }
  LoRa.print(ack);
  LoRa.endPacket(true);   // async TX so a supply dip never hangs core 1 until WDT reboot
  unsigned long start = millis();
  while ((readLoraReg(REG_IRQ_FLAGS) & IRQ_TX_DONE_MASK) == 0) {
    if (millis() - start >= 2500UL) {
      radioRestart("ACK TX timeout (supply dip / noise)");
      return;
    }
    esp_task_wdt_reset();
    delay(5);
  }
  writeLoraReg(REG_IRQ_FLAGS, IRQ_TX_DONE_MASK);
  LoRa.receive();
}

void pairWith(uint32_t nodeId, const char* how) {
  cfg.nodeId = nodeId;
  wizCfg.nodeId = nodeId;
  saveConfig();
  cloudSettingsChanged();
  pairUntil = 0;
  rxCount = 0;
  everHeardNode = false;
  nodeBattLow = false;
  LOG("[PAIR] Paired with Tank Node %lu (%s) - check it matches the node label", (unsigned long)nodeId, how);
  addEvent("Paired with Tank Node %lu", (unsigned long)nodeId);
}

void handlePacket(int size) {
  char buf[64];
  int n = 0;
  while (LoRa.available() && n < (int)sizeof(buf) - 1) buf[n++] = (char)LoRa.read();
  while (LoRa.available()) LoRa.read();
  buf[n] = '\0';
  int rssi = LoRa.packetRssi();
  float snr = LoRa.packetSnr();

  unsigned long nodeId, seq;
  int distMm, battMv;
  unsigned int flags;
  if (sscanf(buf, "AQ1,%lu,%lu,%d,%d,%u", &nodeId, &seq, &distMm, &battMv, &flags) != 5) {
    LOG("[RX] Ignored unknown packet (%d bytes)", size);
    return;
  }

  if (nodeId != cfg.nodeId) {
    // Pair only on purpose: window open AND the node was just powered on
    if (pairingOpen() && (flags & FLAG_PAIRING)) {
      pairWith(nodeId, "pairing window");
      if (wiz == WZ_PAIR) { wiz = WZ_EMPTY; wizPrompt(); }
    } else {
      if (pairingOpen()) LOG("[PAIR] Heard node %lu, but it was not just powered on - switch it OFF and ON", nodeId);
      else if (wiz == WZ_OFF && cfg.nodeId == 0) LOG("[RX] Not paired - ignored node %lu (type 'pair')", nodeId);
      return;
    }
  }

  unsigned long now = millis();
  bool wasOffline = everHeardNode && (now - lastPacketMs >= (unsigned long)cfg.nodeOfflineSec * 1000UL);
  unsigned long pktGapMs = everHeardNode ? (now - lastPacketMs) : 0UL;
  lastPacketMs = now;
  everHeardNode = true;
  lastRssi = rssi;
  lastSnr = snr;
  lastBattMv = battMv > 0 ? (uint16_t)battMv : 0;     // 0 = no battery circuit fitted
  if (wasOffline) addEvent("Tank Node back online");
  // A level older than the link timeout is stale. Forget it now, so a first "no echo" packet after
  // an outage can never let the motor start on an old level: only a fresh good reading counts.
  if (everHeardNode && pktGapMs >= (unsigned long)cfg.linkTimeoutSec * 1000UL && lastReadingValid) {
    lastReadingValid = false;
    lastLevelPct = NAN;
    lowCount = fullCount = 0;
  }
  if (nodeOfflineSent) { nodeOfflineSent = false; cloudEventSimple("node_online"); cloudPushSnapshot(); }

  bool lowNow = (flags & FLAG_LOW_BATT) != 0;
  if (lowNow && !nodeBattLow) {
    LOG("[BATT] Tank Node battery low (%d mV)", battMv);
    addEvent("Tank Node battery low (%d mV)", battMv);
    cloudEventSimple("node_battery_low", battMv > 0 ? (uint16_t)battMv : 0);
  } else if (!lowNow && nodeBattLow) {
    addEvent("Tank Node battery OK again");
  }
  nodeBattLow = lowNow;

  bool rebootedNode = seq == 1 && lastSeq == 1 && pktGapMs > 15000UL;
  if (rxCount > 0 && seq == lastSeq && !rebootedNode) {  // duplicate (node missed our ACK)
    dupCount++;
    sendAck(nodeId, seq);
    return;
  }
  if (rxCount > 0 && seq > lastSeq + 1) lostCount += seq - lastSeq - 1;
  lastSeq = seq;
  rxCount++;

  float distCm = distMm / 10.0f;
  onReading(distCm);

  if (wiz == WZ_OFF)
    LOG("[RX #%lu] dist %.1f cm | level %s%.0f%% | motor %s | RSSI %d SNR %.1f | batt %d mV",
        seq, distCm, lastReadingValid ? "" : "INVALID ", lastReadingValid ? lastLevelPct : 0.0f,
        relayOn ? "ON" : "OFF", rssi, snr, battMv);

  sendAck(nodeId, seq);
}

void radioService() {
  if (radioReady && (readLoraReg(REG_IRQ_FLAGS) & IRQ_RX_DONE_MASK)) {
    bool crcOn = (readLoraReg(REG_HOP_CHANNEL) & HOP_CRC_ON_MASK) != 0;
    int size = LoRa.parsePacket();
    if (size && crcOn) handlePacket(size);
    else if (size) {
      while (LoRa.available()) LoRa.read();
      LOG("[RX] Dropped packet without hardware CRC");
    }
    LoRa.receive();
  } else if (radioReady && readLoraReg(REG_OP_MODE) != MODE_RX_CONTINUOUS_LORA) {
    LoRa.receive();
  }

  unsigned long now = millis();
  if (radioReady && now - lastHealthMs >= RADIO_HEALTH_MS) {
    lastHealthMs = now;
    uint8_t sw = readLoraReg(REG_SYNC_WORD);
    if (sw != LORA_SYNC_WORD) radioRestart("radio registers lost (supply dip / noise)");
  } else if (!radioReady && now - lastRadioInitMs >= 10000UL) {
    radioInit();
  }
  if (cfg.nodeId != 0 && everHeardNode) {
    unsigned long silentTimeoutMs = nodeOfflineSent ? 300000UL : (unsigned long)cfg.nodeOfflineSec * 1000UL;
    if (now - lastPacketMs >= (unsigned long)cfg.nodeOfflineSec * 1000UL &&
        now - lastRadioInitMs >= silentTimeoutMs) {
      if (!nodeOfflineSent) {
        nodeOfflineSent = true;
        addEvent("Tank Node offline");
        cloudEventSimple("node_offline");
        cloudPushSnapshot();
      }
      if (radioReady && !relayOn) radioRestart("Tank Node silent");
    }
  }
}

// ============================================================================
//  STATUS / HELP / INSTALL
// ============================================================================
void printStatus() {
  unsigned long now = millis();
  bool online = nodeOnline();
  Serial.println(F("---------------- AquaSense status ----------------"));
  Serial.printf(" Firmware   : %s\n", FW_VERSION);
  Serial.printf(" State      : %s  (for %lu s)\n", stateName(state), (now - stateSinceMs) / 1000UL);
  Serial.printf(" Motor      : %s", relayOn ? "ON" : "OFF");
  if (relayOn) Serial.printf("  (running %lu s)", (now - motorStartMs) / 1000UL);
  if (pendingStart) Serial.printf("  (start PENDING - waiting for the Tank Node)");
  Serial.printf("   starts since boot: %lu\n", (unsigned long)motorStarts);
  Serial.printf(" Auto refill: %s\n", cfg.autoRefill ? "ON" : "OFF (manual starts only)");
  Serial.printf(" Fault      : %s   last stop: %s\n", faultName(fault), stopName(lastStopReason));
  if (fault == Fault::NO_FLOW && noFlowRetries <= NOFLOW_MAX_RETRIES)
    Serial.printf(" Retry in   : %ld s\n", (long)(noFlowRetryAt - now) / 1000L);
  if (lastReadingValid) Serial.printf(" Tank level : %.0f%%  (distance %.1f cm)\n", lastLevelPct, lastDistanceCm);
  else                  Serial.printf(" Tank level : unknown (last distance %.1f cm)\n", lastDistanceCm);
  Serial.printf(" Start/Stop : %u%% / %u%%\n", cfg.startPct, cfg.stopPct);
  if (state == State::RESTING && !restDone())
    Serial.printf(" Rest left  : %lu s\n", (cfg.minOffSec * 1000UL - (now - motorStopMs)) / 1000UL);
  if (state == State::STARTUP_DELAY)
    Serial.printf(" Startup    : %lu s left\n", (cfg.restoreDelaySec * 1000UL - (now - bootMs)) / 1000UL);
  if (cfg.nodeId == 0) {
    Serial.println(F(" Tank Node  : NOT PAIRED - type 'pair'"));
  } else {
    Serial.printf(" Tank Node  : id %lu  %s  last seen %lu s ago  RSSI %d  SNR %.1f  ",
                  (unsigned long)cfg.nodeId, online ? "ONLINE" : "OFFLINE",
                  everHeardNode ? (now - lastPacketMs) / 1000UL : 0UL, lastRssi, lastSnr);
    if (lastBattMv == 0) Serial.println(F("battery: none"));
    else Serial.printf("batt %u mV%s\n", lastBattMv, nodeBattLow ? " LOW" : "");
  }
  if (pairingOpen()) Serial.printf(" Pairing    : listening, %ld s left\n", (long)(pairUntil - now) / 1000L);
  printCloudStatus();
  Serial.printf(" Packets    : rx %lu  lost %lu  dup %lu  radio restarts %lu\n",
                (unsigned long)rxCount, (unsigned long)lostCount, (unsigned long)dupCount,
                (unsigned long)radioRestarts);
  Serial.println(F("--------------------------------------------------"));
}

void printConfig() {
  Serial.println(F("---------------- AquaSense settings --------------"));
  Serial.printf(" full        %.1f cm   (sensor to water at 100%%)\n", cfg.fullCm);
  Serial.printf(" empty       %.1f cm   (sensor to water at 0%%)\n", cfg.emptyCm);
  Serial.printf(" start       %u %%\n", cfg.startPct);
  Serial.printf(" stop        %u %%\n", cfg.stopPct);
  Serial.printf(" autorefill  %u      (1 = start automatically at the start level)\n", cfg.autoRefill);
  Serial.printf(" minoff      %u s\n", cfg.minOffSec);
  Serial.printf(" maxrun      %u min\n", cfg.maxRunMin);
  Serial.printf(" norisemin   %u min  norisepct %u %%  (no-flow protection)\n", cfg.noRiseMin, cfg.noRisePct);
  Serial.printf(" linktimeout %u s\n", cfg.linkTimeoutSec);
  Serial.printf(" offline     %u s\n", cfg.nodeOfflineSec);
  Serial.printf(" restore     %u s\n", cfg.restoreDelaySec);
  Serial.printf(" node        %lu %s\n", (unsigned long)cfg.nodeId, cfg.nodeId ? "" : "(not paired - type 'pair')");
  Serial.println(F("--------------------------------------------------"));
}

void printHelp() {
  Serial.println(F(
    "\nAquaSense commands:\n"
    "  setup                  guided installation (required before first use)\n"
    "  install                installation checklist + live reading\n"
    "  provision <id> <key> [dev|prod <login>]  factory: line printed by tools/register-device.mjs\n"
    "  pair                   listen 3 min, then switch the Tank Node OFF and ON\n"
    "  pair <id> | unpair     pair by the ID on the node label / forget the node\n"
    "  watch [min] | watch off  fast readings every 3 s for testing (default 10 min)\n"
    "  status | config | log  live status / settings / last 30 events\n"
    "  schedules | clock      fill times from the app / the controller's clock (IST)\n"
    "  insights               night leak check and pump speed learning\n"
    "  wifi | wifi scan       home Wi-Fi status / networks the controller can see\n"
    "  wifi <name>|<password> connect to home Wi-Fi over USB (saved if it works)\n"
    "  set full <cm>          distance sensor->water when tank FULL\n"
    "  set empty <cm>         distance sensor->water when tank EMPTY\n"
    "  set start <pct>        motor starts at or below this level\n"
    "  set stop <pct>         motor stops at or above this level\n"
    "  set autorefill <0|1>   automatic start at the start level\n"
    "  set minoff <sec>       rest time between starts\n"
    "  set maxrun <min>       maximum continuous run time\n"
    "  set norisemin <min>    no-flow check window\n"
    "  set norisepct <pct>    minimum rise within that window\n"
    "  set linktimeout <sec>  stop if node silent this long while running\n"
    "  set offline <sec>      node considered offline after this long\n"
    "  set restore <sec>      delay after power-up before any start\n"
    "  calib full             use the last distance as FULL\n"
    "  calib empty            use the last distance as EMPTY\n"
    "  on | off               manual motor start / stop (protections stay active)\n"
    "  reset                  clear a fault\n"
    "  factory                restore default settings (pairing kept)\n"
    "  reboot                 restart controller\n"));
}

void printInstall() {
  Serial.println(F(
    "\n================ INSTALLATION CHECKLIST ================\n"
    " 1. Pair: type 'pair', then switch the Tank Node OFF and ON. Check the\n"
    "    ID shown matches the node label.\n"
    " 2. Mount the sensor on the tank lid, facing straight down, away from\n"
    "    the inlet stream, ladder and walls. Antenna outside any metal box.\n"
    " 3. FULL distance  = sensor face to the water level you want at 100 %.\n"
    "    Keep it at least 5 cm BELOW the overflow pipe and >= 25 cm from the\n"
    "    sensor face.            ->  set full <cm>\n"
    " 4. EMPTY distance = sensor face to the OUTLET pipe level (water below\n"
    "    the outlet is not usable), not the tank bottom. ->  set empty <cm>\n"
    "    (or wait for a real reading and use 'calib full' / 'calib empty')\n"
    " 5. Do one manual fill: 'on', time it from start to stop.\n"
    "    Then: set maxrun <fill minutes x 1.5, rounded up>\n"
    " 6. Check 'log' after the fill: it must say 'tank full'.\n"
    " 7. Check 'status': RSSI better than -110 dBm, SNR above 0.\n"
    "========================================================"));
  Serial.printf(" Live: distance %.1f cm, level %s, node %s, RSSI %d, SNR %.1f\n",
                lastDistanceCm,
                lastReadingValid ? (String((int)lastLevelPct) + "%").c_str() : "unknown",
                everHeardNode ? "heard" : "NOT heard yet", lastRssi, lastSnr);
  printConfig();
}

// ============================================================================
//  SETUP WIZARD (commissioning) - motor never runs until this is completed
// ============================================================================

uint16_t nextReportSec() {
  if (wiz != WZ_OFF || state == State::SETUP || state == State::STARTUP_DELAY) return REPORT_SETUP_SEC;
  if (watchUntil && (long)(watchUntil - millis()) > 0) return REPORT_SETUP_SEC;   // test mode
  if (state == State::RUNNING) {
    if (fullCount > 0) return REPORT_NEAR_FULL_SEC;          // confirming "full"
    if (lastReadingValid && lastLevelPct >= (float)cfg.stopPct - NEAR_FULL_BAND_PCT) return REPORT_NEAR_FULL_SEC;
    return REPORT_RUN_SEC;
  }
  if (state == State::IDLE && lowCount > 0) return REPORT_NEAR_FULL_SEC;   // confirming "low"
  return 0;   // idle: node uses its own (battery-friendly) interval
}

String liveReading() {
  if (!everHeardNode) return "Tank Node not heard yet";
  if (lastDistanceCm <= 0) return "no echo";
  return String(lastDistanceCm, 1) + " cm";
}

void wizPrompt() {
  switch (wiz) {
    case WZ_PAIR:
      if (cfg.nodeId)
        Serial.printf("\n[SETUP 1/7] Paired with Tank Node %lu. Enter to keep it, 'scan' to pair\n"
                      "            another node, or type the ID printed on the node label.\n> ",
                      (unsigned long)cfg.nodeId);
      else
        Serial.print(F("\n[SETUP 1/7] Pair the Tank Node: type 'scan', then switch the Tank Node OFF\n"
                       "            and ON. Or type the ID printed on the node label.\n> "));
      break;
    case WZ_EMPTY:
      Serial.printf("\n[SETUP 2/7] EMPTY distance in cm = sensor face down to the OUTLET pipe level\n"
                    "            (water below the outlet cannot reach the taps).\n"
                    "            Live reading: %s\n"
                    "            Type a number, 'live' to use the live reading, or Enter to keep %.1f\n> ",
                    liveReading().c_str(), wizCfg.emptyCm);
      break;
    case WZ_FULL:
      Serial.printf("\n[SETUP 3/7] FULL distance in cm = sensor face down to the water level you want at 100%%.\n"
                    "            Keep it at least 5 cm below the overflow pipe and at least 25 cm from the sensor.\n"
                    "            Live reading: %s\n"
                    "            Type a number, 'live', or Enter to keep %.1f\n> ",
                    liveReading().c_str(), wizCfg.fullCm);
      break;
    case WZ_START:
      Serial.printf("\n[SETUP 4/7] START level %%: motor starts when the tank drops to this level (5-80).\n"
                    "            Enter to keep %u\n> ", wizCfg.startPct);
      break;
    case WZ_STOP:
      Serial.printf("\n[SETUP 5/7] STOP level %%: motor stops when the tank reaches this level (50-100,\n"
                    "            at least 15 above start). Enter to keep %u\n> ", wizCfg.stopPct);
      break;
    case WZ_FILLTIME:
      Serial.printf("\n[SETUP 6/7] How many MINUTES does the pump take to fill this tank from empty to full?\n"
                    "            (an estimate is fine; maximum run time is set to 1.5x this)\n"
                    "            Enter to keep max run %u min\n> ", wizCfg.maxRunMin);
      break;
    case WZ_REST:
      Serial.printf("\n[SETUP 7/7] REST time in MINUTES between two motor starts (1-30, protects the motor).\n"
                    "            Enter to keep %u\n> ", wizCfg.minOffSec / 60);
      break;
    case WZ_CONFIRM: {
      float pct = NAN;
      if (lastDistanceCm > 0) {
        Config keep = cfg; cfg = wizCfg; pct = distanceToLevel(lastDistanceCm); cfg = keep;
      }
      Serial.println(F("\n================ SETUP SUMMARY ================"));
      Serial.printf("  Tank Node      : %lu\n", (unsigned long)cfg.nodeId);
      Serial.printf("  Empty distance : %.1f cm\n", wizCfg.emptyCm);
      Serial.printf("  Full distance  : %.1f cm\n", wizCfg.fullCm);
      Serial.printf("  Start / Stop   : %u %% / %u %%\n", wizCfg.startPct, wizCfg.stopPct);
      Serial.printf("  Max run time   : %u min\n", wizCfg.maxRunMin);
      Serial.printf("  Rest time      : %u min\n", wizCfg.minOffSec / 60);
      if (!isnan(pct)) Serial.printf("  Tank now       : %.0f %% (live %.1f cm)\n", pct, lastDistanceCm);
      Serial.println(F("==============================================="));
      Serial.print(F("Type YES to save and activate AquaSense, NO to edit again, or CANCEL\n> "));
      break;
    }
    case WZ_OFF: break;
  }
}

void wizStart() {
  if (state == State::RUNNING) { LOG("[SETUP] Stop the motor first ('off')"); return; }
  if (state == State::FAULT)   { LOG("[SETUP] Clear the fault first ('reset')"); return; }
  wizCfg = cfg;
  wiz = WZ_PAIR;
  enterState(State::SETUP);
  Serial.println(F("\n=========== AquaSense installation setup ==========="));
  Serial.println(F(" 7 quick steps. The motor stays OFF until you confirm."));
  Serial.println(F(" Type 'cancel' at any time to leave without saving."));
  Serial.println(F("===================================================="));
  wizPrompt();
}

void wizFinish(bool saved) {
  wiz = WZ_OFF;
  pairUntil = 0;
  if (saved) {
    uint32_t node = cfg.nodeId;          // pairing was saved separately
    cfg = wizCfg;
    cfg.nodeId = node;
    cfg.commissioned = 1;
    saveConfig();
    cloudSettingsChanged();
    lastLevelPct = distanceToLevel(lastDistanceCm);
    lastReadingValid = !isnan(lastLevelPct);
    addEvent("Setup completed");
    LOG("[SETUP] Saved. AquaSense is ACTIVE: motor starts at %u%%, stops at %u%%.", cfg.startPct, cfg.stopPct);
    enterState(State::RESTING);          // goes to IDLE as soon as the rest time allows
  } else if (cfg.commissioned) {
    LOG("[SETUP] Cancelled - previous settings kept");
    enterState(State::RESTING);
  } else {
    LOG("[SETUP] Cancelled - device is NOT configured, motor stays OFF. Type 'setup' to start again.");
  }
}

void wizInput(String in) {
  in.trim();
  in.toLowerCase();
  Serial.println(in);                    // echo the answer
  if (in == "cancel") { wizFinish(false); return; }

  // Step 1 takes words and big ID numbers, so it is handled before the number parsing
  if (wiz == WZ_PAIR) {
    if (in == "scan") {
      pairUntil = millis() + (unsigned long)PAIRING_WINDOW_SEC * 1000UL;
      Serial.printf("  Listening for %d s: switch the Tank Node OFF and ON now...\n", PAIRING_WINDOW_SEC);
      return;                            // handlePacket moves on when the node is heard
    }
    if (in.length() == 0) {
      if (cfg.nodeId) { wiz = WZ_EMPTY; wizPrompt(); }
      else { Serial.println(F("  A Tank Node must be paired first.")); wizPrompt(); }
      return;
    }
    uint32_t id = strtoul(in.c_str(), nullptr, 10);
    if (id == 0) { Serial.println(F("  Type 'scan' or the ID number from the node label.")); wizPrompt(); return; }
    pairWith(id, "typed ID");
    wiz = WZ_EMPTY;
    wizPrompt();
    return;
  }

  bool keep = in.length() == 0;
  bool live = (in == "live");
  float v = 0;
  if (wiz != WZ_CONFIRM && !keep && !live) {          // the confirm step takes words, not numbers
    v = in.toFloat();
    if (v <= 0) { Serial.println(F("  Please type a number greater than 0.")); wizPrompt(); return; }
  }
  if (live && (wiz == WZ_EMPTY || wiz == WZ_FULL)) {
    if (lastDistanceCm <= 0) { Serial.println(F("  No live reading yet - type the number instead.")); wizPrompt(); return; }
    v = lastDistanceCm;
    keep = false;
  } else if (live && wiz != WZ_CONFIRM) {
    Serial.println(F("  'live' only works for distances.")); wizPrompt(); return;
  }

  switch (wiz) {
    case WZ_EMPTY:
      if (!keep) {
        if (v < 45 || v > 800) { Serial.println(F("  Empty distance must be 45-800 cm.")); wizPrompt(); return; }
        wizCfg.emptyCm = v;
      }
      wiz = WZ_FULL;
      break;

    case WZ_FULL:
      if (!keep) {
        if (v < SENSOR_BLIND_ZONE_CM + 5) {
          Serial.println(F("  Full distance must be at least 25 cm: the sensor cannot see closer than 20 cm.\n"
                           "  Mount the sensor higher, or choose a lower 100% level."));
          wizPrompt(); return;
        }
        wizCfg.fullCm = v;
      }
      if (wizCfg.fullCm > wizCfg.emptyCm - 20) {
        Serial.println(F("  Full distance must be at least 20 cm less than empty distance."));
        wizPrompt(); return;
      }
      wiz = WZ_START;
      break;

    case WZ_START:
      if (!keep) {
        if (v < 5 || v > 80) { Serial.println(F("  Start level must be 5-80 %.")); wizPrompt(); return; }
        wizCfg.startPct = (uint8_t)v;
      }
      wiz = WZ_STOP;
      break;

    case WZ_STOP:
      if (!keep) {
        if (v < 50 || v > 100) { Serial.println(F("  Stop level must be 50-100 %.")); wizPrompt(); return; }
        wizCfg.stopPct = (uint8_t)v;
      }
      if (wizCfg.stopPct < wizCfg.startPct + 15) {
        Serial.println(F("  Stop level must be at least 15 % above start level."));
        wizPrompt(); return;
      }
      wiz = WZ_FILLTIME;
      break;

    case WZ_FILLTIME:
      if (!keep) {
        if (v < 1 || v > 160) { Serial.println(F("  Fill time must be 1-160 minutes.")); wizPrompt(); return; }
        uint16_t mr = (uint16_t)ceilf(v * 1.5f);
        if (mr <= wizCfg.noRiseMin) mr = wizCfg.noRiseMin + 1;
        if (mr > 240) mr = 240;
        wizCfg.maxRunMin = mr;
        Serial.printf("  Max run time set to %u min\n", mr);
      }
      wiz = WZ_REST;
      break;

    case WZ_REST:
      if (!keep) {
        if (v < 1 || v > 30) { Serial.println(F("  Rest time must be 1-30 minutes.")); wizPrompt(); return; }
        wizCfg.minOffSec = (uint16_t)(v * 60);
      }
      wiz = WZ_CONFIRM;
      break;

    case WZ_CONFIRM: {
      if (in == "yes") {
        String err;
        Config test = wizCfg;
        if (!validateConfig(test, err)) {
          Serial.printf("  Not saved: %s. Let's go through it again.\n", err.c_str());
          wiz = WZ_EMPTY;
          break;
        }
        wizFinish(true);
        return;
      }
      if (in == "no") { wiz = WZ_EMPTY; break; }
      Serial.println(F("  Please type YES, NO or CANCEL."));
      break;
    }
    case WZ_PAIR:
    case WZ_OFF: return;
  }
  wizPrompt();
}

// ============================================================================
//  COMMAND MENU (installer / service)
// ============================================================================
bool applySetting(const String& key, float val) {
  Config c = cfg;
  if      (key == "full")        c.fullCm = val;
  else if (key == "empty")       c.emptyCm = val;
  else if (key == "start")       c.startPct = (uint8_t)val;
  else if (key == "stop")        c.stopPct = (uint8_t)val;
  else if (key == "autorefill")  c.autoRefill = (uint8_t)val;
  else if (key == "minoff")      c.minOffSec = (uint16_t)val;
  else if (key == "maxrun")      c.maxRunMin = (uint16_t)val;
  else if (key == "norisemin")   c.noRiseMin = (uint8_t)val;
  else if (key == "norisepct")   c.noRisePct = (uint8_t)val;
  else if (key == "linktimeout") c.linkTimeoutSec = (uint16_t)val;
  else if (key == "offline")     c.nodeOfflineSec = (uint16_t)val;
  else if (key == "restore")     c.restoreDelaySec = (uint16_t)val;
  else { LOG("[CLI] Unknown setting '%s'", key.c_str()); return false; }

  String err;
  if (!validateConfig(c, err)) { LOG("[CLI] Rejected: %s", err.c_str()); return false; }
  cfg = c;
  saveConfig();
  cloudSettingsChanged();
  LOG("[CLI] %s = %.1f", key.c_str(), val);
  addEvent("Setting %s = %.1f", key.c_str(), val);
  if (key == "full" || key == "empty") {
    lastLevelPct = distanceToLevel(lastDistanceCm);
    lastReadingValid = !isnan(lastLevelPct);
  }
  if (key == "autorefill" && !cfg.autoRefill) lowCount = 0;
  return true;
}

#include "phone_setup.h"

// Tank setup back to defaults (Serial `factory` or the app's "Reset tank setup"). Keeps the sensor
// pairing, home Wi-Fi and the Firebase login; the pump stays off until the tank is set up again.
void factoryReset(const char* from) {
  if (relayOn) stopMotor(StopReason::MANUAL);
  uint32_t keepNode = cfg.nodeId;
  cfg = DEFAULT_CONFIG;
  cfg.nodeId = keepNode;
  cfg.commissioned = 0;
  saveConfig();
  cloudSettingsChanged();
  fault = Fault::NONE;
  noFlowRetries = 0;
  clearLatchedFault();
  insightsReset("tank setup reset");
  enterState(State::SETUP);
  LOG("[CLI] Defaults restored from %s (pairing, Wi-Fi and cloud login kept). Device NOT configured", from);
  addEvent("Factory reset (%s)", from);
}

void handleCommand(String line) {
  line.trim();
  // `wifi ...` keeps its capitals (Wi-Fi names and passwords are case-sensitive)
  if (line.length() >= 4 && line.substring(0, 4).equalsIgnoreCase("wifi") &&
      (line.length() == 4 || line[4] == ' ')) {
    String rest = line.substring(4);
    rest.trim();
    wifiCommand(rest);
    return;
  }
  line.toLowerCase();
  if (line.length() == 0) return;

  int sp1 = line.indexOf(' ');
  String cmd  = sp1 < 0 ? line : line.substring(0, sp1);
  String rest = sp1 < 0 ? "" : line.substring(sp1 + 1);
  rest.trim();

  if (cmd == "help" || cmd == "?") printHelp();
  else if (cmd == "status")  printStatus();
  else if (cmd == "config")  printConfig();
  else if (cmd == "log")     printEventLog();
  else if (cmd == "schedules" || cmd == "clock") printSchedules();
  else if (cmd == "insights") printInsights();
  else if (cmd == "install") printInstall();
  else if (cmd == "provision") provisionPhoneSetup(rest);
  else if (cmd == "set") {
    int sp2 = rest.indexOf(' ');
    if (sp2 < 0) { LOG("[CLI] Usage: set <key> <value>"); return; }
    String key = rest.substring(0, sp2);
    String rawVal = rest.substring(sp2 + 1);
    rawVal.trim();
    char* end = nullptr;
    float parsed = strtof(rawVal.c_str(), &end);
    if (!rawVal.length() || end == rawVal.c_str() || *end != '\0' || !isfinite(parsed)) {
      LOG("[CLI] Invalid number '%s'", rawVal.c_str());
      return;
    }
    applySetting(key, parsed);
  }
  else if (cmd == "calib") {
    if (lastDistanceCm <= 0) { LOG("[CLI] No valid distance yet"); return; }
    if (rest == "full")       applySetting("full", lastDistanceCm);
    else if (rest == "empty") applySetting("empty", lastDistanceCm);
    else LOG("[CLI] Usage: calib full | calib empty");
  }
  else if (cmd == "pair") {
    if (rest.length() == 0 || rest == "scan") {
      if (relayOn) { LOG("[CLI] Stop the motor first ('off')"); return; }
      pairUntil = millis() + (unsigned long)PAIRING_WINDOW_SEC * 1000UL;
      LOG("[PAIR] Listening for %d s: switch the Tank Node OFF and ON now", PAIRING_WINDOW_SEC);
    } else if (rest == "cancel") {
      pairUntil = 0;
      LOG("[PAIR] Cancelled");
    } else {
      uint32_t id = strtoul(rest.c_str(), nullptr, 10);
      if (id == 0) { LOG("[CLI] Usage: pair | pair <id> | pair cancel"); return; }
      if (relayOn) { LOG("[CLI] Stop the motor first ('off')"); return; }
      pairWith(id, "typed ID");
    }
  }
  else if (cmd == "unpair") {
    if (relayOn) { stopMotor(StopReason::MANUAL); enterState(State::RESTING); }
    cfg.nodeId = 0; saveConfig(); cloudSettingsChanged();
    resetSensorRuntime();
    LOG("[CLI] Unpaired - type 'pair' to pair a Tank Node");
  }
  else if (cmd == "setup") wizStart();
  else if (cmd == "watch") {
    if (rest == "off") { watchUntil = 0; LOG("[WATCH] Off - node back to normal reporting"); }
    else {
      long mins = rest.length() ? rest.toInt() : 10;
      if (mins < 1 || mins > 60) mins = 10;
      watchUntil = millis() + (unsigned long)mins * 60000UL;
      LOG("[WATCH] Node reports every %d s for %ld min (applies from its next wake-up). 'watch off' to stop.",
          REPORT_SETUP_SEC, mins);
    }
  }
  else if (cmd == "on") {
    StartResult r = requestStart("manual");
    if (r != StartResult::STARTED && r != StartResult::PENDING) {
      if (r == StartResult::FAULT) LOG("[CLI] Blocked: fault %s", faultName(fault));
      else LOG("[CLI] Blocked: %s", startResultName(r));
    }
  }
  else if (cmd == "off") {
    if (state == State::RUNNING) { stopMotor(StopReason::MANUAL); enterState(State::RESTING); }
    else if (pendingStart) cancelPendingStart("stopped by user");
    else LOG("[CLI] Motor is not running");
  }
  else if (cmd == "reset") {
    if (state == State::FAULT) { noFlowRetries = 0; clearFault("user reset"); }
    else LOG("[CLI] No active fault");
  }
  else if (cmd == "factory") factoryReset("serial");
  else if (cmd == "reboot") {
    relayWrite(false);
    prefs.putUChar("filling", 0);
    prefs.putUChar("fstart", 0);
    LOG("[CLI] Rebooting...");
    delay(100);
    ESP.restart();
  }
  else LOG("[CLI] Unknown command - type 'help'");
}

void submitLine() {
  if (wiz != WZ_OFF) wizInput(cliLine);          // Enter on an empty line = keep value
  else if (cliLine.length()) handleCommand(cliLine);
  cliLine = "";
}

void cliService() {
  static bool lastWasCR = false;
  while (Serial.available()) {
    char ch = (char)Serial.read();
    if (ch == '\r') { submitLine(); lastWasCR = true; continue; }
    if (ch == '\n') { if (!lastWasCR) submitLine(); lastWasCR = false; continue; }
    lastWasCR = false;
    if (cliLine.length() < 128) cliLine += ch;
  }
}

// ============================================================================
//  WATCHDOG
// ============================================================================
void watchdogInit() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t wdt = { .timeout_ms = WDT_TIMEOUT_S * 1000, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdt);
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
  esp_task_wdt_add(NULL);
}

// ============================================================================
//  SETUP / LOOP
// ============================================================================
void setup() {
  digitalWrite(PIN_RELAY, RELAY_OFF_LEVEL);       // relay OFF before anything else
  pinMode(PIN_RELAY, OUTPUT);
  relayOn = false;

  Serial.begin(115200);
  delay(200);
  bootMs = millis();
  stateSinceMs = bootMs;

  Serial.println(F("\n=================================================="));
  Serial.printf("  AquaSense Motor Controller  fw %s\n", FW_VERSION);
  Serial.println(F("=================================================="));
  int rr = (int)esp_reset_reason();
  LOG("[BOOT] Reset reason %d (1=power-on 4=panic 5/6=watchdog 9=brownout)", rr);
  addEvent("Boot (reset reason %d)", rr);
  if (rr == ESP_RST_BROWNOUT)
    LOG("[BOOT] BROWNOUT: the 3.3 V supply dipped (usually when the relay/motor switches). See firmware/README.md");

  prefs.begin("aquasense", false);
  loadConfig();
  printConfig();
  schedulesLoad();
  insightsLoad();
  cloudBegin();
  cloudEventSimple("device_boot");

  // Not commissioned yet: stay in SETUP, motor never runs
  if (!cfg.commissioned) state = State::SETUP;

  // Restore a latched fault from before the power cut
  uint8_t lf = cfg.commissioned ? prefs.getUChar("lfault", 0) : 0;
  noFlowRetries = prefs.getUChar("lretry", 0);
  resumePending = cfg.commissioned && prefs.getUChar("filling", 0) == 1;

  // Reset within STABLE_RUN_SEC of a motor start = caused by the relay/motor switching
  if (resumePending && lf == 0 && prefs.getUChar("fstart", 0) == 1) {
    uint8_t n = prefs.getUChar("swreset", 0) + 1;
    prefs.putUChar("fstart", 0);
    if (n >= MAX_SWITCH_RESETS) {
      prefs.putUChar("filling", 0);
      prefs.remove("swreset");
      lf = (uint8_t)Fault::POWER;                   // latched below: never switch the motor in a loop
      prefs.putUChar("lfault", lf);
      cloudEventFault(true, Fault::POWER);
      LOG("[BOOT] Controller restarted %d times right after the motor started - POWER fault", n);
    } else {
      prefs.putUChar("swreset", n);
      quickResume = true;
      LOG("[BOOT] Restarted right after the motor started (%d/%d) - resuming in ~%d s",
          n, MAX_SWITCH_RESETS, QUICK_RESTORE_SEC);
      addEvent("Reset after motor start (%d/%d) - quick resume", n, MAX_SWITCH_RESETS);
    }
  }

  if (lf == (uint8_t)Fault::MAX_RUN || lf == (uint8_t)Fault::NO_FLOW || lf == (uint8_t)Fault::POWER) {
    resumePending = false;                          // never resume into a latched fault
    fault = (Fault)lf;
    noFlowRetryAt = millis() + (unsigned long)NOFLOW_RETRY_MIN * 60000UL;
    LOG("[BOOT] Restored fault %s from before power cut", faultName(fault));
    addEvent("Restored fault %s", faultName(fault));
    state = State::FAULT;
  }

  watchdogInit();
  radioRestart("boot");
  lastPacketMs = millis();
  startPhoneSetup();

  if (state == State::SETUP) {
    Serial.println(F("\n****************************************************"));
    Serial.println(F("  AquaSense is NOT configured yet - motor stays OFF."));
    Serial.println(F("  Type  setup  and press Enter to install."));
    Serial.println(F("  (Serial Monitor line ending must be 'Newline')"));
    Serial.println(F("****************************************************"));
  } else if (state != State::FAULT && !quickResume) {
    LOG("[BOOT] Waiting %u s power-restore delay before any start%s", cfg.restoreDelaySec,
        resumePending ? " (will resume the interrupted fill)" : "");
  }
  if (cfg.nodeId == 0 && state != State::SETUP)
    LOG("[BOOT] No Tank Node paired - type 'pair', then switch the Tank Node OFF and ON");
  LOG("[BOOT] Type 'help' for commands, 'install' for the installation checklist");
}

void loop() {
  esp_task_wdt_reset();
  radioService();
  tickStateMachine();
  schedulesService();
  insightsService();
  cloudService();
  cliService();
  servicePhoneSetup();

  if (millis() - lastStatusMs >= STATUS_PRINT_MS) {
    lastStatusMs = millis();
    if (wiz != WZ_OFF) return;                       // don't interrupt the setup questions
    if (state == State::SETUP) { LOG("[ALIVE] NOT CONFIGURED - type 'setup' | live %s", liveReading().c_str()); return; }
    LOG("[ALIVE] %s | motor %s%s | level %s | node %s",
        stateName(state), relayOn ? "ON" : "OFF", pendingStart ? " (start pending)" : "",
        lastReadingValid ? (String((int)lastLevelPct) + "%").c_str() : "?",
        cfg.nodeId == 0 ? "NOT PAIRED" : (nodeOnline() ? "online" : "OFFLINE"));
  }
}
