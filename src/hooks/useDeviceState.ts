import { useEffect, useState } from 'react';

import { deviceService } from '@/services';
import type { CommandName, DeviceState } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const OPTIMISTIC_TTL_MS = 5_000;

interface OptimisticEntry {
  cmd: 'motor_on' | 'motor_off' | 'reset_fault';
  patch: Partial<DeviceState>;
  baseUpdatedAt: number;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
}

const subscribe = (id: string, cb: (s: DeviceState | null) => void) =>
  deviceService.subscribeState(id, cb);

const latestUpdatedAt = new Map<string, number>();
const optimisticByDevice = new Map<string, OptimisticEntry>();
const optimisticListeners = new Set<() => void>();

function notifyOptimistic(): void {
  optimisticListeners.forEach((l) => l());
}

export function clearOptimisticCommandState(deviceId: string): void {
  const existing = optimisticByDevice.get(deviceId);
  if (!existing) return;
  clearTimeout(existing.timer);
  optimisticByDevice.delete(deviceId);
  notifyOptimistic();
}

export function getLatestStateUpdatedAt(deviceId: string): number {
  return latestUpdatedAt.get(deviceId) ?? 0;
}

/**
 * Immediately reflect an accepted controller command (`status: 'done'`) in the UI while waiting
 * for the controller's next `/state` snapshot to arrive from Firebase.
 */
export function markCommandDoneOptimistic(
  deviceId: string,
  cmd: CommandName,
  baseUpdatedAt: number,
  now = Date.now(),
  restSec = 60,
): void {
  if (cmd !== 'motor_on' && cmd !== 'motor_off' && cmd !== 'reset_fault') return;
  if ((latestUpdatedAt.get(deviceId) ?? 0) > baseUpdatedAt) return;

  const patch: Partial<DeviceState> =
    cmd === 'motor_on'
      ? { motorOn: true, mode: 'RUNNING', motorStartedAt: now, restEndsAt: null }
      : cmd === 'motor_off'
        ? {
            motorOn: false,
            mode: 'RESTING',
            motorStartedAt: null,
            restEndsAt: now + Math.max(0, restSec) * 1000,
          }
        : { fault: 'none', mode: 'IDLE' };

  const prev = optimisticByDevice.get(deviceId);
  if (prev) clearTimeout(prev.timer);

  const timer = setTimeout(() => {
    const current = optimisticByDevice.get(deviceId);
    if (current?.timer === timer) {
      optimisticByDevice.delete(deviceId);
      notifyOptimistic();
    }
  }, OPTIMISTIC_TTL_MS);

  optimisticByDevice.set(deviceId, {
    cmd,
    patch,
    baseUpdatedAt,
    expiresAt: now + OPTIMISTIC_TTL_MS,
    timer,
  });
  notifyOptimistic();
}

/** Pure helper for merging an accepted-command patch until a newer `/state` arrives. */
export function mergeOptimisticState(
  state: DeviceState | null,
  entry: Pick<OptimisticEntry, 'cmd' | 'patch' | 'baseUpdatedAt' | 'expiresAt'> | undefined,
  now?: number,
): DeviceState | null {
  if (!state || !entry) return state;
  if ((now != null && now >= entry.expiresAt) || state.updatedAt > entry.baseUpdatedAt) return state;
  // Sleeping battery nodes accept `motor_on` as pending until the next sensor report.
  if (entry.cmd === 'motor_on' && !state.nodeOnline) return state;
  return { ...state, ...entry.patch };
}

/** Live controller state. Bump `refreshKey` to re-subscribe (pull-to-refresh, H8). */
export function useDeviceState(
  deviceId: string | null,
  refreshKey = 0,
): { state: DeviceState | null; loading: boolean } {
  const { value, loading } = useSubscription(deviceId, refreshKey, subscribe, null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    optimisticListeners.add(listener);
    return () => {
      optimisticListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!deviceId || !value) return;
    latestUpdatedAt.set(deviceId, value.updatedAt);
    const entry = optimisticByDevice.get(deviceId);
    if (entry && value.updatedAt > entry.baseUpdatedAt) {
      clearOptimisticCommandState(deviceId);
    }
  }, [deviceId, value]);

  const entry = deviceId ? optimisticByDevice.get(deviceId) : undefined;
  const state = mergeOptimisticState(value, entry);
  return { state, loading };
}
