// Controller simulator — spec section 13. Pure logic, no timers and no React.
// Driven by MockDeviceService (in-app) and later by tools/fake-controller.ts (phase 3).
//
// The world keeps two copies of things, like the real system:
//   live / appliedConfig / appliedSchedules  → what the controller has in RAM/flash
//   published / config / schedules / events  → what the cloud (app) sees
// While "device offline" is on, the controller keeps working but nothing syncs.

import type {
  LevelLog,
  CommandName,
  CommandResult,
  DeviceConfig,
  DeviceEvent,
  DeviceInfo,
  DeviceInfoPatch,
  DeviceState,
  Fault,
  RejectReason,
  Schedule,
  StartReason,
  StopReason,
  TankSetup,
} from '@/types/aquasense';
import { DEFAULT_CONFIG } from '@/lib/defaults';
import { clamp, distanceFromLevel, motorOnRejection } from '@/lib/level';
import { schedulesKey } from '@/lib/scheduleText';
import { addDays, hhmmToMinutes, istParts, istStartOfDay } from '@/lib/time';
import { isInPauseWindow, maxRunForFill, validateTankSetup } from '@/lib/validation';

export interface SimOptions {
  /** Time compression for level physics and timers (1 = rates from the spec). */
  speed: number;
  /** Rest time is divided by this ("shortened ×10 in demo"). */
  restDivisor: number;
}

export const DEFAULT_SIM_OPTIONS: SimOptions = { speed: 1, restDivisor: 10 };

export const SIM = {
  fillSecPerPct: 3,
  drainSecPerPct: 20,
  startupDelayMs: 10_000,
  heartbeatMs: 60_000,
  battMv: 3450,
  lowBattMv: 3080,
  nodeRssi: -96,
  nodeSnr: 7.5,
  wifiRssi: -62,
  fw: '1.7.0-sim',
  model: 'AquaSense 7K',
  maxEvents: 500,
} as const;

export { DEFAULT_CONFIG };

export interface SimHidden {
  trueLevel: number;
  bootAt: number;
  lastTickAt: number;
  lastScheduleMinute: number | null;
  /** IST date + hour of the last hourly level logged ("2026-12-04 06"). */
  lastLevelHour?: string;
  /** Fill schedule id → "<IST date> <time>" it last ran or was skipped (once a day per time). */
  scheduleRuns?: Record<string, string>;
  /** Newly claimed device that has not been connected to Wi-Fi yet. */
  awaitingSetup: boolean;
  deviceOffline: boolean;
  nodeOffline: boolean;
  levelUnknown: boolean;
  lowBattery: boolean;
  lowBattReported: boolean;
  eventSeq: number;
}

export interface SimWorld {
  deviceId: string;
  opts: SimOptions;
  info: DeviceInfo;
  live: DeviceState;
  published: DeviceState | null;
  config: DeviceConfig;
  appliedConfig: DeviceConfig;
  schedules: Schedule[];
  appliedSchedules: Schedule[];
  events: DeviceEvent[]; // oldest first
  pendingEvents: DeviceEvent[];
  /** Hourly levels like the controller's (fw 1.8.0): IST date → "HH" → %. */
  levelLog: LevelLog;
  hidden: SimHidden;
  /** Bumped whenever the corresponding cloud copy changes; lets the service know what to emit. */
  versions: { state: number; events: number; config: number; schedules: number; info: number };
}

export interface CreateWorldParams {
  deviceId: string;
  name: string;
  tankLitres: number;
  ownerUid: string;
  now: number;
  initialLevel?: number;
  /** ms after `now` before the controller first reports (simulates Wi-Fi setup). */
  firstReportDelayMs?: number;
  opts?: Partial<SimOptions>;
}

