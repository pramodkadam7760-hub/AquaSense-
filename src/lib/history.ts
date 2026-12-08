// History aggregation (Y1, Y3). Days are IST calendar days.
import type { DeviceEvent, StartReason, StopReason } from '@/types/aquasense';
import { addDays, istParts, istStartOfDay } from './time';

export interface DayRun {
  dateKey: string;
  dayStart: number;
  runMin: number;
  fills: number;
}

/** Last `days` IST days (oldest first) with total motor run minutes, from motor_off events. */
export function runMinutesByDay(events: DeviceEvent[], now: number, days = 7): DayRun[] {
  const today = istStartOfDay(now);
  const out: DayRun[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const dayStart = addDays(today, -i);
    out.push({ dateKey: istParts(dayStart).dateKey, dayStart, runMin: 0, fills: 0 });
  }
  const byKey = new Map(out.map((d) => [d.dateKey, d]));
  for (const e of events) {
    if (e.type !== 'motor_off') continue;
    const bucket = byKey.get(istParts(e.at).dateKey);
    if (!bucket) continue;
    bucket.runMin += (e.ranSec ?? 0) / 60;
    bucket.fills += 1;
  }
  for (const d of out) d.runMin = Math.round(d.runMin);
  return out;
}

export interface WeekSummary {
  fills: number;
  totalRunMin: number;
  avgRunMin: number;
}

/** Y3 summary over the last 7 IST days. A "fill" is a completed motor run (motor_off). */
export function weekSummary(events: DeviceEvent[], now: number): WeekSummary {
  const since = addDays(istStartOfDay(now), -6);
  let fills = 0;
  let sec = 0;
  for (const e of events) {
    if (e.type !== 'motor_off' || e.at < since) continue;
    fills += 1;
    sec += e.ranSec ?? 0;
  }
  const totalRunMin = Math.round(sec / 60);
  return { fills, totalRunMin, avgRunMin: fills ? Math.round(sec / 60 / fills) : 0 };
}

// ---------------------------------------------------------------------------
// History list items: one row per fill (motor_on + its motor_off), other events as alerts.

export interface FillItem {
  kind: 'fill';
  id: string;
  startAt: number;
  /** null while the pump is still running. */
  endAt: number | null;
  fromPct: number | null;
  toPct: number | null;
  ranSec: number | null;
  startReason: StartReason | null;
  stopReason: StopReason | null;
}

export interface AlertItem {
  kind: 'alert';
  id: string;
  at: number;
  event: DeviceEvent;
}

export type HistoryItem = FillItem | AlertItem;

/** When an item happened (fills: when they started). */
export const itemAt = (i: HistoryItem): number => (i.kind === 'fill' ? i.startAt : i.at);

/**
 * Pair each motor_on with the motor_off that follows it. A motor_off without a start in the
 * list (the start fell outside the latest 200 events) still becomes a fill. Newest first.
 */
export function historyItems(events: DeviceEvent[]): HistoryItem[] {
  const ordered = [...events].sort((a, b) => a.at - b.at);
  const out: HistoryItem[] = [];
  let open: DeviceEvent | null = null;
  const fill = (on: DeviceEvent | null, off: DeviceEvent | null): FillItem => {
    const ran = off?.ranSec ?? null;
    const startAt = on?.at ?? (off ? off.at - (ran ?? 0) * 1000 : 0);
    return {
      kind: 'fill',
      id: (on ?? off)?.id ?? String(startAt),
      startAt,
      endAt: off?.at ?? null,
      fromPct: on?.levelPct ?? null,
      toPct: off?.levelPct ?? null,
      ranSec: ran,
      startReason: on?.startReason ?? null,
      stopReason: off?.stopReason ?? null,
    };
  };
  for (const e of ordered) {
    if (e.type === 'motor_on') {
      if (open) out.push(fill(open, null)); // a start with no stop: keep it, never drop data
      open = e;
    } else if (e.type === 'motor_off') {
      out.push(fill(open, e));
      open = null;
    } else {
      out.push({ kind: 'alert', id: e.id, at: e.at, event: e });
    }
  }
  if (open) out.push(fill(open, null));
  return out.sort((a, b) => itemAt(b) - itemAt(a));
}

/** Group items (newest first) by IST date key, preserving order. */
export function groupItemsByDay(
  items: HistoryItem[],
): { dateKey: string; at: number; items: HistoryItem[] }[] {
  const groups: { dateKey: string; at: number; items: HistoryItem[] }[] = [];
  for (const i of items) {
    const at = itemAt(i);
    const key = istParts(at).dateKey;
    const last = groups[groups.length - 1];
    if (last && last.dateKey === key) last.items.push(i);
    else groups.push({ dateKey: key, at, items: [i] });
  }
  return groups;
}

export interface LevelPoint {
  at: number;
  pct: number;
}

/**
 * Tank level readings for one IST day, oldest first: combines pump events (start/stop carry the
 * exact level at that moment), hourly `/levels` readings (for drawdown curves and zero-fill days),
 * and the live level at `now` for today.
 */
export function levelPointsForDay(
  events: DeviceEvent[],
  dayStart: number,
  now: number,
  liveLevel: number | null,
  dayHours?: Record<number, number>,
): LevelPoint[] {
  const dayEnd = addDays(dayStart, 1);
  const eventPts: LevelPoint[] = events
    .filter((e) => e.at >= dayStart && e.at < dayEnd && e.levelPct != null)
    .map((e) => ({ at: e.at, pct: e.levelPct as number }));
  const pts: LevelPoint[] = [...eventPts];

  if (dayHours) {
    const HOUR_MS = 3_600_000;
    const DEDUP_MS = 10 * 60_000;
    for (const [hStr, pct] of Object.entries(dayHours)) {
      const h = Number(hStr);
      if (!Number.isInteger(h) || h < 0 || h > 23) continue;
      if (typeof pct !== 'number' || !Number.isFinite(pct)) continue;
      const at = dayStart + h * HOUR_MS;
      if (at >= dayEnd || at > now) continue;
      if (eventPts.some((e) => Math.abs(e.at - at) <= DEDUP_MS)) continue;
      pts.push({ at, pct });
    }
  }

  pts.sort((a, b) => a.at - b.at);
  if (liveLevel != null && now >= dayStart && now < dayEnd) pts.push({ at: now, pct: liveLevel });
  return pts;
}
