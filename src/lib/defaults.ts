// Factory default controller config (spec section 13). Also used by the UI as a display
// fallback while the real config is still loading.
import type { DeviceConfig } from '@/types/aquasense';

export const DEFAULT_CONFIG: Omit<DeviceConfig, 'updatedAt' | 'updatedBy'> = {
  startPct: 30,
  stopPct: 95,
  autoRefill: true,
  minOffSec: 180,
  maxRunMin: 30,
  fullCm: 25,
  emptyCm: 150,
};
