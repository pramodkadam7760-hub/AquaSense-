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

/** Repeating 0→1 progress (or back and forth). Stays at 0 when Reduce Motion is on. */
export function useLoop(durationMs: number, opts: { reverse?: boolean; delayMs?: number } = {}) {
  const reduce = useReducedMotion();
  const p = useSharedValue(0);
  const { reverse = false, delayMs = 0 } = opts;
  useEffect(() => {
    if (reduce) return;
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
  }, [reduce, durationMs, reverse, delayMs, p]);
  return p;
}
