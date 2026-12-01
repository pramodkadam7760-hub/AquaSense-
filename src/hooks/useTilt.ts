// Phone tilt for the sloshing water (Reanimated's built-in motion sensor, works in Expo Go).
// Returns the water surface angle in degrees, sprung so it overshoots and settles like water.
// Zero on web, when Reduce Motion is on, or when `enabled` is false.
import { useEffect } from 'react';
import { Platform } from 'react-native';
import {
  SensorType,
  useAnimatedReaction,
  useAnimatedSensor,
  useReducedMotion,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

const MAX_DEG = 16;
const G = 9.81;

function useTiltNative(enabled: boolean): SharedValue<number> {
  const reduce = useReducedMotion();
  const angle = useSharedValue(0);
  const { sensor, unregister } = useAnimatedSensor(SensorType.GRAVITY, { interval: 33 });
  const on = enabled && !reduce;

  useEffect(() => {
    if (!on) unregister();
  }, [on, unregister]);

  useAnimatedReaction(
    () => (on ? sensor.value.x : 0),
    (x) => {
      // Gravity x is ±9.81 when the phone is on its side. The surface stays level with the
      // ground, so on screen it turns the other way to the phone.
      const deg = (Math.asin(Math.max(-1, Math.min(1, x / G))) * 180) / Math.PI;
      const target = Math.max(-MAX_DEG, Math.min(MAX_DEG, deg));
      angle.value = withSpring(target, { damping: 7, stiffness: 70, mass: 1 });
    },
    [on],
  );
  return angle;
}

function useTiltWeb(): SharedValue<number> {
  return useSharedValue(0);
}

export const useTilt: (enabled: boolean) => SharedValue<number> =
  Platform.OS === 'web' ? useTiltWeb : useTiltNative;
