import { useColorScheme } from 'react-native';

import { useAppStore } from '@/store/appStore';
import { darkPalette, lightPalette, type Palette } from './colors';
import { radius, spacing } from './spacing';
import { typography } from './typography';

export { brand, type DayPart, type Palette, type Section } from './colors';
export { spacing, radius, TOUCH_MIN, BUTTON_HEIGHT, ROW_HEIGHT } from './spacing';
export { typography, font, FONTS, type FontWeight } from './typography';

export interface Theme {
  dark: boolean;
  colors: Palette;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
}

/** Resolves the user's theme preference (System / Light / Dark — T6). */
export function useTheme(): Theme {
  const system = useColorScheme();
  const pref = useAppStore((s) => s.themePref);
  const dark = pref === 'system' ? system === 'dark' : pref === 'dark';
  return { dark, colors: dark ? darkPalette : lightPalette, spacing, radius, typography };
}
