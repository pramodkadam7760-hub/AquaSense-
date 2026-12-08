// Phone tilt for the sloshing water (Reanimated's built-in motion sensor, works in Expo Go).
// Renderless <GravityDriver> mounts `useAnimatedSensor` only while tilt is active, so leaving a
// screen or going offline releases the OS gravity sensor cleanly and re-registers on return.
import { Platform } from 'react-native';
import {
  SensorType,
  useAnimatedReaction,
  useAnimatedSensor,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

const MAX_DEG = 16;
const G = 9.81;

function GravityDriverNative({ angle }: { angle: SharedValue<number> }) {
  const { sensor } = useAnimatedSensor(SensorType.GRAVITY, { interval: 33 });

  useAnimatedReaction(
    () => sensor.value.x,
    (x) => {
      // Gravity x is ±9.81 when the phone is on its side. The surface stays level with the
      // ground, so on screen it turns the other way to the phone.
      const deg = (Math.asin(Math.max(-1, Math.min(1, x / G))) * 180) / Math.PI;
      const target = Math.max(-MAX_DEG, Math.min(MAX_DEG, deg));
      angle.set(withSpring(target, { damping: 7, stiffness: 70, mass: 1 }));
    },
    [],
  );

  return null;
}

function GravityDriverWeb() {
  return null;
}

export const GravityDriver: (props: { angle: SharedValue<number> }) => null =
  Platform.OS === 'web' ? GravityDriverWeb : GravityDriverNative;