export function createWorld(p: CreateWorldParams): SimWorld {
  const opts = { ...DEFAULT_SIM_OPTIONS, ...p.opts };
  const config: DeviceConfig = { ...DEFAULT_CONFIG, updatedAt: p.now, updatedBy: p.ownerUid };
  const level = p.initialLevel ?? 55;
  const bootAt = p.now + (p.firstReportDelayMs ?? 0);
  const live: DeviceState = {
    levelPct: Math.round(level),
    distanceCm: Math.round(distanceFromLevel(level, config.fullCm, config.emptyCm)),
    motorOn: false,
    mode: 'STARTUP_DELAY',
    fault: 'none',
    lastStop: 'none',
    lastStart: null,
    motorStartedAt: null,
    restEndsAt: null,
    nodeOnline: true,
    nodeBattMv: SIM.battMv,
    nodeRssi: SIM.nodeRssi,
    nodeSnr: SIM.nodeSnr,
    wifiRssi: SIM.wifiRssi,
    fw: SIM.fw,
    setupDone: true,
    updatedAt: bootAt,
  };
  const w: SimWorld = {
    deviceId: p.deviceId,
    opts,
    info: {
      name: p.name,
      tankLitres: p.tankLitres,
      ownerUid: p.ownerUid,
      model: SIM.model,
      fw: SIM.fw,
      createdAt: p.now,
    },
    live,
    published: null,
    config,
    appliedConfig: { ...config },
    schedules: [],
    appliedSchedules: [],
    events: [],
    pendingEvents: [],
    levelLog: {},
    hidden: {
      trueLevel: level,
      bootAt,
      lastTickAt: p.now,
      lastScheduleMinute: null,
      awaitingSetup: (p.firstReportDelayMs ?? 0) > 0,
      deviceOffline: false,
      nodeOffline: false,
      levelUnknown: false,
      lowBattery: false,
      lowBattReported: false,
      eventSeq: 0,
    },
    versions: { state: 0, events: 0, config: 0, schedules: 0, info: 0 },
  };
  if (!w.hidden.awaitingSetup) {
    pushEvent(w, { type: 'device_boot', at: p.now, levelPct: live.levelPct });
    publish(w, p.now);
  }
  return w;
}

// ---------------------------------------------------------------------------
// Events

function pushEvent(w: SimWorld, e: Omit<DeviceEvent, 'id'>): void {
  w.hidden.eventSeq += 1;
  const ev: DeviceEvent = { id: `${e.at}-${w.hidden.eventSeq}`, ...e };
  if (!cloudReachable(w)) w.pendingEvents.push(ev);
  else {
    w.events.push(ev);
    trimEvents(w);
    w.versions.events += 1;
  }
}

function cloudReachable(w: SimWorld): boolean {
  return !w.hidden.deviceOffline && !w.hidden.awaitingSetup;
}

function trimEvents(w: SimWorld): void {
  if (w.events.length > SIM.maxEvents) w.events.splice(0, w.events.length - SIM.maxEvents);
}

// ---------------------------------------------------------------------------
// Motor transitions

function restMs(w: SimWorld): number {
  return (w.appliedConfig.minOffSec * 1000) / w.opts.restDivisor / w.opts.speed;
}

function startMotor(w: SimWorld, reason: StartReason, now: number, scheduleId?: string): void {
  const s = w.live;
  s.motorOn = true;
  s.mode = 'RUNNING';
  s.motorStartedAt = now;
  s.lastStart = reason;
  s.restEndsAt = null;
  pushEvent(w, {
    type: 'motor_on',
    at: now,
    levelPct: s.levelPct,
    startReason: reason,
    ...(scheduleId ? { scheduleId } : {}),
  });
}

function stopMotor(w: SimWorld, reason: StopReason, now: number): void {
  const s = w.live;
  if (!s.motorOn) return;
  const ranSec = Math.round((now - (s.motorStartedAt ?? now)) / 1000);
  s.motorOn = false;
  s.motorStartedAt = null;
  s.lastStop = reason;
  s.restEndsAt = now + restMs(w);
  s.mode = 'RESTING';
  pushEvent(w, { type: 'motor_off', at: now, levelPct: s.levelPct, stopReason: reason, ranSec });
}

