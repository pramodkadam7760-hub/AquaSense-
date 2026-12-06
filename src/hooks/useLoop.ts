import { useEffect } from 'react';
import {
  Easing,
  cancelAnimation,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

/** Repeating 0→1 progress (or back and forth). Paused at 0 when inactive or Reduce Motion is on. */
export function useLoop(
  durationMs: number,
  opts: { reverse?: boolean; delayMs?: number; active?: boolean } = {},
) {
  const reduce = useReducedMotion();
  const p = useSharedValue(0);
  const { reverse = false, delayMs = 0, active = true } = opts;
  useEffect(() => {
    if (reduce || !active) {
      cancelAnimation(p);
      p.value = 0;
      return;
    }
    p.value = withDelay(
      delayMs,
      withRepeat(
        withTiming(1, {
          duration: durationMs,
          easing: reverse ? Easing.inOut(Easing.sin) : Easing.linear,
        }),
        -1,
        reverse,
      ),
    );
    return () => cancelAnimation(p);
  }, [reduce, active, durationMs, reverse, delayMs, p]);
  return p;
}
