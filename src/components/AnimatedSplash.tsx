// In-app intro after the phone's (static) splash: the logo's water bands fill up, then the screen
// fades into the app (about 1 s). Skipped when Reduce Motion is on.
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { useTheme } from '@/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const DROP = 'M 60 12 C 60 12 28 53.6 28 82.4 A 32 32 0 0 0 92 82.4 C 92 53.6 60 12 60 12 Z';
const SIZE = 160;

function band(y: number, amp: number, step: number): string {
  'worklet';
  let d = `M 10 ${y}`;
  for (let i = 0, x = 10; x < 110; i++, x += step) {
    d += ` Q ${x + step / 2} ${i % 2 === 0 ? y - amp : y + amp} ${x + step} ${y}`;
  }
  return `${d} L 110 130 L 10 130 Z`;
}

export function AnimatedSplash() {
  const { colors } = useTheme();
  const reduce = useReducedMotion();
  const [done, setDone] = useState(false);
  const fill = useSharedValue(0);
  const fade = useSharedValue(1);

  useEffect(() => {
    if (reduce) return;
    fill.value = withTiming(1, { duration: 650, easing: Easing.out(Easing.cubic) });
    fade.value = withDelay(
      750,
      withTiming(0, { duration: 320 }, (finished) => {
        if (finished) scheduleOnRN(setDone, true);
      }),
    );
  }, [reduce, fill, fade]);

  // Bands start below the drop and rise to their places in the logo.
  const teal = useAnimatedProps(() => ({ d: band(66 + (1 - fill.value) * 60, 6, 20) }));
  const ocean = useAnimatedProps(() => ({ d: band(84 + (1 - fill.value) * 50, 6, 24) }));
  const screen = useAnimatedStyle(() => ({ opacity: fade.value }));
  const logo = useAnimatedStyle(() => ({ transform: [{ scale: 1 + (1 - fade.value) * 0.12 }] }));

  if (done || reduce) return null;
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colors.background }, screen]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={logo}>
        <Svg width={SIZE} height={SIZE} viewBox="0 0 120 120">
          <Defs>
            <LinearGradient id="splashBg" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#00C2E0" />
              <Stop offset="1" stopColor="#0068B8" />
            </LinearGradient>
            <ClipPath id="splashDrop">
              <Path d={DROP} />
            </ClipPath>
          </Defs>
          <Rect width="120" height="120" rx="28" fill="url(#splashBg)" />
          <G transform="translate(12 6) scale(0.8)">
            <Path d={DROP} fill="#FFFFFF" />
            <G clipPath="url(#splashDrop)">
              <AnimatedPath fill="#00C9A7" animatedProps={teal} />
              <AnimatedPath fill="#0077C8" animatedProps={ocean} />
            </G>
            <Circle cx="60" cy="44" r="7" fill="#FF7A45" />
          </G>
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', zIndex: 100 },
});
