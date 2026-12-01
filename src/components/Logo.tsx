// AquaSense logo (A + C mix, approved 2026-11-28): a white drop holding teal and ocean-blue water
// bands with an orange sensor dot, on an aqua → ocean tile. `tile={false}` draws the drop alone.
// The same artwork is in the assets/ icons.
import { useId } from 'react';
import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { font, useTheme } from '@/theme';

/** Teardrop in a 120 box: tip at the top, round bottom. */
const DROP = 'M 60 12 C 60 12 28 53.6 28 82.4 A 32 32 0 0 0 92 82.4 C 92 53.6 60 12 60 12 Z';

/** A wavy band from y down to the bottom of the box. */
function band(y: number, amp: number, step: number): string {
  let d = `M 10 ${y}`;
  for (let i = 0, x = 10; x < 110; i++, x += step) {
    d += ` Q ${x + step / 2} ${i % 2 === 0 ? y - amp : y + amp} ${x + step} ${y}`;
  }
  return `${d} L 110 130 L 10 130 Z`;
}
const TEAL_BAND = band(66, 6, 20);
const OCEAN_BAND = band(84, 6, 24);

export function Logo({
  size = 40,
  tile = true,
  style,
}: {
  size?: number;
  tile?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const id = useId().replace(/:/g, '');
  return (
    <View
      style={[{ width: size, height: size }, style]}
      accessible
      accessibilityRole="image"
      accessibilityLabel="AquaSense"
    >
      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Defs>
          <LinearGradient id={`${id}bg`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#00C2E0" />
            <Stop offset="1" stopColor="#0068B8" />
          </LinearGradient>
          <ClipPath id={`${id}c`}>
            <Path d={DROP} />
          </ClipPath>
        </Defs>
        {tile && <Rect width="120" height="120" rx="28" fill={`url(#${id}bg)`} />}
        <G transform={tile ? 'translate(12 6) scale(0.8)' : undefined}>
          <Path d={DROP} fill={tile ? '#FFFFFF' : '#E6F8FC'} />
          <G clipPath={`url(#${id}c)`}>
            <Path d={TEAL_BAND} fill="#00C9A7" />
            <Path d={OCEAN_BAND} fill="#0077C8" />
          </G>
          <Circle cx="60" cy="44" r="7" fill="#FF7A45" />
        </G>
      </Svg>
    </View>
  );
}

/** "AquaSense" wordmark: bold "Aqua" + regular "Sense". White on the blue header (`onBlue`). */
export function Wordmark({
  size = 34,
  style,
  onBlue = false,
}: {
  size?: number;
  style?: StyleProp<TextStyle>;
  onBlue?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      accessibilityLabel="AquaSense"
      style={[
        {
          fontSize: size,
          lineHeight: size * 1.2,
          letterSpacing: -size * 0.02,
          color: onBlue ? colors.textOnBlue : colors.text,
        },
        style,
      ]}
    >
      <Text style={font('700')}>Aqua</Text>
      <Text style={[font('400'), { color: onBlue ? colors.textOnBlueSoft : colors.primary }]}>
        Sense
      </Text>
    </Text>
  );
}
