import { deviceService } from '@/services';
import type { DeviceState } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const subscribe = (id: string, cb: (s: DeviceState | null) => void) =>
  deviceService.subscribeState(id, cb);

/** Live controller state. Bump `refreshKey` to re-subscribe (pull-to-refresh, H8). */
export function useDeviceState(
  deviceId: string | null,
  refreshKey = 0,
): { state: DeviceState | null; loading: boolean } {
  const { value, loading } = useSubscription(deviceId, refreshKey, subscribe, null);
  return { state: value, loading };
}
