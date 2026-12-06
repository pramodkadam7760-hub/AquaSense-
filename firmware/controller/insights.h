#pragma once
// ============================================================================
//  INSIGHTS: hourly level log, night leak check, pump health  (controller 1.8.0)
// ============================================================================
// Hourly level: at the start of every India-time hour the level is sent to the app
//   (devices/<id>/levels/<YYYY-MM-DD>/<HH> = %). The app learns from it how fast water is used at
//   each hour of the day and shows "Enough water until about 6:40 pm". Days older than
//   LEVEL_KEEP_DAYS are deleted.
// Leak: between LEAK_FROM_HOUR and LEAK_TO_HOUR almost nobody uses water. If the pump stayed off
//   and the level still fell LEAK_DROP_PCT or more, that night counts; LEAK_NIGHTS such nights in a
//   row send one "Possible leak" alert (`leak_suspected`, dropPct). One normal night resets it.
// Pump health: every full fill (stopped at Stop, ran PUMP_MIN_RUN_SEC+, rose PUMP_MIN_RISE_PCT+)
//   gives a speed in % per minute. The first PUMP_LEARN_FILLS fills set the normal speed; after that
//   PUMP_SLOW_FILLS fills in a row more than (1 - PUMP_SLOW_RATIO) slower send one alert
//   (`pump_slow`, slowerPct). Normal fills slowly update the normal speed.
// Both start again after a tank setup reset or a change of the full/empty distances (the % scale
// changed). Counters live in flash, so a restart does not lose them.
//
// Included by controller.ino after schedules.h (uses its clock helpers). Core 1 only.

#define LEVEL_KEEP_DAYS     35
#define LEAK_FROM_HOUR      1
#define LEAK_TO_HOUR        5
#define LEAK_DROP_PCT       3.0f
#define LEAK_NIGHTS         2
#define PUMP_MIN_RUN_SEC    120
#define PUMP_MIN_RISE_PCT   20.0f
#define PUMP_LEARN_FILLS    5
#define PUMP_SLOW_RATIO     0.8f
#define PUMP_SLOW_FILLS     3

struct InsightStore {
  uint8_t  leakNights;     // nights in a row with a drop
  uint32_t leakLastDay;    // IST day of the last such night
  float    pumpNormal;     // normal fill speed, % per minute
  uint8_t  pumpFills;      // fills learned (stops counting at PUMP_LEARN_FILLS)
  uint8_t  slowFills;      // slow fills in a row
  uint8_t  slowAlerted;    // alert sent for this slow streak
};
static InsightStore ins = {};

static struct { bool on; uint32_t day; float startPct; uint32_t starts; } leakWatch = {};
static float    fillStartPct = NAN;    // level when the current fill started
static int32_t  levelHourLogged = -1;  // IST day * 24 + hour of the last level sent

static void insightsSave() { prefs.putBytes("insight", &ins, sizeof(ins)); }

void insightsLoad() {
  InsightStore s = {};
  if (prefs.getBytes("insight", &s, sizeof(s)) == sizeof(s)) ins = s;
}

// Tank setup reset or new full/empty distances: the % scale changed, learn again.
void insightsReset(const char* why) {
  ins = {};
  leakWatch.on = false;
  insightsSave();
  LOG("[INSIGHT] Leak and pump-speed learning restarted (%s)", why);
}

// From startMotor()
void insightsMotorOn() { fillStartPct = lastReadingValid ? lastLevelPct : NAN; }

// From stopMotor(), when the relay really switched off
void insightsMotorOff(StopReason reason, uint32_t ranSec) {
  float from = fillStartPct;
  fillStartPct = NAN;
  if (reason != StopReason::TANK_FULL || ranSec < PUMP_MIN_RUN_SEC || isnan(from) || !lastReadingValid) return;
  float rise = lastLevelPct - from;
  if (rise < PUMP_MIN_RISE_PCT) return;
  float speed = rise / (ranSec / 60.0f);
  if (ins.pumpFills < PUMP_LEARN_FILLS) {
    ins.pumpNormal = (ins.pumpNormal * ins.pumpFills + speed) / (ins.pumpFills + 1);
    ins.pumpFills++;
    LOG("[INSIGHT] Fill speed %.2f %%/min (learning %u/%d, normal %.2f)", speed, ins.pumpFills,
        PUMP_LEARN_FILLS, ins.pumpNormal);
  } else if (speed < ins.pumpNormal * PUMP_SLOW_RATIO) {
    ins.slowFills++;
    int slower = (int)lroundf((1.0f - speed / ins.pumpNormal) * 100.0f);
    LOG("[INSIGHT] Slow fill: %.2f %%/min, %d%% slower than normal (%u in a row)", speed, slower, ins.slowFills);
    if (ins.slowFills >= PUMP_SLOW_FILLS && !ins.slowAlerted) {
      ins.slowAlerted = 1;
      cloudEventInsight("pump_slow", (int16_t)slower);
      addEvent("Pump %d%% slower than normal", slower);
    }
  } else {
    ins.slowFills = 0;
    ins.slowAlerted = 0;
    ins.pumpNormal = ins.pumpNormal * 0.9f + speed * 0.1f;   // follows slow, normal changes
  }
  insightsSave();
}

