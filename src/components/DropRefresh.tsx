// Pull-to-refresh water drop for Home: grows and stretches as you pull down (iOS reports the pull),
// then keeps dripping while the refresh runs. Sits on the blue header.
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

const DROP = 'M12 2 C12 2 5 10.5 5 15.2 A7 7 0 0 0 19 15.2 C19 10.5 12 2 12 2 Z';
const FULL_PULL = 90;

export function DropRefresh({
  pull,
  refreshing,
  top,
}: {
  /** How far the page is pulled down, in px (0 when not pulling). */
  pull: SharedValue<number>;
  refreshing: boolean;
  /** Distance from the top of the screen. */
  top: number;
}) {
  const reduce = useReducedMotion();
  const drip = useSharedValue(0);

  useEffect(() => {
    if (refreshing && !reduce) {
      drip.value = 0;
      drip.value = withRepeat(withTiming(1, { duration: 700, easing: Easing.in(Easing.quad) }), -1);
    } else {
      cancelAnimation(drip);
      drip.value = 0;
    }
  }, [refreshing, reduce, drip]);

  const dropStyle = useAnimatedStyle(() => {
    const p = Math.min(1, pull.value / FULL_PULL);
    if (refreshing) {
      const d = drip.value;
      return {
        opacity: 1 - d * 0.9,
        transform: [{ translateY: d * 46 }, { scaleX: 1 - d * 0.15 }, { scaleY: 1 + d * 0.3 }],
      };
    }
    return {
      opacity: p > 0.04 ? 0.4 + p * 0.6 : 0,
      transform: [{ translateY: p * 10 }, { scaleX: 0.35 + p * 0.65 }, { scaleY: 0.35 + p * 0.95 }],
    };
  });

  const ringStyle = useAnimatedStyle(() => ({
    opacity: refreshing ? (drip.value > 0.8 ? (1 - drip.value) * 4 : 0) : 0,
    transform: [{ scaleX: 0.4 + drip.value * 1.2 }],
  }));

  return (
    <View style={[styles.wrap, { top }]} pointerEvents="none">
      <Animated.View style={dropStyle}>
        <Svg width={30} height={36} viewBox="0 0 24 26">
          <Path d={DROP} fill="#FFFFFF" />
          <Path d="M9 15 a3.5 3.5 0 0 0 3 4" stroke="#BFD6FF" strokeWidth={1.6} fill="none" strokeLinecap="round" />
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.ring, ringStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 5 },
  ring: {
    marginTop: 40,
    width: 36,
    height: 8,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.9)',
  },
});