const FAULT_STOP: Record<Exclude<Fault, 'none'>, StopReason> = {
  LINK_LOST: 'link_lost',
  SENSOR: 'sensor',
  MAX_RUN: 'max_run',
  NO_FLOW: 'no_flow',
  POWER: 'none', // raised at boot, the pump is already off
};

function raiseFault(w: SimWorld, fault: Exclude<Fault, 'none'>, now: number): void {
  stopMotor(w, FAULT_STOP[fault], now);
  w.live.mode = 'FAULT';
  w.live.fault = fault;
  pushEvent(w, { type: 'fault_raised', at: now, fault, levelPct: w.live.levelPct });
}

function clearFault(w: SimWorld, now: number): void {
  const fault = w.live.fault;
  w.live.fault = 'none';
  const resting = w.live.restEndsAt != null && w.live.restEndsAt > now;
  w.live.mode = resting ? 'RESTING' : 'IDLE';
  if (!resting) w.live.restEndsAt = null;
  pushEvent(w, { type: 'fault_cleared', at: now, fault, levelPct: w.live.levelPct });
}

function pauseNow(w: SimWorld, now: number): boolean {
  const { day, minute } = istParts(now);
  return isInPauseWindow(w.appliedSchedules, day, minute);
}

// ---------------------------------------------------------------------------
// Tick

/** Advance the simulation to `now`. Safe to call at any rate. */
export function tick(w: SimWorld, now: number): void {
  const h = w.hidden;
  const s = w.live;
  const cfg = w.appliedConfig;

  // Not yet installed / powered: nothing happens until bootAt.
  if (now < h.bootAt) {
    h.lastTickAt = now;
    return;
  }
  if (h.awaitingSetup) {
    // first report after the Wi-Fi setup delay
    h.awaitingSetup = false;
    pushEvent(w, { type: 'device_boot', at: now, levelPct: s.levelPct });
  }

  const dtSec = (Math.max(0, now - h.lastTickAt) / 1000) * w.opts.speed;
  h.lastTickAt = now;

  // 1. Physics
  const rate = s.motorOn ? 1 / SIM.fillSecPerPct : -1 / SIM.drainSecPerPct;
  h.trueLevel = clamp(h.trueLevel + rate * dtSec, 0, 100);

  // 2. Tank Node / sensor
  const wasNodeOnline = s.nodeOnline;
  s.nodeOnline = !h.nodeOffline;
  if (wasNodeOnline && !s.nodeOnline) pushEvent(w, { type: 'node_offline', at: now });
  if (!wasNodeOnline && s.nodeOnline) pushEvent(w, { type: 'node_online', at: now });
  if (s.nodeOnline) {
    if (h.levelUnknown) {
      s.levelPct = null;
      s.distanceCm = null;
    } else {
      s.levelPct = Math.round(h.trueLevel);
      s.distanceCm = Math.round(distanceFromLevel(h.trueLevel, cfg.fullCm, cfg.emptyCm));
    }
    s.nodeBattMv = h.lowBattery ? SIM.lowBattMv : SIM.battMv;
    s.nodeRssi = SIM.nodeRssi;
    s.nodeSnr = SIM.nodeSnr;
    if (h.lowBattery && !h.lowBattReported) {
      h.lowBattReported = true;
      pushEvent(w, { type: 'node_battery_low', at: now, battMv: s.nodeBattMv });
    }
    if (!h.lowBattery) h.lowBattReported = false;
  }

  // Not set up yet (or after a factory reset): live readings only, the pump never runs.
  if (!s.setupDone) {
    s.mode = 'STARTUP_DELAY';
    if (cloudReachable(w)) publish(w, now);
    return;
  }

  // 3. State machine
  switch (s.mode) {
    case 'STARTUP_DELAY':
      if (now - h.bootAt >= SIM.startupDelayMs / w.opts.speed) s.mode = 'IDLE';
      break;
    case 'RUNNING': {
      const ranMin = ((now - (s.motorStartedAt ?? now)) / 60_000) * w.opts.speed;
      if (!s.nodeOnline) raiseFault(w, 'LINK_LOST', now);
      else if (s.levelPct == null) raiseFault(w, 'SENSOR', now);
      else if (s.levelPct >= cfg.stopPct) stopMotor(w, 'tank_full', now);
      else if (ranMin >= cfg.maxRunMin) raiseFault(w, 'MAX_RUN', now);
      break;
    }
    case 'FAULT':
      if (s.fault === 'LINK_LOST' && s.nodeOnline) clearFault(w, now);
      else if (s.fault === 'SENSOR' && s.nodeOnline && s.levelPct != null) clearFault(w, now);
      break;
    case 'RESTING':
      if (s.restEndsAt == null || now >= s.restEndsAt) {
        s.mode = 'IDLE';
        s.restEndsAt = null;
      }
      break;
    case 'IDLE':
      break;
  }

  // 3b. Level-based auto refill (outside pause windows)
  if (
    s.mode === 'IDLE' &&
    cfg.autoRefill &&
    s.nodeOnline &&
    s.levelPct != null &&
    s.levelPct <= cfg.startPct &&
    !pauseNow(w, now)
  ) {
    startMotor(w, 'level_low', now);
  }

  // 3b. Hourly level, like the controller (fw 1.8.0): once per IST hour, in its first 10 minutes
  {
    const p = istParts(now);
    const hh = String(Math.floor(p.minute / 60)).padStart(2, '0');
    const key = `${p.dateKey} ${hh}`;
    if (h.lastLevelHour !== key && p.minute % 60 < 10 && s.levelPct != null && s.setupDone) {
      h.lastLevelHour = key;
      (w.levelLog[p.dateKey] ??= {})[hh] = Math.round(s.levelPct);
      w.versions.events += 1;
    }
  }

  // 4. Schedules (once per IST minute; missed minutes are not run later)
  const epochMinute = Math.floor(now / 60_000);
  if (h.lastScheduleMinute !== epochMinute) {
    h.lastScheduleMinute = epochMinute;
    runSchedules(w, now);
  }

  // 5. Sync with cloud
  if (cloudReachable(w)) publish(w, now);
}

