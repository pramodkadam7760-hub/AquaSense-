// Colours live ONLY here (spec 5.2). "1 + 2 Mix" design (approved 2026-11-29): Blom-style blue
// header and frosted tank tiles, Pulse-style light page with white cards. Each tab keeps its own
// accent (Home blue, Schedule violet, History teal, More orange). The flat tank is always blue;
// green marks where the pump stops, orange where refill starts.
export const brand = {
  blue: '#4A72E8',
  sky: '#6E95F7',
  navy: '#14213D',
  aqua: '#22B8F0',
  violet: '#7A4DF5',
  teal: '#00A383',
  orange: '#F26A30',
  sun: '#FFB020',
  coral: '#E5484D',
} as const;

export type Section = 'home' | 'schedule' | 'history' | 'more';
export type DayPart = 'morning' | 'day' | 'evening' | 'night';

export interface Palette {
  /** Page background (light grey-blue). */
  background: string;
  /** Cards, sheets, inputs. */
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  /** Text on the blue header / blue tiles. */
  textOnBlue: string;
  textOnBlueSoft: string;
  primary: string;
  primarySoft: string;
  /** Main buttons, the active tab pill. */
  primaryGradient: readonly [string, string];
  primaryText: string;
  /** Blom-style blue header behind the Home title (daytime; see headerByTime). */
  headerGradient: readonly [string, string];
  /** The header shifts with the time of day (IST): soft morning, bright day, warm evening, navy night. */
  headerByTime: Record<DayPart, readonly [string, string]>;
  /** History page: grey at the top fading into water blue. */
  waterPageGradient: readonly [string, string, string];
  /** Each tab's own colour and its soft tile background. */
  section: Record<Section, string>;
  sectionSoft: Record<Section, string>;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  offline: string;
  offlineSoft: string;
  /** Tank markers: pump stops here (green) / refill starts here (orange). */
  stopLine: string;
  refillLine: string;
  // flat tank
  tankEmpty: string;
  water: readonly [string, string];
  /** Deeper water when the level is below the refill line. */
  waterLow: readonly [string, string];
  waterBack: string;
  bubble: string;
  stream: string;
  pipe: string;
  tankNeck: string;
  tankRim: string;
  tankRimStroke: string;
  tankHole: string;
  // frosted tiles (Tank screen) and the floating tab bar
  frost: string;
  /**
   * Little sky above the tank (spec 8C): tint at the top of the panel (top → mid, then it fades
   * out), the sun or moon colour and its glow, for each part of the day (IST, like the header).
   */
  skyByTime: Record<DayPart, { top: string; mid: string; body: string; glow: string }>;
  /** Track of the sun across the sky (dotted arc) and the night stars. */
  skyTrack: string;
  star: string;
  frostBorder: string;
  tabBar: string;
  // shadows (CSS box-shadow strings, supported on Android, iOS and web)
  shadowCard: string;
  shadowRaised: string;
}

export const lightPalette: Palette = {
  background: '#EEF2F8',
  surface: '#FFFFFF',
  surfaceAlt: '#F3F6FB',
  border: '#E3E8F1',
  text: brand.navy,
  textMuted: '#6B778C',
  textOnBlue: '#FFFFFF',
  textOnBlueSoft: 'rgba(255,255,255,0.88)',
  primary: brand.blue,
  primarySoft: '#E8EEFD',
  primaryGradient: [brand.sky, brand.blue],
  primaryText: '#FFFFFF',
  headerGradient: ['#4F7FEA', '#8FAEF2'],
  headerByTime: {
    morning: ['#5B8FEF', '#A9C8F7'],
    day: ['#4F7FEA', '#8FAEF2'],
    evening: ['#4F6BDF', '#E9A08E'],
    night: ['#1F3C8A', '#3D5DB8'],
  },
  waterPageGradient: ['#EEF2F8', '#C9DAF5', '#5E8FEA'],
  section: { home: brand.blue, schedule: brand.violet, history: brand.teal, more: brand.orange },
  sectionSoft: { home: '#E8EEFD', schedule: '#EFE9FF', history: '#DDF5EE', more: '#FFEEE6' },
  danger: brand.coral,
  dangerSoft: '#FFE9E9',
  success: '#0E9F6E',
  successSoft: '#DDF5EC',
  warning: '#C77800',
  warningSoft: '#FFF3DC',
  offline: '#6F84A0',
  offlineSoft: '#EEF1F4',
  stopLine: '#0E9F6E',
  refillLine: '#E8890C',
  tankEmpty: '#D6E8FF',
  water: ['#2F80ED', '#1A64D0'],
  waterLow: ['#1E63C8', '#123F8F'],
  waterBack: '#1C5FBF',
  bubble: 'rgba(255,255,255,0.75)',
  stream: '#6FB4FF',
  pipe: '#B9C3D3',
  tankNeck: '#C6DDFB',
  tankRim: '#E6F0FD',
  tankRimStroke: '#A8C8F1',
  tankHole: '#1B4F9E',
  frost: 'rgba(255,255,255,0.62)',
  skyByTime: {
    morning: { top: '#FFD9B8', mid: '#FFEBDC', body: '#FFC247', glow: '#FFE3A3' },
    day: { top: '#BFDBFF', mid: '#E3EFFF', body: '#FFD23F', glow: '#FFF1B0' },
    evening: { top: '#FFB792', mid: '#FFD8C6', body: '#FF8A3D', glow: '#FFC49E' },
    night: { top: '#1B2852', mid: '#33467F', body: '#F6F1D5', glow: '#FFF6D0' },
  },
  skyTrack: '#FFFFFF',
  star: '#FFFFFF',
  frostBorder: 'rgba(255,255,255,0.85)',
  tabBar: 'rgba(255,255,255,0.94)',
  shadowCard: '0px 10px 30px rgba(40, 60, 110, 0.08)',
  shadowRaised: '0px 10px 22px rgba(74, 114, 232, 0.38)',
};

