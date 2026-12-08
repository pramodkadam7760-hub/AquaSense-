import { useSyncExternalStore } from 'react';

import { deviceService, type Unsubscribe } from '@/services';

/** Ignore short drops (and the moment before the first connect at start-up). */
const GRACE_MS = 4000;

let online = true;
const listeners = new Set<() => void>();
let unsub: Unsubscribe | null = null;
let graceTimer: ReturnType<typeof setTimeout> | undefined;

function setOnline(next: boolean): void {
  if (online === next) return;
  online = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!unsub) {
    unsub = deviceService.subscribeConnection((up) => {
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = undefined;
      }
      if (up) setOnline(true);
      else graceTimer = setTimeout(() => setOnline(false), GRACE_MS);
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = undefined;
      }
      unsub?.();
      unsub = null;
      online = true;
    }
  };
}

const getSnapshot = () => online;

/** False when this phone has had no connection to the backend for a few seconds. */
export function useConnection(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
