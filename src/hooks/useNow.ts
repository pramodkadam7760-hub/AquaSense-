import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { serverNow } from '@/lib/serverTime';

/**
 * Current estimated server time, re-rendering every `intervalMs` while `active` is true.
 * Snaps immediately when `active` flips back to true or the app returns to the foreground.
 */
export function useNow(intervalMs = 1000, active = true): number {
  const [now, setNow] = useState(() => serverNow());

  useEffect(() => {
    if (!active) return;
    const snap = setTimeout(() => setNow(serverNow()), 0);
    const id = setInterval(() => setNow(serverNow()), intervalMs);
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') setNow(serverNow());
    });
    return () => {
      clearTimeout(snap);
      clearInterval(id);
      sub.remove();
    };
  }, [intervalMs, active]);

  return now;
}

/**
 * True when `timestamp` is null or older than `ttlMs` (measured against server time).
 * Uses a single scheduled timeout instead of polling, so screens do not re-render every second.
 */
export function useTimestampExpired(timestamp: number | null, ttlMs: number): boolean {
  const compute = (ts: number | null) => ts == null || serverNow() - ts >= ttlMs;
  const [expired, setExpired] = useState(() => compute(timestamp));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (timestamp == null) {
        setExpired(true);
        return;
      }
      const remaining = timestamp + ttlMs - serverNow();
      if (remaining <= 0) {
        setExpired(true);
      } else {
        setExpired(false);
        timer = setTimeout(() => setExpired(true), remaining + 50);
      }
    };
    check();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') check();
    });
    return () => {
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, [timestamp, ttlMs]);

  return expired;
}