export const darkPalette: Palette = {
  background: '#0B1222',
  surface: '#141E33',
  surfaceAlt: '#1B2740',
  border: '#26324D',
  text: '#EAF0FF',
  textMuted: '#9AA8C2',
  textOnBlue: '#FFFFFF',
  textOnBlueSoft: 'rgba(255,255,255,0.85)',
  primary: '#7EA2FF',
  primarySoft: 'rgba(126,162,255,0.16)',
  primaryGradient: ['#5B82F0', '#3A5FD0'],
  primaryText: '#FFFFFF',
  headerGradient: ['#23408F', '#3556B8'],
  headerByTime: {
    morning: ['#2A4C9E', '#4A6FC4'],
    day: ['#23408F', '#3556B8'],
    evening: ['#2B3A8C', '#8A5A73'],
    night: ['#121F4A', '#22397A'],
  },
  waterPageGradient: ['#0B1222', '#13254A', '#1F4BA0'],
  section: { home: '#7EA2FF', schedule: '#A58BFF', history: '#3DD6B5', more: '#FF9466' },
  sectionSoft: {
    home: 'rgba(126,162,255,0.16)',
    schedule: 'rgba(165,139,255,0.18)',
    history: 'rgba(61,214,181,0.16)',
    more: 'rgba(255,148,102,0.16)',
  },
  danger: '#FF6B6B',
  dangerSoft: 'rgba(255,107,107,0.18)',
  success: '#3DD6A0',
  successSoft: 'rgba(61,214,160,0.16)',
  warning: '#FFC145',
  warningSoft: 'rgba(255,193,69,0.16)',
  offline: '#8794A3',
  offlineSoft: 'rgba(135,148,163,0.16)',
  stopLine: '#3DD6A0',
  refillLine: '#FFA94D',
  tankEmpty: '#1E2E4D',
  water: ['#3B8BF0', '#1F5FC8'],
  waterLow: ['#2A6ACF', '#163F8C'],
  waterBack: '#17489A',
  bubble: 'rgba(255,255,255,0.6)',
  stream: '#7DBBFF',
  pipe: '#5B6782',
  tankNeck: '#22355A',
  tankRim: '#2A3B5E',
  tankRimStroke: '#3D5585',
  tankHole: '#0A1630',
  frost: 'rgba(20,30,51,0.72)',
  skyByTime: {
    morning: { top: '#4A3442', mid: '#2C2A40', body: '#FFC247', glow: '#FFB86B' },
    day: { top: '#1F4380', mid: '#1A3160', body: '#FFD23F', glow: '#FFE27A' },
    evening: { top: '#5A2E35', mid: '#36283F', body: '#FF8A3D', glow: '#FF9F6B' },
    night: { top: '#070E26', mid: '#0E1834', body: '#F6F1D5', glow: '#FFF6D0' },
  },
  skyTrack: '#FFFFFF',
  star: '#FFFFFF',
  frostBorder: 'rgba(126,162,255,0.18)',
  tabBar: 'rgba(20,30,51,0.94)',
  shadowCard: '0px 10px 30px rgba(0, 0, 0, 0.35)',
  shadowRaised: '0px 10px 22px rgba(58, 95, 208, 0.45)',
};
