import { dayPart } from '@/lib/sky';
import { useTheme } from '@/theme';
import { useNow } from './useNow';

export { dayPart };

/** The blue header's colours for the current time of day (re-checked every minute). */
export function useHeaderGradient(): readonly [string, string] {
  const { colors } = useTheme();
  const now = useNow(60_000);
  return colors.headerByTime[dayPart(now)];
}
