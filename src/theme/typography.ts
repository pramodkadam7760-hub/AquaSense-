import type { TextStyle } from 'react-native';

// One font everywhere: Outfit (loaded in app/_layout.tsx). Each weight is its own family, so set
// `fontFamily` with font(...) — never `fontWeight` (it would fall back to the system font).
export const FONTS = {
  '300': 'Outfit_300Light',
  '400': 'Outfit_400Regular',
  '500': 'Outfit_500Medium',
  '600': 'Outfit_600SemiBold',
  '700': 'Outfit_700Bold',
} as const;

export type FontWeight = keyof typeof FONTS;

/** `{ fontFamily }` for an Outfit weight, for one-off text styles. */
export const font = (weight: FontWeight): { fontFamily: string } => ({ fontFamily: FONTS[weight] });

// Sizes in dp; Text scales with the system font size (allowFontScaling is on by default).
export const typography = {
  /** Big level number on the Tank screen and onboarding. */
  level: { fontSize: 64, lineHeight: 70, letterSpacing: -1.5, ...font('400') },
  levelUnit: { fontSize: 24, lineHeight: 30, ...font('400') },
  /** Large numbers on cards ("6:00", "68"). */
  number: { fontSize: 40, lineHeight: 46, letterSpacing: -0.8, ...font('400') },
  /** Big light page titles (Blom style). */
  hero: { fontSize: 36, lineHeight: 42, letterSpacing: -0.5, ...font('400') },
  display: { fontSize: 32, lineHeight: 38, letterSpacing: -0.6, ...font('600') },
  title: { fontSize: 24, lineHeight: 30, letterSpacing: -0.3, ...font('600') },
  heading: { fontSize: 18, lineHeight: 24, ...font('600') },
  body: { fontSize: 16, lineHeight: 22, ...font('400') },
  bodyStrong: { fontSize: 16, lineHeight: 22, ...font('600') },
  caption: { fontSize: 13, lineHeight: 18, ...font('500') },
  small: { fontSize: 11, lineHeight: 14, ...font('500') },
  overline: { fontSize: 12, lineHeight: 16, letterSpacing: 0.6, ...font('700') },
  button: { fontSize: 17, lineHeight: 22, ...font('600') },
} as const satisfies Record<string, TextStyle>;
