#pragma once
// ============================================================================
//  FILL SCHEDULES  (docs/AQUASENSE_SPEC.md section 9)
// ============================================================================
// The app saves fill times ("06:00, Mon-Sat"); cloud_sync.h reads them every 30 s and this file
// keeps them in flash and runs them, so they keep working without internet or the phone.
//
// At a fill time, on a selected day (India time):
//   - tank full, or within SCHED_NEAR_FULL_PCT of Stop  -> skipped "tank_full" (no tiny top-ups)
//   - pump already running / start already pending       -> skipped "already_running"
//   - fault                                               -> skipped "fault"
//   - resting, power-restore delay, sensor quiet, level unknown
//                                -> waits up to SCHED_GRACE_MIN minutes, starts as soon as allowed,
//                                   otherwise skipped with that reason
//   - otherwise the pump starts through requestStart() and fills to Stop: every protection
//     (max run, no-flow, sensor, link) applies as for any other start.
// Each fill time runs at most once a day: the day (and the time) it last ran or was skipped is kept
// in flash, so a restart inside the window never runs it twice. Editing a schedule to a new time
// makes the new time due again the same day (1.8.0 fix: 1.7.0 kept it "done" after an edit). Missed fills (no clock, power off, not set up)
// are not run later. Pause windows are not offered in the app and are ignored.
//
// Clock: internet time (NTP) once Wi-Fi is up, else the Firebase server time (cloud_sync.h). The
// ESP32 keeps it across its own restarts, but not across a power cut: after one, schedules wait
// until the clock is set again (an RTC chip would remove that wait).
//
// Included by controller.ino after cloud_sync.h.

#define SCHED_GRACE_MIN      10      // minutes a fill may wait for rest time / start-up / sensor
#define SCHED_NEAR_FULL_PCT  5       // skip when the level is this close to Stop
#define IST_OFFSET_SEC       19800   // India Standard Time = UTC + 5:30 (no daylight saving)

struct SchedRun { char id[24]; uint32_t day; uint16_t minute; };   // last IST day + fill time decided
static SchedRun schedRuns[SCHED_MAX] = {};           // same order as schedTable.s
static bool     schedWaitLogged[SCHED_MAX] = {};
static bool     sntpStarted = false;

bool clockValid() { return time(nullptr) >= CLOCK_VALID_AFTER; }

