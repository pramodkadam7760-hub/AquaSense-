import { deviceService } from '@/services';
import type { DeviceEvent } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const EMPTY: DeviceEvent[] = [];

const subscribe = (key: string, cb: (events: DeviceEvent[]) => void) => {
  const sep = key.indexOf('#');
  return deviceService.subscribeEventsSince(key.slice(0, sep), Number(key.slice(sep + 1)), cb);
};

/** Every event since `since` (ms), live, newest first. Shared across History and Usage screens. */
export function useEventsSince(
  deviceId: string | null,
  since: number,
): { events: DeviceEvent[]; loading: boolean } {
  const key = deviceId == null ? null : `${deviceId}#${since}`;
  const { value: events, loading } = useSubscription(key, 0, subscribe, EMPTY);
  return { events, loading };
}