/** Same rules as the controller (firmware schedules.h). */
export const SCHEDULE_GRACE_MIN = 10; // a fill may wait this long for rest / start-up / sensor
export const SCHEDULE_NEAR_FULL_PCT = 5; // skip when the level is this close to Stop

/**
 * Fill schedules, checked once a minute (spec section 9). A due fill starts if it can; it skips
 * at once for a final reason (already running, fault, tank full or nearly full, pause window) and
 * waits up to SCHEDULE_GRACE_MIN minutes for a passing one (rest time, start-up delay, sensor
 * offline, level unknown). Each schedule runs at most once a day; missed fills are not run later.
 */
function runSchedules(w: SimWorld, now: number): void {
  const runs = (w.hidden.scheduleRuns ??= {});
  const s = w.live;
  s.scheduleWait = null; // set again below while a due fill waits (fw 1.8.0)
  const cfg = w.appliedConfig;
  const { minute } = istParts(now);
  for (const sc of w.appliedSchedules) {
    if (sc.type !== 'fill' || !sc.enabled || !sc.time) continue;
    // a fill at 23:55 may still be waiting just after midnight: look at yesterday too
    for (const back of [0, 1]) {
      const late = minute + back * 1440 - hhmmToMinutes(sc.time);
      if (late < 0 || late >= SCHEDULE_GRACE_MIN) continue;
      const { day, dateKey } = istParts(now - back * 86_400_000);
      // keyed by date AND time: a schedule edited to a new time is due again the same day
      const runKey = `${dateKey} ${sc.time}`;
      if (!sc.days.includes(day) || runs[sc.id] === runKey) continue;
      if (!s.setupDone) {
        runs[sc.id] = runKey; // not set up: the pump never runs, nothing to report
        continue;
      }
      let skip: RejectReason | null = null;
      let wait: RejectReason | null = null;
      if (s.motorOn) skip = 'already_running';
      else if (s.mode === 'FAULT') skip = 'fault';
      else if (s.levelPct != null && s.levelPct >= cfg.stopPct - SCHEDULE_NEAR_FULL_PCT) {
        skip = 'tank_full';
      } else if (pauseNow(w, now)) skip = 'pause_window';
      else if (s.mode === 'STARTUP_DELAY') wait = 'startup_delay';
      else if (s.mode === 'RESTING' && s.restEndsAt != null && s.restEndsAt > now) wait = 'resting';
      else if (!s.nodeOnline) wait = 'node_offline';
      else if (s.levelPct == null) wait = 'level_unknown';

      if (!skip && !wait) {
        runs[sc.id] = runKey;
        startMotor(w, 'schedule', now, sc.id);
        continue;
      }
      if (wait && late < SCHEDULE_GRACE_MIN - 1) {
        s.scheduleWait = { scheduleId: sc.id, reason: wait };
        continue; // try again next minute
      }
      runs[sc.id] = runKey;
      pushEvent(w, {
        type: 'schedule_skipped',
        at: now,
        scheduleId: sc.id,
        skipReason: (skip ?? wait) as RejectReason,
        levelPct: s.levelPct,
      });
    }
  }
}

