import { useCallback } from 'react';

import { deviceService } from '@/services';
import type { DeviceEvent } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

export const EVENTS_LIMIT = 200;
const EMPTY: DeviceEvent[] = [];

const subscribe = (id: string, cb: (e: DeviceEvent[]) => void) =>
  deviceService.subscribeEvents(id, EVENTS_LIMIT, cb);

/** Latest 200 events, newest first (spec 6.3). */
export function useEvents(deviceId: string | null): {
  events: DeviceEvent[];
  loading: boolean;
  clear: () => Promise<void>;
} {
  const { value, loading } = useSubscription(deviceId, 0, subscribe, EMPTY);
  const clear = useCallback(async () => {
    if (!deviceId) return;
    await deviceService.clearEvents(deviceId);
  }, [deviceId]);
  return { events: value, loading, clear };
}
