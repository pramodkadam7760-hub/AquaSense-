// Human summaries for schedules (S1): "Fill at 6:00 AM · Mon–Sat".
import type { TFunction } from 'i18next';

import type { Schedule, ScheduleInput } from '@/types/aquasense';
import { hhmmTo12h, hhmmToMinutes, istParts, minutesToHhmm } from './time';
import { isInPauseWindow } from './validation';

export type Translate = TFunction;

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export function dayShort(t: Translate, day: number): string {
  return t(`days.${DAY_KEYS[day - 1] ?? 'mon'}`);
}

export function dayCompact(t: Translate, day: number): string {
  return t(`days.compact.${DAY_KEYS[day - 1] ?? 'mon'}`);
}

export function daysSummary(t: Translate, days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 7) return t('days.everyDay');
  if (sorted.join() === '1,2,3,4,5') return t('days.weekdays');
  if (sorted.join() === '6,7') return t('days.weekends');
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const contiguous =
    sorted.length >= 3 && first != null && last != null && last - first === sorted.length - 1;
  if (contiguous && first != null && last != null) {
    return `${dayShort(t, first)}–${dayShort(t, last)}`;
  }
  return sorted.map((d) => dayShort(t, d)).join(', ');
}

export function scheduleSummary(t: Translate, s: ScheduleInput): string {
  const days = daysSummary(t, s.days);
  if (s.type === 'fill') {
    return t('schedule.summaryFill', { time: s.time ? hhmmTo12h(s.time) : '--', days });
  }
  return t('schedule.summaryPause', {
    from: s.from ? hhmmTo12h(s.from) : '--',
    to: s.to ? hhmmTo12h(s.to) : '--',
    days,
  });
}

/**
 * Minutes from `now` until the next enabled fill that is not inside a quiet (pause) window,
 * looking up to one week ahead. Null when there is no such fill.
 */
export function minutesToNextFill(schedules: Schedule[], now: number): number | null {
  const { day, minute } = istParts(now);
  let best: number | null = null;
  for (const s of schedules) {
    if (s.type !== 'fill' || !s.enabled || !s.time) continue;
    const m = hhmmToMinutes(s.time);
    for (let k = 0; k <= 7; k++) {
      const d = ((day - 1 + k) % 7) + 1;
      if (!s.days.includes(d)) continue;
      const delta = k * 1440 + m - minute;
      if (delta <= 0 || isInPauseWindow(schedules, d, m)) continue;
      if (best == null || delta < best) best = delta;
      break;
    }
  }
  return best;
}

export interface NextFill {
  /** Minutes from now. */
  inMin: number;
  /** Clock time, e.g. "6:00 AM". */
  time: string;
  /** 0 = today, 1 = tomorrow, … */
  dayOffset: number;
  /** "in 45 min" / "in 7 h 7 min" / "Tomorrow" / weekday. */
  when: string;
}

/** The next fill as a clock time plus a short "when" line, or null when none is set. */
export function nextFill(t: Translate, schedules: Schedule[], now: number): NextFill | null {
  const next = minutesToNextFill(schedules, now);
  if (next == null) return null;
  const { day, minute } = istParts(now);
  const at = minute + next;
  const dayOffset = Math.floor(at / 1440);
  const when =
    dayOffset === 0
      ? next < 60
        ? t('schedule.inMin', { m: next })
        : t('schedule.inHours', { h: Math.floor(next / 60), m: next % 60 })
      : dayOffset === 1
        ? t('schedule.tomorrow')
        : dayShort(t, ((day - 1 + dayOffset) % 7) + 1);
  return { inMin: next, time: hhmmTo12h(minutesToHhmm(at % 1440)), dayOffset, when };
}

/**
 * Key of a schedule list: "<entries>:<newest updatedAt>". The controller (fw 1.7.0+) reports the
 * same key for the schedules it holds in `state.schedulesKey`, so equal keys = saved on the
 * controller. An empty list is "0:0".
 */
export function schedulesKey(schedules: Pick<Schedule, 'updatedAt'>[]): string {
  const newest = schedules.reduce((m, s) => Math.max(m, s.updatedAt || 0), 0);
  return `${schedules.length}:${newest}`;
}

/** First controller firmware that runs schedules. */
export const SCHEDULES_MIN_FW = '1.7.0';
