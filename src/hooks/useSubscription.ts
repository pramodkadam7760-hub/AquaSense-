import { useEffect, useState } from 'react';

import type { Unsubscribe } from '@/services';

/**
 * Subscribe to a keyed live value. The effect only subscribes; state is set from the
 * listener, and `loading` is derived from whether the latest value belongs to the current key.
 * `subscribe` must be stable (define it at module scope).
 */
export function useSubscription<T>(
  id: string | null,
  refreshKey: number,
  subscribe: (id: string, cb: (value: T) => void) => Unsubscribe,
  fallback: T,
): { value: T; loading: boolean } {
  const key = id == null ? null : `${id}#${refreshKey}`;
  const [snap, setSnap] = useState<{ key: string; value: T } | null>(null);

  useEffect(() => {
    if (id == null || key == null) return;
    return subscribe(id, (value) => setSnap({ key, value }));
  }, [id, key, subscribe]);

  if (key == null) return { value: fallback, loading: false };
  if (snap?.key !== key) return { value: fallback, loading: true };
  return { value: snap.value, loading: false };
}
