// Formatting helpers that need translations. `t` is i18next's translate function.
import type { Translate } from './scheduleText';

/** 42 -> "42 s", 840 -> "14 min", 4500 -> "1 h 15 min" */
export function formatDuration(t: Translate, totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  if (s < 60) return t('time.durSec', { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t('time.durMin', { n: m });
  return t('time.durHourMin', { h: Math.floor(m / 60), m: m % 60 });
}

/** "5 s ago", "3 min ago" */
export function formatAgo(t: Translate, ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 3) return t('time.justNow');
  if (s < 60) return t('time.secondsAgo', { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t('time.minutesAgo', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return t('time.hoursAgo', { n: h });
  return t('time.daysAgo', { n: Math.floor(h / 24) });
}
