import { useEffect, useState } from 'react';

import { deviceService } from '@/services';
import type { DeviceEvent } from '@/types/aquasense';

const EMPTY: DeviceEvent[] = [];

/** Every event since `since` (ms), live, newest first. Used by the Usage screen (60 days). */
export function useEventsSince(
  deviceId: string | null,
  since: number,
): { events: DeviceEvent[]; loading: boolean } {
  const key = deviceId == null ? null : `${deviceId}#${since}`;
  const [snap, setSnap] = useState<{ key: string; events: DeviceEvent[] } | null>(null);

  useEffect(() => {
    if (deviceId == null) return;
    const k = `${deviceId}#${since}`;
    return deviceService.subscribeEventsSince(deviceId, since, (events) =>
      setSnap({ key: k, events }),
    );
  }, [deviceId, since]);

  if (key == null) return { events: EMPTY, loading: false };
  if (snap?.key !== key) return { events: EMPTY, loading: true };
  return { events: snap.events, loading: false };
}
