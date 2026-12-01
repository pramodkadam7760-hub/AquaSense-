import { istParts } from '@/lib/time';
import { useTheme, type DayPart } from '@/theme';
import { useNow } from './useNow';

/** Part of the day in India time: 5–10 morning, 10–16 day, 16–19 evening, else night. */
export function dayPart(now: number): DayPart {
  const h = Math.floor(istParts(now).minute / 60);
  if (h >= 5 && h < 10) return 'morning';
  if (h >= 10 && h < 16) return 'day';
  if (h >= 16 && h < 19) return 'evening';
  return 'night';
}

/** The blue header's colours for the current time of day (re-checked every minute). */
export function useHeaderGradient(): readonly [string, string] {
  const { colors } = useTheme();
  const now = useNow(60_000);
  return colors.headerByTime[dayPart(now)];
}
