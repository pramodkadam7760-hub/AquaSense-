import { useEffect, useReducer } from 'react';

import { mockDebug, type DebugFlags, type MockDebugApi } from '@/services';

/** Simulator controls for the hidden debug menu (null when not in mock mode). */
export function useMockDebug(deviceId: string | null): {
  api: MockDebugApi | null;
  flags: DebugFlags | null;
} {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  useEffect(() => mockDebug?.subscribe(rerender), []);
  const flags = mockDebug && deviceId ? mockDebug.getFlags(deviceId) : null;
  return { api: mockDebug, flags };
}
