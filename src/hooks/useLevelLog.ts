import { deviceService } from '@/services';
import type { LevelLog } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const EMPTY: LevelLog = {};

const subscribe = (key: string, cb: (log: LevelLog) => void) => {
  const sep = key.indexOf('#');
  return deviceService.subscribeLevelLog(key.slice(0, sep), key.slice(sep + 1), cb);
};

/** Hourly levels from IST date `sinceDate` on, live (controller fw 1.8.0+; empty before). */
export function useLevelLog(deviceId: string | null, sinceDate: string): LevelLog {
  const key = deviceId == null ? null : `${deviceId}#${sinceDate}`;
  return useSubscription(key, 0, subscribe, EMPTY).value;
}
