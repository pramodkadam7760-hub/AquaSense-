import { useCallback, useState } from 'react';

import { deviceService } from '@/services';
import type { CommandName, CommandResult } from '@/types/aquasense';

/** Sends a command and waits for the controller's answer (done / rejected / timeout). */
export function useCommand(deviceId: string | null): {
  send: (cmd: CommandName) => Promise<CommandResult>;
  pending: CommandName | null;
} {
  const [pending, setPending] = useState<CommandName | null>(null);
  const send = useCallback(
    async (cmd: CommandName): Promise<CommandResult> => {
      if (!deviceId) return { status: 'timeout' };
      setPending(cmd);
      try {
        return await deviceService.sendCommand(deviceId, cmd);
      } catch {
        return { status: 'timeout' };
      } finally {
        setPending(null);
      }
    },
    [deviceId],
  );
  return { send, pending };
}
