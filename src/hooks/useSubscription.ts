import { useEffect, useState } from 'react';

import type { Unsubscribe } from '@/services';

type SubscribeFn<T> = (id: string, cb: (value: T) => void) => Unsubscribe;

interface SharedEntry<T> {
  hasValue: boolean;
  value: T;
  lastRefreshKey: number;
  listeners: Set<() => void>;
  unsub: Unsubscribe | null;
}

const sharedByFn = new WeakMap<object, Map<string, SharedEntry<unknown>>>();

function getEntry<T>(
  subscribe: SubscribeFn<T>,
  id: string,
  fallback: T,
  refreshKey: number,
): SharedEntry<T> {
  let byId = sharedByFn.get(subscribe);
  if (!byId) {
    byId = new Map();
    sharedByFn.set(subscribe, byId);
  }
  let entry = byId.get(id) as SharedEntry<T> | undefined;
  if (!entry) {
    entry = {
      hasValue: false,
      value: fallback,
      lastRefreshKey: refreshKey,
      listeners: new Set(),
      unsub: null,
    };
    byId.set(id, entry as SharedEntry<unknown>);
  }
  return entry;
}

/**
 * Subscribe to a keyed live value, sharing one underlying listener per `(subscribe, id)` across
 * all mounted tabs/screens. `subscribe` must be stable (define it at module scope).
 */
export function useSubscription<T>(
  id: string | null,
  refreshKey: number,
  subscribe: SubscribeFn<T>,
  fallback: T,
): { value: T; loading: boolean } {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (id == null) return;
    const entry = getEntry(subscribe, id, fallback, refreshKey);
    const notify = () => setTick((t) => t + 1);
    entry.listeners.add(notify);

    const start = () => {
      entry.unsub?.();
      entry.unsub = subscribe(id, (value) => {
        entry.hasValue = true;
        entry.value = value;
        entry.listeners.forEach((l) => l());
      });
    };

    if (!entry.unsub) {
      entry.lastRefreshKey = refreshKey;
      start();
    } else if (refreshKey > entry.lastRefreshKey) {
      entry.lastRefreshKey = refreshKey;
      start();
    } else if (entry.hasValue) {
      notify();
    }

    return () => {
      entry.listeners.delete(notify);
      if (entry.listeners.size === 0) {
        entry.unsub?.();
        entry.unsub = null;
        sharedByFn.get(subscribe)?.delete(id);
      }
    };
  }, [id, refreshKey, subscribe, fallback]);

  if (id == null) return { value: fallback, loading: false };
  const entry = sharedByFn.get(subscribe)?.get(id) as SharedEntry<T> | undefined;
  if (!entry?.hasValue) return { value: fallback, loading: true };
  return { value: entry.value, loading: false };
}
