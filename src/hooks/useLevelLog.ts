import { useEffect, useState } from 'react';

import { deviceService } from '@/services';
import type { LevelLog } from '@/types/aquasense';

const EMPTY: LevelLog = {};

/** Hourly levels from IST date `sinceDate` on, live (controller fw 1.8.0+; empty before). */
export function useLevelLog(deviceId: string | null, sinceDate: string): LevelLog {
  const key = deviceId == null ? null : `${deviceId}#${sinceDate}`;
  const [snap, setSnap] = useState<{ key: string; log: LevelLog } | null>(null);
  useEffect(() => {
    if (deviceId == null) return;
    const k = `${deviceId}#${sinceDate}`;
    return deviceService.subscribeLevelLog(deviceId, sinceDate, (log) => setSnap({ key: k, log }));
  }, [deviceId, sinceDate]);
  return key != null && snap?.key === key ? snap.log : EMPTY;
}
