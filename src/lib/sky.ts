// Where the sun (day) or moon (night) sits on the little sky above the tank (spec 8C).
// India time: the sun is up from 05:00 to 19:00 so it always matches the sky colours (morning,
// day, evening); the moon crosses the same arc during the night. Pure functions, unit-tested.
import type { DayPart } from '@/theme';
import { istParts } from './time';

export const SUNRISE_MIN = 5 * 60;
export const SUNSET_MIN = 19 * 60;
const DAY_MIN = 24 * 60;

/**
 * Part of the day in India time: 5–10 morning, 10–17 day, 17–19 evening, else night.
 * Night starts exactly at sunset and ends at sunrise, so the sun is never drawn on a night sky
 * and the moon never on a day sky.
 */
export function dayPart(now: number): DayPart {
  const m = istParts(now).minute;
  if (m < SUNRISE_MIN || m >= SUNSET_MIN) return 'night';
  if (m < 10 * 60) return 'morning';
  if (m < 17 * 60) return 'day';
  return 'evening';
}

export interface SkyBody {
  kind: 'sun' | 'moon';
  /** 0 = rising on the left, 0.5 = highest, 1 = setting on the right. */
  t: number;
}

export function skyBody(now: number): SkyBody {
  const m = istParts(now).minute;
  if (m >= SUNRISE_MIN && m < SUNSET_MIN) {
    return { kind: 'sun', t: (m - SUNRISE_MIN) / (SUNSET_MIN - SUNRISE_MIN) };
  }
  const nightLen = DAY_MIN - (SUNSET_MIN - SUNRISE_MIN);
  const sinceSunset = (m - SUNSET_MIN + DAY_MIN) % DAY_MIN;
  return { kind: 'moon', t: sinceSunset / nightLen };
}

/** The box the sun/moon centre stays inside (already kept clear of the tank and the chips). */
export interface ArcBox {
  left: number;
  right: number;
  /** y of the highest point (noon) */
  top: number;
  /** y at sunrise / sunset */
  bottom: number;
}

/** Point on the arc for t in 0..1: a parabola from bottom-left, up to top-centre, to bottom-right. */
export function arcPoint(t: number, box: ArcBox): { x: number; y: number } {
  const c = Math.min(1, Math.max(0, t));
  const lift = 1 - (2 * c - 1) ** 2;
  return { x: box.left + (box.right - box.left) * c, y: box.bottom - (box.bottom - box.top) * lift };
}

/** SVG path of the whole arc (the faint dotted track). */
export function arcPath(box: ArcBox, steps = 32): string {
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const p = arcPoint(i / steps, box);
    d += `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
  }
  return d.trim();
}
