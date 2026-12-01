// Time helpers. All stored timestamps are epoch ms (UTC); everything shown or
// scheduled uses India Standard Time (Asia/Kolkata, UTC+5:30, no DST).
import { TZDate } from '@date-fns/tz';
import { format } from 'date-fns';

export const IST_TZ = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface IstParts {
  /** 1 = Monday ... 7 = Sunday */
  day: number;
  /** minutes since IST midnight, 0..1439 */
  minute: number;
  /** 'yyyy-MM-dd' in IST */
  dateKey: string;
}

/** Day of week, minute-of-day and date key in IST. Pure arithmetic, no device timezone involved. */
export function istParts(ms: number): IstParts {
  const shifted = new Date(ms + IST_OFFSET_MS);
  const jsDay = shifted.getUTCDay(); // 0 = Sunday
  const day = jsDay === 0 ? 7 : jsDay;
  const minute = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return { day, minute, dateKey: `${y}-${m}-${d}` };
}

/** Epoch ms of IST midnight for the day containing `ms`. */
export function istStartOfDay(ms: number): number {
  const shifted = ms + IST_OFFSET_MS;
  return shifted - (((shifted % DAY_MS) + DAY_MS) % DAY_MS) - IST_OFFSET_MS;
}

export function addDays(ms: number, days: number): number {
  return ms + days * DAY_MS;
}

/** 'HH:mm' -> minutes since midnight. Assumes a valid string. */
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
}

export function minutesToHhmm(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** '06:00' -> '6:00 AM' */
export function hhmmTo12h(hhmm: string): string {
  const mins = hhmmToMinutes(hhmm);
  const h24 = Math.floor(mins / 60);
  const mm = String(mins % 60).padStart(2, '0');
  const suffix = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mm} ${suffix}`;
}

/** Epoch ms -> '4:32 PM' in IST */
export function formatTimeIst(ms: number): string {
  return format(new TZDate(ms, IST_TZ), 'h:mm a');
}

/** Epoch ms -> 'Wed, 26 Nov' in IST */
export function formatDayIst(ms: number, language = 'en'): string {
  if (language !== 'en') {
    return new Intl.DateTimeFormat(language, {
      timeZone: IST_TZ,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(ms);
  }
  return format(new TZDate(ms, IST_TZ), 'EEE, d MMM');
}

/** Epoch ms -> '26 Nov 2026, 4:32 PM' in IST */
export function formatDateTimeIst(ms: number, language = 'en'): string {
  if (language !== 'en') {
    return new Intl.DateTimeFormat(language, {
      timeZone: IST_TZ,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(ms);
  }
  return format(new TZDate(ms, IST_TZ), 'd MMM yyyy, h:mm a');
}

/** 135 -> '2:15' (m:ss) */
export function formatCountdown(totalSec: number): string {
  const s = Math.max(0, Math.ceil(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