function sameState(a: DeviceState, b: DeviceState): boolean {
  for (const k of Object.keys(a) as (keyof DeviceState)[]) {
    if (k === 'updatedAt') continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/** Push controller state to the cloud: on change, on heartbeat, or when config was just applied. */
function publish(w: SimWorld, now: number): void {
  let force = false;
  if (JSON.stringify(w.appliedConfig) !== JSON.stringify(w.config)) {
    w.appliedConfig = { ...w.config };
    force = true;
  }
  if (JSON.stringify(w.appliedSchedules) !== JSON.stringify(w.schedules)) {
    w.appliedSchedules = w.schedules.map((x) => ({ ...x, days: [...x.days] }));
    force = true;
  }
  w.live.schedulesKey = schedulesKey(w.appliedSchedules); // "saved on the controller" in the app
  if (w.pendingEvents.length) {
    w.events.push(...w.pendingEvents);
    w.pendingEvents = [];
    trimEvents(w);
    w.versions.events += 1;
  }
  if (w.info.fw !== w.live.fw) {
    w.info = { ...w.info, fw: w.live.fw };
    w.versions.info += 1;
  }
  const prev = w.published;
  if (force || !prev || !sameState(prev, w.live) || now - prev.updatedAt >= SIM.heartbeatMs) {
    w.published = { ...w.live, updatedAt: now };
    w.versions.state += 1;
  }
}

// ---------------------------------------------------------------------------
// Commands and writes from the app

/**
 * Apply a command as the controller would. Returns null when the controller can't be reached
 * (device offline) — the caller treats that as a timeout.
 */
export function applyCommand(
  w: SimWorld,
  cmd: CommandName,
  now: number,
  setup?: TankSetup,
): CommandResult | null {
  if (!cloudReachable(w) || now < w.hidden.bootAt) return null;
  tick(w, now);
  const s = w.live;
  let reason: RejectReason | null = null;
  switch (cmd) {
    case 'motor_on':
      reason = motorOnRejection(s, w.appliedConfig, now, pauseNow(w, now));
      if (!reason) startMotor(w, 'manual_app', now);
      break;
    case 'motor_off':
      if (!s.motorOn) reason = 'not_running';
      else stopMotor(w, 'manual', now);
      break;
    case 'reset_fault':
      if (s.mode !== 'FAULT') reason = 'no_fault';
      else if (s.fault === 'LINK_LOST' && w.hidden.nodeOffline) reason = 'fault';
      else if (s.fault === 'SENSOR' && w.hidden.levelUnknown) reason = 'fault';
      else clearFault(w, now);
      break;
    case 'factory_reset':
      factoryReset(w, now);
      break;
    case 'activate': {
      // Same checks and order as the firmware (phone_setup.h commissionTank)
      const v = setup ? validateTankSetup(setup) : null;
      if (s.setupDone) reason = 'already_set_up';
      else if (!s.nodeOnline || s.distanceCm == null) reason = 'no_reading';
      else if (!v?.ok) reason = 'invalid_settings';
      else if (s.distanceCm > v.value.emptyCm + 30) reason = 'invalid_settings';
      else applySetup(w, v.value, now);
      break;
    }
  }
  publish(w, now);
  return reason ? { status: 'rejected', reason } : { status: 'done' };
}

/** The controller saves the tank setup and shares it as its settings (`updatedBy` = itself). */
function applySetup(w: SimWorld, setup: TankSetup, now: number): void {
  const config: DeviceConfig = {
    ...w.config,
    emptyCm: setup.emptyCm,
    fullCm: setup.fullCm,
    startPct: setup.startPct,
    stopPct: setup.stopPct,
    autoRefill: setup.autoRefill,
    maxRunMin: maxRunForFill(setup.fillMin),
    updatedAt: now,
    updatedBy: `device_${w.deviceId}`,
  };
  w.config = config;
  w.appliedConfig = { ...config };
  w.versions.config += 1;
  w.live.setupDone = true;
  w.live.mode = 'RESTING';
  w.live.restEndsAt = now + restMs(w);
}

export function writeConfig(w: SimWorld, config: DeviceConfig): void {
  w.config = { ...config };
  w.versions.config += 1;
}

export function writeSchedules(w: SimWorld, schedules: Schedule[]): void {
  w.schedules = schedules.map((x) => ({ ...x, days: [...x.days] }));
  w.versions.schedules += 1;
}

export function clearEvents(w: SimWorld): void {
  w.events = [];
  w.pendingEvents = [];
  w.versions.events += 1;
}

export function writeInfo(w: SimWorld, patch: DeviceInfoPatch): void {
  w.info = { ...w.info, ...patch };
  w.versions.info += 1;
}

// ---------------------------------------------------------------------------
// Debug controls (section 13 hidden menu)

export type DebugFlag = 'deviceOffline' | 'nodeOffline' | 'levelUnknown' | 'lowBattery';

export function setDebugFlag(w: SimWorld, flag: DebugFlag, value: boolean, now: number): void {
  tick(w, now);
  w.hidden[flag] = value;
  tick(w, now);
}

/** Force a fault right now, regardless of motor state. */
export function forceFault(w: SimWorld, fault: Exclude<Fault, 'none'>, now: number): void {
  tick(w, now);
  if (fault === 'LINK_LOST') w.hidden.nodeOffline = true;
  if (fault === 'SENSOR') w.hidden.levelUnknown = true;
  if (w.live.mode !== 'FAULT') raiseFault(w, fault, now);
  tick(w, now);
}

export function setLevel(w: SimWorld, pct: number, now: number): void {
  tick(w, now);
  w.hidden.trueLevel = clamp(pct, 0, 100);
  tick(w, now);
}

/** Simulate a power cut and restore: motor off, STARTUP_DELAY, device_boot event. */
export function reboot(w: SimWorld, now: number): void {
  tick(w, now);
  const s = w.live;
  s.motorOn = false;
  s.motorStartedAt = null;
  s.restEndsAt = null;
  s.fault = 'none';
  s.mode = 'STARTUP_DELAY';
  w.hidden.bootAt = now;
  pushEvent(w, { type: 'device_boot', at: now, levelPct: s.levelPct });
  tick(w, now);
}

/** Controller `factory` reset: settings back to defaults, the tank must be set up again. */
export function factoryReset(w: SimWorld, now: number): void {
  tick(w, now);
  if (w.live.motorOn) stopMotor(w, 'manual', now);
  w.live.fault = 'none';
  w.live.restEndsAt = null;
  w.live.setupDone = false;
  w.live.mode = 'STARTUP_DELAY';
  tick(w, now);
}

export function isInFault(w: SimWorld): boolean {
  return w.live.mode === 'FAULT';
}

// ---------------------------------------------------------------------------
// Demo history (so the History tab has something to show on first launch)

/** % of the tank a typical household uses in each IST hour (mornings and evenings are busy). */
const DEMO_DRAIN = [
  0.4, 0.3, 0.3, 0.3, 0.5, 2, 5, 7, 6, 4, 3, 2.5, 3, 2.5, 2, 2, 3, 4, 5, 4, 3, 2, 1, 0.6,
];

/** Seven days of hourly levels up to now: the tank drains by DEMO_DRAIN and refills below 30 %. */
function seedLevelLog(w: SimWorld, now: number): void {
  let level = 95;
  for (let t = addDays(istStartOfDay(now), -7); t <= now; t += 3_600_000) {
    const p = istParts(t);
    const hour = Math.floor(p.minute / 60);
    (w.levelLog[p.dateKey] ??= {})[String(hour).padStart(2, '0')] = Math.round(level);
    level -= (DEMO_DRAIN[hour] ?? 2) * (0.85 + rand(Math.floor(t / 3_600_000)) * 0.3);
    if (level < 30) level = 95; // auto refill
  }
}

/** Deterministic pseudo-random in [0,1) from an integer seed. */
function rand(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

export function seedHistory(w: SimWorld, now: number, fillScheduleId?: string): void {
  const today = istStartOfDay(now);
  const out: Omit<DeviceEvent, 'id'>[] = [];
  // 40 days, so the Usage screen's month view and its comparison have data
  for (let d = 40; d >= 1; d--) {
    const dayStart = addDays(today, -d);
    // 6:00 AM scheduled fill (skipped on Sunday-ish day 3 because tank was full)
    const sixAm = dayStart + 6 * 3_600_000;
    if (d === 3) {
      out.push({
        type: 'schedule_skipped',
        at: sixAm,
        scheduleId: fillScheduleId,
        skipReason: 'tank_full',
        levelPct: 96,
      });
    } else {
      const lvl = 25 + Math.round(rand(d) * 20);
      const ranSec = Math.round((95 - lvl) * 12 + rand(d + 10) * 60);
      out.push({
        type: 'motor_on',
        at: sixAm,
        startReason: 'schedule',
        scheduleId: fillScheduleId,
        levelPct: lvl,
      });
      out.push({
        type: 'motor_off',
        at: sixAm + ranSec * 1000,
        stopReason: 'tank_full',
        ranSec,
        levelPct: 95,
      });
    }
    // afternoon level-based refill (some days the house uses less and it is not needed)
    if (rand(d + 40) > 0.25) {
      const pm = dayStart + (14 + Math.round(rand(d + 20) * 4)) * 3_600_000;
      const from = 26 + Math.round(rand(d + 50) * 14);
      const ranPm = Math.round((95 - from) * 11 + rand(d + 30) * 120);
      out.push({ type: 'motor_on', at: pm, startReason: 'level_low', levelPct: from });
      out.push({
        type: 'motor_off',
        at: pm + ranPm * 1000,
        stopReason: 'tank_full',
        ranSec: ranPm,
        levelPct: 95,
      });
    }
    if (d === 4) {
      const t = dayStart + 19 * 3_600_000;
      out.push({ type: 'node_offline', at: t });
      out.push({ type: 'node_online', at: t + 7 * 60_000 });
    }
    if (d === 2) {
      out.push({ type: 'device_boot', at: dayStart + 11 * 3_600_000, levelPct: 61 });
      out.push({ type: 'node_battery_low', at: dayStart + 21 * 3_600_000, battMv: 3120 });
    }
  }
  // Insight alerts (fw 1.8.0) so History shows what they look like
  out.push({
    type: 'pump_slow',
    at: addDays(today, -1) + 15 * 3_600_000,
    levelPct: 95,
    slowerPct: 24,
  });
  out.push({
    type: 'leak_suspected',
    at: addDays(today, -2) + 5 * 3_600_000,
    levelPct: 71,
    dropPct: 4,
  });
  out.sort((a, b) => a.at - b.at);
  seedLevelLog(w, now);
  const seeded: DeviceEvent[] = out.map((e, i) => ({ id: `seed-${i}`, ...e }));
  w.events = [...seeded, ...w.events];
  w.versions.events += 1;
}
