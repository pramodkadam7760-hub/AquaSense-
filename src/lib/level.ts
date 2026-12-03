// Derived values and motor-button logic (spec sections 7.3 H4/H5 and 11).
// The client-side start check is for UX only — the controller makes the final decision.
import type { DeviceConfig, DeviceState, Fault, RejectReason } from '@/types/aquasense';

export const OFFLINE_AFTER_MS = 180_000;
export const BATTERY_EMPTY_MV = 3000;
export const BATTERY_FULL_MV = 3600;

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** litres = round(levelPct / 100 * tankLitres) */
export function litres(levelPct: number, tankLitres: number): number {
  return Math.round((levelPct / 100) * tankLitres);
}

/** batteryPct = clamp((battMv - 3000) / 600 * 100, 0, 100) */
export function batteryPct(battMv: number): number {
  return Math.round(clamp(((battMv - BATTERY_EMPTY_MV) / 600) * 100, 0, 100));
}

/** isOffline = now - state.updatedAt > 180000. No state at all counts as offline. */
export function isOffline(state: DeviceState | null, now: number): boolean {
  if (!state) return true;
  return now - state.updatedAt > OFFLINE_AFTER_MS;
}

/** Level % from a raw sensor distance (same formula the controller uses). */
export function levelFromDistance(distanceCm: number, fullCm: number, emptyCm: number): number {
  return clamp(((emptyCm - distanceCm) / (emptyCm - fullCm)) * 100, 0, 100);
}

export function distanceFromLevel(levelPct: number, fullCm: number, emptyCm: number): number {
  return emptyCm - (levelPct / 100) * (emptyCm - fullCm);
}

/** 0..4 signal bars for the Tank Node LoRa link. */
export function loraBars(rssi: number | null): number {
  if (rssi == null) return 0;
  if (rssi > -90) return 4;
  if (rssi > -100) return 3;
  if (rssi > -110) return 2;
  if (rssi > -120) return 1;
  return 0;
}

/** 0..4 signal bars for the controller Wi-Fi link. */
export function wifiBars(rssi: number | null): number {
  if (rssi == null) return 0;
  if (rssi > -55) return 4;
  if (rssi > -67) return 3;
  if (rssi > -75) return 2;
  if (rssi > -85) return 1;
  return 0;
}

/**
 * Input/output ranges for the water colour: red below start, amber between, teal at stop.
 * Used with reanimated `interpolateColor` for a smooth blend around each threshold.
 */
export function levelColorRange(startPct: number, stopPct: number): number[] {
  const blend = 5;
  return [startPct - blend, startPct + blend, stopPct - blend, stopPct];
}

export type LevelBand = 'low' | 'mid' | 'full';
export function levelBand(levelPct: number, startPct: number, stopPct: number): LevelBand {
  if (levelPct >= stopPct) return 'full';
  if (levelPct < startPct) return 'low';
  return 'mid';
}

// ---------------------------------------------------------------------------
// Motor button (H4)

export type StartBlock =
  | { kind: 'offline' }
  | { kind: 'startup' }
  | { kind: 'fault'; fault: Fault }
  | { kind: 'node_offline' }
  | { kind: 'level_unknown' }
  | { kind: 'tank_full' }
  | { kind: 'resting'; remainingSec: number };

/** Faults that stay until someone resets them (the others clear by themselves). */
const LATCHED_FAULTS: readonly Fault[] = ['MAX_RUN', 'NO_FLOW', 'POWER'];

export type MotorAction =
  | { action: 'stop' }
  | { action: 'start' }
  | { action: 'reset_fault' }
  | { action: 'blocked'; block: StartBlock };

/**
 * What the big motor button should do, checked in the exact order of H4.
 * `motorOn` always gives Stop; a latched fault (MAX_RUN, NO_FLOW, POWER) gives Reset.
 */
export function motorAction(
  state: DeviceState | null,
  config: DeviceConfig | null,
  now: number,
): MotorAction {
  if (state?.motorOn) return { action: 'stop' };
  if (!state || isOffline(state, now)) return { action: 'blocked', block: { kind: 'offline' } };
  if (state.mode === 'STARTUP_DELAY') return { action: 'blocked', block: { kind: 'startup' } };
  if (state.mode === 'FAULT') {
    if (LATCHED_FAULTS.includes(state.fault)) return { action: 'reset_fault' };
    return { action: 'blocked', block: { kind: 'fault', fault: state.fault } };
  }
  if (!state.nodeOnline) return { action: 'blocked', block: { kind: 'node_offline' } };
  if (state.levelPct == null) return { action: 'blocked', block: { kind: 'level_unknown' } };
  if (config && state.levelPct >= config.stopPct) {
    return { action: 'blocked', block: { kind: 'tank_full' } };
  }
  if (state.mode === 'RESTING' && state.restEndsAt != null && state.restEndsAt > now) {
    return {
      action: 'blocked',
      block: { kind: 'resting', remainingSec: (state.restEndsAt - now) / 1000 },
    };
  }
  return { action: 'start' };
}

/**
 * Controller-side rejection for `motor_on` (same order as H4, plus checks only the
 * controller can make). Shared by the mock and the fake controller tool.
 */
export function motorOnRejection(
  state: DeviceState,
  config: DeviceConfig,
  now: number,
  inPauseWindow: boolean,
): RejectReason | null {
  if (state.motorOn) return 'already_running';
  if (state.mode === 'STARTUP_DELAY') return 'startup_delay';
  if (state.mode === 'FAULT') return 'fault';
  if (!state.nodeOnline) return 'node_offline';
  if (state.levelPct == null) return 'level_unknown';
  if (state.levelPct >= config.stopPct) return 'tank_full';
  if (state.mode === 'RESTING' && state.restEndsAt != null && state.restEndsAt > now) {
    return 'resting';
  }
  if (inPauseWindow) return 'pause_window';
  return null;
}

// ---------------------------------------------------------------------------
// Water colour (section 8): red below start, amber between, teal at/above stop,
// blended smoothly over ±5 % around each threshold.

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const k = clamp(t, 0, 1);
  const c = ca.map((v, i) => Math.round(v + ((cb[i] ?? v) - v) * k));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function levelColor(
  levelPct: number,
  startPct: number,
  stopPct: number,
  c: { low: string; mid: string; full: string },
): string {
  const [a, b, d, e] = levelColorRange(startPct, stopPct) as [number, number, number, number];
  if (levelPct <= a) return c.low;
  if (levelPct < b) return mixHex(c.low, c.mid, (levelPct - a) / (b - a));
  if (levelPct <= d) return c.mid;
  if (levelPct < e) return mixHex(c.mid, c.full, (levelPct - d) / (e - d));
  return c.full;
}
