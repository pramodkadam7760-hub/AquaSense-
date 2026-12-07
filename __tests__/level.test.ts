import {
  batteryPct,
  isOffline,
  levelColor,
  litres,
  mixHex,
  motorAction,
  motorOnRejection,
} from '@/lib/level';
import type { DeviceConfig, DeviceState } from '@/types/aquasense';

const NOW = 1_800_000_000_000;

const config: DeviceConfig = {
  startPct: 30,
  stopPct: 95,
  autoRefill: true,
  fullCm: 25,
  emptyCm: 150,
  minOffSec: 180,
  maxRunMin: 30,
  updatedAt: NOW,
  updatedBy: 'u',
};

function state(p: Partial<DeviceState> = {}): DeviceState {
  return {
    levelPct: 50,
    distanceCm: 90,
    motorOn: false,
    mode: 'IDLE',
    fault: 'none',
    lastStop: 'none',
    lastStart: null,
    motorStartedAt: null,
    restEndsAt: null,
    nodeOnline: true,
    nodeBattMv: 3450,
    nodeRssi: -96,
    nodeSnr: 7,
    wifiRssi: -60,
    fw: '1.0.0',
    setupDone: true,
    updatedAt: NOW,
    ...p,
  };
}

describe('derived values', () => {
  it('litres rounds level × capacity', () => {
    expect(litres(62, 1000)).toBe(620);
    expect(litres(33.3, 1000)).toBe(333);
    expect(litres(0, 1500)).toBe(0);
  });

  it('battery % maps 3.0 V → 0 and 3.6 V → 100, clamped', () => {
    expect(batteryPct(3000)).toBe(0);
    expect(batteryPct(3600)).toBe(100);
    expect(batteryPct(3300)).toBe(50);
    expect(batteryPct(2800)).toBe(0);
    expect(batteryPct(4000)).toBe(100);
  });

  it('offline after more than 180 s', () => {
    expect(isOffline(state({ updatedAt: NOW - 180_000 }), NOW)).toBe(false);
    expect(isOffline(state({ updatedAt: NOW - 180_001 }), NOW)).toBe(true);
    expect(isOffline(null, NOW)).toBe(true);
  });
});

describe('motorAction (H4 order)', () => {
  const block = (s: DeviceState | null) => {
    const a = motorAction(s, config, NOW);
    return a.action === 'blocked' ? a.block.kind : a.action;
  };

  it('motorOn → stop', () => {
    expect(block(state({ motorOn: true, mode: 'RUNNING' }))).toBe('stop');
  });
  it('1. offline wins over everything else', () => {
    expect(block(state({ updatedAt: NOW - 200_000, mode: 'FAULT', fault: 'SENSOR' }))).toBe(
      'offline',
    );
    expect(block(state({ updatedAt: NOW - 200_000, motorOn: true, mode: 'RUNNING' }))).toBe(
      'offline',
    );
    expect(block(null)).toBe('offline');
  });
  it('2. startup delay', () => {
    expect(block(state({ mode: 'STARTUP_DELAY', nodeOnline: false }))).toBe('startup');
  });
  it('3. fault, and latched faults (MAX_RUN, NO_FLOW, POWER) become reset', () => {
    expect(block(state({ mode: 'FAULT', fault: 'LINK_LOST', nodeOnline: false }))).toBe('fault');
    expect(block(state({ mode: 'FAULT', fault: 'SENSOR' }))).toBe('fault');
    expect(block(state({ mode: 'FAULT', fault: 'MAX_RUN' }))).toBe('reset_fault');
    expect(block(state({ mode: 'FAULT', fault: 'NO_FLOW' }))).toBe('reset_fault');
    expect(block(state({ mode: 'FAULT', fault: 'POWER' }))).toBe('reset_fault');
  });
  it('4. node offline before level checks', () => {
    expect(block(state({ nodeOnline: false, levelPct: null }))).toBe('node_offline');
  });
  it('5. level unknown', () => {
    expect(block(state({ levelPct: null }))).toBe('level_unknown');
  });
  it('6. tank full at ≥ stopPct', () => {
    expect(block(state({ levelPct: 95 }))).toBe('tank_full');
    expect(block(state({ levelPct: 94 }))).toBe('start');
  });
  it('7. resting with countdown', () => {
    const a = motorAction(state({ mode: 'RESTING', restEndsAt: NOW + 135_000 }), config, NOW);
    expect(a).toEqual({ action: 'blocked', block: { kind: 'resting', remainingSec: 135 } });
    expect(block(state({ mode: 'RESTING', restEndsAt: NOW - 1 }))).toBe('start');
  });
});

describe('motorOnRejection (controller)', () => {
  it('rejects in order and allows otherwise', () => {
    expect(motorOnRejection(state({ motorOn: true }), config, NOW, false)).toBe('already_running');
    expect(motorOnRejection(state({ mode: 'STARTUP_DELAY' }), config, NOW, false)).toBe(
      'startup_delay',
    );
    expect(motorOnRejection(state({ mode: 'FAULT' }), config, NOW, false)).toBe('fault');
    expect(motorOnRejection(state({ nodeOnline: false }), config, NOW, false)).toBe('node_offline');
    expect(motorOnRejection(state({ levelPct: null }), config, NOW, false)).toBe('level_unknown');
    expect(motorOnRejection(state({ levelPct: 96 }), config, NOW, false)).toBe('tank_full');
    expect(
      motorOnRejection(state({ mode: 'RESTING', restEndsAt: NOW + 1000 }), config, NOW, false),
    ).toBe('resting');
    expect(motorOnRejection(state(), config, NOW, true)).toBe('pause_window');
    expect(motorOnRejection(state(), config, NOW, false)).toBeNull();
  });
});

describe('levelColor', () => {
  const c = { low: '#ff0000', mid: '#ffaa00', full: '#00aaaa' };
  it('is red below start, amber between, teal at stop', () => {
    expect(levelColor(10, 30, 95, c)).toBe('#ff0000');
    expect(levelColor(55, 30, 95, c)).toBe('#ffaa00');
    expect(levelColor(95, 30, 95, c)).toBe('#00aaaa');
  });
  it('blends around the thresholds', () => {
    expect(levelColor(30, 30, 95, c)).toBe(mixHex('#ff0000', '#ffaa00', 0.5));
  });
});
