// "Enough water until about 6:40 pm": learned from the controller's hourly levels (fw 1.8.0+).
//
// For every pair of hourly levels (hour h → h + 1) where the tank did not rise (no fill in
// between), the fall is the water used in that hour of the day. Averaged over the last 7 days, this
// gives a use rate for each of the 24 hours (mornings and evenings are faster than nights). From the
// level now, the forecast steps forward hour by hour with those rates until the Start line.
import type { LevelLog } from '@/types/aquasense';
import { addDays, istParts, istStartOfDay } from './time';

/** A rise bigger than this between two hours means the pump ran: not a use sample. */
const FILL_RISE_PCT = 0.5;
/** Learn only once there are this many days with readings and this many use samples. */
export const FORECAST_MIN_DAYS = 3;
const FORECAST_MIN_SAMPLES = 36;
/** Look ahead at most this far. */
export const FORECAST_MAX_HOURS = 48;

const hh = (h: number) => String(h).padStart(2, '0');

/**
 * Average % used in each IST hour of the day (index 0 = midnight–1 am) over the last `days` days,
 * or null while there is too little data. Hours without their own samples use the day's average.
 */
export function hourlyUseRates(log: LevelLog, now: number, days = 7): number[] | null {
  const samples: number[][] = Array.from({ length: 24 }, () => []);
  const today = istStartOfDay(now);
  let daysWithData = 0;
  for (let d = days; d >= 0; d--) {
    const day = addDays(today, -d);
    const key = istParts(day).dateKey;
    const levels = log[key];
    if (!levels || Object.keys(levels).length === 0) continue;
    daysWithData++;
    const nextLevels = log[istParts(addDays(day, 1)).dateKey];
    for (let h = 0; h < 24; h++) {
      const a = levels[hh(h)];
      const b = h < 23 ? levels[hh(h + 1)] : nextLevels?.['00'];
      if (a == null || b == null || b > a + FILL_RISE_PCT) continue;
      samples[h]!.push(Math.max(0, a - b));
    }
  }
  const all = samples.flat();
  if (daysWithData < FORECAST_MIN_DAYS || all.length < FORECAST_MIN_SAMPLES) return null;
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const overall = mean(all);
  return samples.map((xs) => (xs.length >= 2 ? mean(xs) : overall));
}

export interface Forecast {
  /** When the level is expected to reach `targetPct` (rounded to 10 minutes). */
  at: number;
  /** More than a day away: show "enough for more than a day" instead of a time. */
  overADay: boolean;
}

/**
 * When will `levelPct` fall to `targetPct` (the Start line) at the learned hourly rates?
 * null: not enough data yet, already at or below the target, or no use at all.
 */
export function forecastLevelTime(
  rates: number[] | null,
  levelPct: number,
  targetPct: number,
  now: number,
): Forecast | null {
  if (!rates || levelPct <= targetPct || rates.every((r) => r <= 0)) return null;
  let level = levelPct;
  let t = now;
  const end = now + FORECAST_MAX_HOURS * 3_600_000;
  while (t < end) {
    const { minute } = istParts(t);
    const hour = Math.floor(minute / 60);
    const rate = rates[hour] ?? 0; // % per hour
    const left = 60 - (minute % 60) - (t % 60_000) / 60_000; // minutes left in this hour
    const use = (rate * left) / 60;
    if (rate > 0 && level - use <= targetPct) {
      const at = t + ((level - targetPct) / rate) * 3_600_000;
      const rounded = Math.round(at / 600_000) * 600_000;
      return { at: rounded, overADay: rounded - now > 24 * 3_600_000 };
    }
    level -= use;
    t += left * 60_000;
  }
  return { at: end, overADay: true };
}
