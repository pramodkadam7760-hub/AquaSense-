import { useEffect, useState } from 'react';

import { deviceService } from '@/services';
import type { FirmwareRelease } from '@/types/aquasense';

/** The newest controller firmware published for over-the-air updates (null = none). */
export function useFirmwareRelease(): FirmwareRelease | null {
  const [release, setRelease] = useState<FirmwareRelease | null>(null);
  useEffect(() => deviceService.subscribeFirmwareRelease(setRelease), []);
  return release;
}
