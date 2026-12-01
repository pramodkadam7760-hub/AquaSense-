import { useCallback } from 'react';

import { isOffline } from '@/lib/level';
import { deviceService } from '@/services';
import type { DeviceConfig, DeviceState } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const subscribe = (id: string, cb: (c: DeviceConfig | null) => void) =>
  deviceService.subscribeConfig(id, cb);

export function useDeviceConfig(
  deviceId: string | null,
  refreshKey = 0,
): {
  config: DeviceConfig | null;
  loading: boolean;
  save: (patch: Partial<DeviceConfig>) => Promise<void>;
} {
  const { value: config, loading } = useSubscription(deviceId, refreshKey, subscribe, null);

  const save = useCallback(
    async (patch: Partial<DeviceConfig>) => {
      if (!deviceId) return;
      await deviceService.setConfig(deviceId, patch);
    },
    [deviceId],
  );
  return { config, loading, save };
}

export type ApplyStatus = 'idle' | 'saved' | 'applied' | 'pending_offline';

/**
 * T8: after a save, "Saved — applying…" turns into "Applied" once the controller's
 * state.updatedAt moves past the save time; if the controller is offline, say it will apply later.
 */
export function applyStatus(
  savedAt: number | null,
  state: DeviceState | null,
  now: number,
): ApplyStatus {
  if (savedAt == null) return 'idle';
  if (state && state.updatedAt >= savedAt) return 'applied';
  if (isOffline(state, now)) return 'pending_offline';
  return 'saved';
}
