import { mergeOptimisticState } from '@/hooks/useDeviceState';
import type { DeviceState } from '@/types/aquasense';

jest.mock('@/services', () => ({ deviceService: { subscribeState: jest.fn() } }));

const baseState: DeviceState = {
  levelPct: 45,
  distanceCm: 90,
  motorOn: false,
  mode: 'IDLE',
  fault: 'none',
  lastStop: 'manual',
  lastStart: null,
  motorStartedAt: null,
  restEndsAt: null,
  nodeOnline: true,
  nodeBattMv: 3600,
  nodeRssi: -80,
  nodeSnr: 8,
  wifiRssi: -60,
  fw: '1.8.3',
  setupDone: true,
  updatedAt: 1000,
};

test('applies optimistic motor_on patch until newer controller state arrives', () => {
  const entry = {
    cmd: 'motor_on' as const,
    patch: { motorOn: true, mode: 'RUNNING' as const, motorStartedAt: 1500, restEndsAt: null },
    baseUpdatedAt: 1000,
    expiresAt: 6500,
  };

  const active = mergeOptimisticState(baseState, entry, 2000);
  expect(active?.motorOn).toBe(true);
  expect(active?.mode).toBe('RUNNING');

  const settled = mergeOptimisticState({ ...baseState, updatedAt: 1200, motorOn: true }, entry, 2000);
  expect(settled?.updatedAt).toBe(1200);
  expect(settled?.motorOn).toBe(true);
});

test('does not flip motorOn optimistically when tank sensor is offline (pending start)', () => {
  const entry = {
    cmd: 'motor_on' as const,
    patch: { motorOn: true, mode: 'RUNNING' as const },
    baseUpdatedAt: 1000,
    expiresAt: 6500,
  };

  const result = mergeOptimisticState({ ...baseState, nodeOnline: false }, entry, 2000);
  expect(result?.motorOn).toBe(false);
});

test('ignores expired optimistic patches', () => {
  const entry = {
    cmd: 'motor_off' as const,
    patch: { motorOn: false, mode: 'RESTING' as const },
    baseUpdatedAt: 1000,
    expiresAt: 6000,
  };

  const running = { ...baseState, motorOn: true, mode: 'RUNNING' as const };
  expect(mergeOptimisticState(running, entry, 6000)?.motorOn).toBe(true);
});