// "2026-12-04" for an IST day number (days since 1970-01-01)
static void istDateText(uint32_t day, char* out, size_t n) {
  time_t t = (time_t)day * 86400;
  struct tm tm;
  gmtime_r(&t, &tm);
  strftime(out, n, "%Y-%m-%d", &tm);
}

static void leakCheck(uint32_t day, int hour) {
  if (hour == LEAK_FROM_HOUR && !(leakWatch.on && leakWatch.day == day)) {
    leakWatch.on = !relayOn && nodeOnline() && lastReadingValid && state != State::FAULT;
    leakWatch.day = day;
    leakWatch.startPct = lastLevelPct;
    leakWatch.starts = motorStarts;
    if (leakWatch.on) LOG("[INSIGHT] Night leak check from %.0f%%", lastLevelPct);
    return;
  }
  if (hour != LEAK_TO_HOUR || !leakWatch.on || leakWatch.day != day) return;
  leakWatch.on = false;
  // The pump ran, or no reading: this night says nothing (and breaks a streak of nights)
  if (relayOn || motorStarts != leakWatch.starts || !nodeOnline() || !lastReadingValid) {
    LOG("[INSIGHT] Night leak check skipped (pump ran or no reading)");
    return;
  }
  float drop = leakWatch.startPct - lastLevelPct;
  if (drop >= LEAK_DROP_PCT) {
    ins.leakNights = ins.leakLastDay + 1 == day ? ins.leakNights + 1 : 1;
    ins.leakLastDay = day;
    LOG("[INSIGHT] Level fell %.1f%% overnight with the pump off (%u night(s) in a row)", drop, ins.leakNights);
    if (ins.leakNights == LEAK_NIGHTS) {
      cloudEventInsight("leak_suspected", (int16_t)lroundf(drop));
      addEvent("Possible leak: -%.0f%% overnight", drop);
    }
  } else {
    if (ins.leakNights) LOG("[INSIGHT] Normal night (%.1f%%) - leak count reset", drop);
    ins.leakNights = 0;
  }
  insightsSave();
}

// Every loop on core 1 (real work once a second).
void insightsService() {
  static unsigned long lastMs = 0;
  if (millis() - lastMs < 1000) return;
  lastMs = millis();
  if (!clockValid() || !cfg.commissioned) return;
  time_t ist = time(nullptr) + IST_OFFSET_SEC;
  uint32_t day = (uint32_t)(ist / 86400);
  int secOfDay = (int)(ist % 86400);
  int hour = secOfDay / 3600, minute = (secOfDay % 3600) / 60;

  leakCheck(day, hour);

  // One level per hour, taken in its first 10 minutes (later in the hour would mislead the app)
  int32_t key = (int32_t)day * 24 + hour;
  if (key != levelHourLogged && minute < 10 && lastReadingValid) {
    levelHourLogged = key;
    CloudLevel l = {};
    istDateText(day, l.date, sizeof(l.date));
    l.hour = (uint8_t)hour;
    l.pct = (int8_t)lroundf(constrain(lastLevelPct, 0.0f, 100.0f));
    cloudQueueLevel(l);
    if (hour == 0) {                                  // once a day: forget the oldest day
      CloudLevel old = {};
      istDateText(day - LEVEL_KEEP_DAYS, old.date, sizeof(old.date));
      old.pct = -1;
      cloudQueueLevel(old);
    }
  }
}

// Serial `insights`
void printInsights() {
  Serial.printf(" Leak check : %u night(s) in a row with a drop (alert at %d)\n", ins.leakNights, LEAK_NIGHTS);
  if (ins.pumpFills < PUMP_LEARN_FILLS)
    Serial.printf(" Pump speed : learning (%u/%d full fills)\n", ins.pumpFills, PUMP_LEARN_FILLS);
  else
    Serial.printf(" Pump speed : normal %.2f %%/min, %u slow fill(s) in a row%s\n", ins.pumpNormal,
                  ins.slowFills, ins.slowAlerted ? " (alert sent)" : "");
}