static const char* const SCHED_DAY_NAMES[7] = { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" };

// "Thu 04 Dec 2026 06:00 IST" or "not set"
static String clockText() {
  if (!clockValid()) return "not set";
  time_t ist = time(nullptr) + IST_OFFSET_SEC;
  struct tm t;
  gmtime_r(&ist, &t);
  char buf[40];
  strftime(buf, sizeof(buf), "%a %d %b %Y %H:%M:%S IST", &t);
  return buf;
}

// From setup(), before cloudBegin(): the schedules and run days saved before the restart.
void schedulesLoad() {
  SchedTable t = {};
  if (prefs.getBytes("sched", &t, sizeof(t)) == sizeof(t) && t.count <= SCHED_MAX) schedTable = t;
  else schedTable = {};
  SchedRun r[SCHED_MAX] = {};
  if (prefs.getBytes("schedRun", r, sizeof(r)) == sizeof(r)) memcpy(schedRuns, r, sizeof(r));
  int on = 0;
  for (int i = 0; i < schedTable.count; i++) on += schedTable.s[i].enabled;
  if (schedTable.count) LOG("[SCHED] %d fill time(s) in flash, %d switched on", schedTable.count, on);
}

// New list from the app (cloud_sync.h). Run days are kept for schedules that still exist.
void schedulesApply(const SchedTable& t) {
  SchedRun r[SCHED_MAX] = {};
  for (int i = 0; i < t.count; i++) {
    strlcpy(r[i].id, t.s[i].id, sizeof(r[i].id));
    for (int j = 0; j < SCHED_MAX; j++)
      if (schedRuns[j].id[0] && !strcmp(schedRuns[j].id, t.s[i].id)) {
        r[i].day = schedRuns[j].day;
        r[i].minute = schedRuns[j].minute;
      }
  }
  schedTable = t;
  memcpy(schedRuns, r, sizeof(r));
  memset(schedWaitLogged, 0, sizeof(schedWaitLogged));
  prefs.putBytes("sched", &schedTable, sizeof(schedTable));
  prefs.putBytes("schedRun", schedRuns, sizeof(schedRuns));
  int on = 0;
  for (int i = 0; i < t.count; i++) on += t.s[i].enabled;
  LOG("[SCHED] Fill times from the app saved: %d (%d switched on)", t.count, on);
  addEvent("Schedules updated: %d (%d on)", t.count, on);
}

static void schedMarkDone(int i, uint32_t day) {
  schedRuns[i].day = day;
  schedRuns[i].minute = schedTable.s[i].minute;
  schedWaitLogged[i] = false;
  prefs.putBytes("schedRun", schedRuns, sizeof(schedRuns));
}

// One fill time is due (and has not run today). `lastChance` = the waiting time is over.
static void schedTry(int i, uint32_t day, bool lastChance) {
  const SchedEntry& e = schedTable.s[i];
  char hm[6];
  snprintf(hm, sizeof(hm), "%02u:%02u", e.minute / 60, e.minute % 60);
  const char* skip = nullptr;   // final: skip now
  const char* wait = nullptr;   // may clear within the waiting time

  if (relayOn || state == State::RUNNING || pendingStart) skip = "already_running";
  else if (state == State::FAULT)                          skip = "fault";
  else if (lastReadingValid && lastLevelPct >= (float)cfg.stopPct - SCHED_NEAR_FULL_PCT) skip = "tank_full";
  else if (state == State::STARTUP_DELAY)                  wait = "startup_delay";
  else if (state == State::RESTING || !restDone())         wait = "resting";
  else if (!nodeOnline())                                  wait = "node_offline";
  else {
    strlcpy(schedFiredId, e.id, sizeof(schedFiredId));    // motor_on event names the schedule
    StartResult r = requestStart("schedule");
    if (r == StartResult::STARTED || r == StartResult::PENDING) {
      schedMarkDone(i, day);
      LOG("[SCHED] %s fill %s", hm, r == StartResult::STARTED ? "started" : "starts at the next tank reading");
      addEvent("Scheduled fill %s", hm);
      return;
    }
    if (r == StartResult::LEVEL_UNKNOWN || r == StartResult::NODE_OFFLINE ||
        r == StartResult::RESTING || r == StartResult::STARTUP_DELAY) wait = appReject(r);
    else skip = appReject(r);
  }

  if (wait && !lastChance) {
    strlcpy(schedWaitId, e.id, sizeof(schedWaitId));     // the app shows "fill waiting: <reason>"
    schedWaitReason = wait;
    if (!schedWaitLogged[i]) {
      schedWaitLogged[i] = true;
      LOG("[SCHED] %s fill waiting (%s) - up to %d min", hm, wait, SCHED_GRACE_MIN);
    }
    return;
  }
  if (!skip) skip = wait;
  schedMarkDone(i, day);
  cloudEventScheduleSkipped(e.id, skip);
  LOG("[SCHED] %s fill skipped: %s", hm, skip);
  addEvent("Scheduled %s skipped: %s", hm, skip);
}

// Every loop on core 1 (does real work once a second).
void schedulesService() {
  if (!sntpStarted && WiFi.status() == WL_CONNECTED) {
    configTime(0, 0, "time.google.com", "pool.ntp.org", "time.cloudflare.com");   // UTC; IST added here
    sntpStarted = true;
    LOG("[CLOCK] Asking internet time servers for the time");
  }
  static unsigned long lastMs = 0;
  if (millis() - lastMs < 1000) return;
  lastMs = millis();
  static bool clockWasValid = false;
  bool valid = clockValid();
  if (valid && !clockWasValid) LOG("[CLOCK] %s", clockText().c_str());
  clockWasValid = valid;
  schedWaitId[0] = 0;                                     // set again below while a fill waits
  schedWaitReason = nullptr;
  if (!schedTable.count || !valid || !cfg.commissioned || wiz != WZ_OFF) return;

  time_t ist = time(nullptr) + IST_OFFSET_SEC;
  uint32_t today = (uint32_t)(ist / 86400);
  int nowMin = (int)((ist % 86400) / 60);
  for (int i = 0; i < schedTable.count; i++) {
    const SchedEntry& e = schedTable.s[i];
    if (!e.enabled) continue;
    // A fill at 23:55 may still be inside its waiting time just after midnight: look at yesterday too
    for (int back = 0; back <= 1; back++) {
      uint32_t day = today - back;
      int late = nowMin + back * 1440 - (int)e.minute;
      if (late < 0 || late >= SCHED_GRACE_MIN) continue;
      if (!(e.days & (1 << ((day + 3) % 7)))) continue;   // 1970-01-01 was a Thursday; bit 0 = Monday
      if (schedRuns[i].day == day && schedRuns[i].minute == e.minute) continue;   // done (this time)
      schedTry(i, day, late >= SCHED_GRACE_MIN - 1);
    }
  }
}

// Serial `schedules` / `clock`
void printSchedules() {
  Serial.printf(" Clock      : %s\n", clockText().c_str());
  if (!schedTable.count) { Serial.println(F(" Schedules  : none (add fill times in the app)")); return; }
  uint32_t today = clockValid() ? (uint32_t)((time(nullptr) + IST_OFFSET_SEC) / 86400) : 0;
  Serial.printf(" Schedules  : %d  (from the app, key %s)\n", schedTable.count, schedTable.key);
  for (int i = 0; i < schedTable.count; i++) {
    const SchedEntry& e = schedTable.s[i];
    String days;
    for (int d = 0; d < 7; d++)
      if (e.days & (1 << d)) { if (days.length()) days += ","; days += SCHED_DAY_NAMES[d]; }
    Serial.printf("   %02u:%02u  %-28s %s%s\n", e.minute / 60, e.minute % 60, days.c_str(),
                  e.enabled ? "on" : "off",
                  today && schedRuns[i].day == today && schedRuns[i].minute == e.minute ? "  (done today)" : "");
  }
}
