import { useCallback } from 'react';

import { deviceService } from '@/services';
import type { Schedule, ScheduleInput } from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const EMPTY: Schedule[] = [];
const subscribe = (id: string, cb: (s: Schedule[]) => void) =>
  deviceService.subscribeSchedules(id, cb);

export function useSchedules(deviceId: string | null): {
  schedules: Schedule[];
  loading: boolean;
  save: (input: ScheduleInput, id?: string) => Promise<string>;
  remove: (id: string) => Promise<void>;
  setEnabled: (s: Schedule, enabled: boolean) => Promise<void>;
} {
  const { value: schedules, loading } = useSubscription(deviceId, 0, subscribe, EMPTY);

  const save = useCallback(
    (input: ScheduleInput, id?: string) => {
      if (!deviceId) return Promise.reject(new Error('no device'));
      return deviceService.saveSchedule(deviceId, input, id);
    },
    [deviceId],
  );
  const remove = useCallback(
    async (id: string) => {
      if (deviceId) await deviceService.deleteSchedule(deviceId, id);
    },
    [deviceId],
  );
  const setEnabled = useCallback(
    async (s: Schedule, enabled: boolean) => {
      const { id, updatedAt: _u, ...input } = s;
      await save({ ...input, enabled }, id);
    },
    [save],
  );
  return { schedules, loading, save, remove, setEnabled };
}
