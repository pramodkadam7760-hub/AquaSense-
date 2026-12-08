import { deviceService } from '@/services';
import type { FirmwareRelease } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const subscribe = (_key: string, cb: (release: FirmwareRelease | null) => void) =>
  deviceService.subscribeFirmwareRelease(cb);

/** The newest controller firmware published for over-the-air updates (null = none). */
export function useFirmwareRelease(): FirmwareRelease | null {
  return useSubscription('latest', 0, subscribe, null).value;
}
