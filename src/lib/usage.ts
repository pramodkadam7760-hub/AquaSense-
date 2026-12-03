// Water used and pump electricity, worked out from the controller's pump runs (motor_on and
// motor_off events carry the level at that moment; motor_off carries the run time).
//
// Water: each fill puts (stop level − start level) × tank size into the tank. Over a few days
// the water filled is the water used, so this is the customer's "water used". It is "about":
// the sensor measures in %, and water used while the pump runs is not counted.
// Electricity: pump hours × pump watts, at the customer's price per unit (kWh). Days are IST.
import type { DeviceEvent } from '@/types/aquasense';
import { historyItems, type FillItem } from './history';
import { addDays, istParts, istStartOfDay } from './time';

export interface UsageDay {
  dateKey: string;
  dayStart: number;
  /** Litres the pump put in (rounded). */
  litres: number;
  runSec: number;
  fills: number;
}

export interface PumpCostSettings {
  pumpWatts?: number | null;
  /** Price of one unit (kWh) in paise. */
  pricePaise?: number | null;
}

/** Litres one fill put in, or null when its start level is unknown. */
export function fillLitres(fill: FillItem, tankLitres: number): number | null {
  if (fill.fromPct == null || fill.toPct == null) return null;
  return (Math.max(0, fill.toPct - fill.fromPct) / 100) * tankLitres;
}

/**
 * The last `days` IST days, oldest first. A fill counts on the day it finished (like the
 * History tab); a pump that is still running is counted once it stops.
 */
export function usageByDay(
  events: DeviceEvent[],
  now: number,
  days: number,
  tankLitres: number,
): UsageDay[] {
  const today = istStartOfDay(now);
  const out: UsageDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const dayStart = addDays(today, -i);
    out.push({ dateKey: istParts(dayStart).dateKey, dayStart, litres: 0, runSec: 0, fills: 0 });
  }
  const byKey = new Map(out.map((d) => [d.dateKey, d]));
  for (const item of historyItems(events)) {
    if (item.kind !== 'fill' || item.endAt == null) continue;
    const bucket = byKey.get(istParts(item.endAt).dateKey);
    if (!bucket) continue;
    bucket.litres += fillLitres(item, tankLitres) ?? 0;
    bucket.runSec += item.ranSec ?? 0;
    bucket.fills += 1;
  }
  for (const d of out) d.litres = Math.round(d.litres);
  return out;
}

/** Units (kWh) a pump of `watts` uses in `runSec`. */
export function energyKwh(runSec: number, watts: number): number {
  return (runSec / 3600) * (watts / 1000);
}

/** Electricity cost in rupees, or null until the pump size and price are set. */
export function costRupees(runSec: number, pump: PumpCostSettings): number | null {
  if (!pump.pumpWatts || pump.pricePaise == null) return null;
  return (energyKwh(runSec, pump.pumpWatts) * pump.pricePaise) / 100;
}

export interface UsageSummary {
  litres: number;
  runSec: number;
  fills: number;
  /** null until the pump size is set. */
  kwh: number | null;
  /** null until the pump size and price are set. */
  rupees: number | null;
  /** Average over the days the tank has been in use in this period. */
  avgLitresPerDay: number;
  /** Water used compared with the period before (+12 = 12 % more), or null when unknown. */
  changePct: number | null;
}

const total = (days: UsageDay[], k: 'litres' | 'runSec' | 'fills') =>
  days.reduce((s, d) => s + d[k], 0);

/**
 * Totals for `days` (oldest first), compared with `previous` (the same number of days just
 * before). A new tank is averaged from its first fill, and it is only compared once the
 * previous period has fills on at least half of its days.
 */
export function summarize(
  days: UsageDay[],
  previous: UsageDay[],
  pump: PumpCostSettings,
): UsageSummary {
  const litres = total(days, 'litres');
  const runSec = total(days, 'runSec');
  const fills = total(days, 'fills');
  const prevActive = previous.filter((d) => d.fills > 0).length;
  const firstActive = days.findIndex((d) => d.fills > 0);
  const daysInUse = prevActive > 0 ? days.length : firstActive < 0 ? 0 : days.length - firstActive;
  const prevLitres = total(previous, 'litres');
  const comparable = previous.length > 0 && prevActive >= previous.length / 2 && prevLitres > 0;
  return {
    litres,
    runSec,
    fills,
    kwh: pump.pumpWatts ? energyKwh(runSec, pump.pumpWatts) : null,
    rupees: costRupees(runSec, pump),
    avgLitresPerDay: daysInUse ? Math.round(litres / daysInUse) : 0,
    changePct: comparable ? Math.round(((litres - prevLitres) / prevLitres) * 100) : null,
  };
}

/** Usage for the last `days` days and the comparison with the `days` before them. */
export function usagePeriod(
  events: DeviceEvent[],
  now: number,
  days: number,
  tankLitres: number,
  pump: PumpCostSettings,
): { days: UsageDay[]; summary: UsageSummary } {
  const all = usageByDay(events, now, days * 2, tankLitres);
  const current = all.slice(days);
  return { days: current, summary: summarize(current, all.slice(0, days), pump) };
}

/** Typical electrical input of Indian domestic pumps by size (what the meter sees). */
export const PUMP_PRESETS = [
  { hp: '0.5', watts: 450 },
  { hp: '1', watts: 900 },
  { hp: '1.5', watts: 1300 },
  { hp: '2', watts: 1700 },
] as const;

export const DEFAULT_PRICE_PAISE = 700; // ₹7 per unit

/** "1,250 L", "12.5 kL" for big numbers. */
export function formatLitres(litres: number): string {
  if (litres >= 100_000) return `${(litres / 1000).toFixed(0)} kL`;
  return `${Math.round(litres).toLocaleString('en-IN')} L`;
}

/** "₹21", "₹4.50" under ₹10, "₹0". */
export function formatRupees(rupees: number): string {
  if (rupees > 0 && rupees < 10) return `₹${rupees.toFixed(2)}`;
  return `₹${Math.round(rupees).toLocaleString('en-IN')}`;
}

/** Price per unit: "₹7", "₹7.50". */
export function formatPrice(paise: number): string {
  return `₹${paise % 100 === 0 ? paise / 100 : (paise / 100).toFixed(2)}`;
}

/** Units with one decimal (kWh). */
export function formatUnits(kwh: number): string {
  return kwh < 10 ? kwh.toFixed(1) : String(Math.round(kwh));
}
