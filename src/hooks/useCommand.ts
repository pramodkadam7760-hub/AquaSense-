import { useCallback, useState } from 'react';

import { DEFAULT_CONFIG } from '@/lib/defaults';
import { deviceService } from '@/services';
import type { CommandName, CommandResult } from '@/types/aquasense';
import { getLatestStateUpdatedAt, markCommandDoneOptimistic } from './useDeviceState';

/** Sends a command and waits for the controller's answer (done / rejected / timeout). */
export function useCommand(
  deviceId: string | null,
  minOffSec = DEFAULT_CONFIG.minOffSec,
): {
  send: (cmd: CommandName) => Promise<CommandResult>;
  pending: CommandName | null;
} {
  const [pending, setPending] = useState<CommandName | null>(null);
  const send = useCallback(
    async (cmd: CommandName): Promise<CommandResult> => {
      if (!deviceId) return { status: 'timeout' };
      const baseUpdatedAt = getLatestStateUpdatedAt(deviceId);
      setPending(cmd);
      try {
        const result = await deviceService.sendCommand(deviceId, cmd);
        if (result.status === 'done') {
          markCommandDoneOptimistic(deviceId, cmd, baseUpdatedAt, Date.now(), minOffSec);
        }
        return result;
      } catch {
        return { status: 'timeout' };
      } finally {
        setPending(null);
      }
    },
    [deviceId, minOffSec],
  );
  return { send, pending };
}
