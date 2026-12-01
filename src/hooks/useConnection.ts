import { useEffect, useState } from 'react';

import { deviceService } from '@/services';

/** Ignore short drops (and the moment before the first connect at start-up). */
const GRACE_MS = 4000;

/** False when this phone has had no connection to the backend for a few seconds. */
export function useConnection(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = deviceService.subscribeConnection((up) => {
      if (timer) clearTimeout(timer);
      if (up) setOnline(true);
      else timer = setTimeout(() => setOnline(false), GRACE_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      stop();
    };
  }, []);
  return online;
}
