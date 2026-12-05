import { istParts } from '@/lib/time';
import {
  applyCommand,
  clearEvents,
  createWorld,
  factoryReset,
  forceFault,
  setDebugFlag,
  setLevel,
  tick,
  writeSchedules,
  type SimWorld,
} from '@/services/mockSimulation';

// Monday 2026-11-23 00:00 IST
const T0 = Date.UTC(2026, 10, 22, 18, 30);

function world(level = 50): SimWorld {
  return createWorld({
    deviceId: 'AQS-TEST01',
    name: 'T',
    tankLitres: 1000,
    ownerUid: 'u',
    now: T0,
    initialLevel: level,
  });
}

/** Advance in 1 s ticks; returns the new time. */
function run(w: SimWorld, from: number, ms: number): number {
  let t = from;
  const end = from + ms;
  while (t < end) {
    t = Math.min(end, t + 1000);
    tick(w, t);
  }
  return t;
}

/** Advance in 1 s ticks until `cond` holds (max `limitMs`); returns the new time. */
function runUntil(w: SimWorld, from: number, cond: () => boolean, limitMs = 600_000): number {
  let t = from;
  while (!cond()) {
    if (t - from > limitMs) throw new Error('condition never met');
    t += 1000;
    tick(w, t);
  }
  return t;
}

const types = (w: SimWorld) => w.events.map((e) => e.type);

describe('mock controller state machine (section 13)', () => {
  it('sanity: T0 is Monday midnight IST', () => {
    expect(istParts(T0)).toMatchObject({ day: 1, minute: 0 });
  });

  it('boots in STARTUP_DELAY for 10 s then goes IDLE, logging device_boot', () => {
    const w = world();
    expect(w.published?.mode).toBe('STARTUP_DELAY');
    let t = run(w, T0, 9000);
    expect(w.live.mode).toBe('STARTUP_DELAY');
    t = run(w, t, 1000);
    expect(w.live.mode).toBe('IDLE');
    expect(types(w)).toContain('device_boot');
    expect(applyCommand(w, 'motor_on', t)?.status).toBe('done');
  });

  it('rejects motor_on during startup delay', () => {
    const w = world();
    expect(applyCommand(w, 'motor_on', T0 + 1000)).toEqual({
      status: 'rejected',
      reason: 'startup_delay',
    });
  });

  it('drains ~1 % per 20 s with the motor off', () => {
    const w = world(50);
    run(w, T0, 200_000);
    expect(w.live.levelPct).toBe(40);
  });

  it('auto-starts at ≤ startPct, stops at ≥ stopPct, rests minOff/10, then IDLE', () => {
    const w = world(31);
    let t = runUntil(w, T0, () => w.live.motorOn);
    expect(w.live.levelPct).toBeLessThanOrEqual(30);
    expect(w.live.lastStart).toBe('level_low');
    const startedAt = t;
    // fills ~1 % per 3 s: 30 → 95 takes ~195 s
    t = runUntil(w, t, () => !w.live.motorOn);
    expect((t - startedAt) / 1000).toBeGreaterThan(180);
    expect((t - startedAt) / 1000).toBeLessThan(210);
    expect(w.live.lastStop).toBe('tank_full');
    expect(w.live.mode).toBe('RESTING');
    expect(applyCommand(w, 'motor_on', t)?.reason).toBe('tank_full');
    setLevel(w, 50, t);
    expect(applyCommand(w, 'motor_on', t)?.reason).toBe('resting');
    t = run(w, t, 18_000); // 180 s / 10
    expect(w.live.mode).toBe('IDLE');
    const off = w.events.find((e) => e.type === 'motor_off');
    expect(off?.stopReason).toBe('tank_full');
    expect(off?.ranSec).toBeGreaterThan(150);
  });

  it('manual start/stop and command rejections', () => {
    const w = world(50);
    let t = run(w, T0, 11_000);
    expect(applyCommand(w, 'motor_off', t)).toEqual({ status: 'rejected', reason: 'not_running' });
    expect(applyCommand(w, 'reset_fault', t)).toEqual({ status: 'rejected', reason: 'no_fault' });
    expect(applyCommand(w, 'motor_on', t)).toEqual({ status: 'done' });
    expect(w.live.lastStart).toBe('manual_app');
    expect(applyCommand(w, 'motor_on', t)?.reason).toBe('already_running');
    t = run(w, t, 5000);
    expect(applyCommand(w, 'motor_off', t)).toEqual({ status: 'done' });
    expect(w.live.lastStop).toBe('manual');
    expect(w.live.mode).toBe('RESTING');
  });

  it('node offline while running → LINK_LOST fault, clears when node returns', () => {
    const w = world(50);
    let t = run(w, T0, 11_000);
    applyCommand(w, 'motor_on', t);
    setDebugFlag(w, 'nodeOffline', true, t);
    expect(w.live.mode).toBe('FAULT');
    expect(w.live.fault).toBe('LINK_LOST');
    expect(w.live.lastStop).toBe('link_lost');
    expect(applyCommand(w, 'motor_on', t)?.reason).toBe('fault');
    expect(applyCommand(w, 'reset_fault', t)?.reason).toBe('fault');
    t = run(w, t, 2000);
    setDebugFlag(w, 'nodeOffline', false, t);
    expect(w.live.fault).toBe('none');
    expect(types(w)).toEqual(
      expect.arrayContaining(['node_offline', 'node_online', 'fault_raised', 'fault_cleared']),
    );
  });

  it('node offline while idle → motor_on rejected node_offline; level unknown → level_unknown', () => {
    const w = world(50);
    const t = run(w, T0, 11_000);
    setDebugFlag(w, 'nodeOffline', true, t);
    expect(applyCommand(w, 'motor_on', t)?.reason).toBe('node_offline');
    setDebugFlag(w, 'nodeOffline', false, t);
    setDebugFlag(w, 'levelUnknown', true, t);
    expect(w.published?.levelPct).toBeNull();
    expect(applyCommand(w, 'motor_on', t)?.reason).toBe('level_unknown');
  });

  it('MAX_RUN needs a user reset', () => {
    const w = world(50);
    w.config = { ...w.config, maxRunMin: 1, stopPct: 100 };
    let t = run(w, T0, 11_000);
    applyCommand(w, 'motor_on', t);
    t = run(w, t, 61_000);
    expect(w.live.fault).toBe('MAX_RUN');
    t = run(w, t, 60_000);
    expect(w.live.fault).toBe('MAX_RUN'); // does not clear by itself
    expect(applyCommand(w, 'reset_fault', t)).toEqual({ status: 'done' });
    expect(w.live.mode).not.toBe('FAULT');
  });

  it('forced SENSOR fault clears once readings return', () => {
    const w = world(50);
    let t = run(w, T0, 11_000);
    forceFault(w, 'SENSOR', t);
    expect(w.live.mode).toBe('FAULT');
    setDebugFlag(w, 'levelUnknown', false, t);
    t = run(w, t, 1000);
    expect(w.live.fault).toBe('none');
  });

  it('runs fill schedules at their IST time and logs schedule_skipped when it cannot', () => {
    const w = world(60);
    writeSchedules(w, [
      { id: 'f1', type: 'fill', enabled: true, days: [1], time: '00:01', updatedAt: T0 },
    ]);
    run(w, T0, 70_000);
    const on = w.events.find((e) => e.type === 'motor_on');
    expect(on?.startReason).toBe('schedule');
    expect(on?.scheduleId).toBe('f1');

    const full = world(100);
    writeSchedules(full, [
      { id: 'f1', type: 'fill', enabled: true, days: [1], time: '00:01', updatedAt: T0 },
    ]);
    run(full, T0, 70_000);
    const skipped = full.events.find((e) => e.type === 'schedule_skipped');
    expect(skipped?.skipReason).toBe('tank_full');
  });

  it('a scheduled fill waits for the rest time (up to 10 min) instead of skipping', () => {
    const w = world(30);
    w.opts = { ...w.opts, restDivisor: 1 }; // the real 3-minute rest (the demo shortens it)
    w.appliedConfig = { ...w.appliedConfig, autoRefill: false };
    w.config = { ...w.config, autoRefill: false };
    let t = run(w, T0, 11_000); // start-up delay over
    applyCommand(w, 'motor_on', t);
    t = runUntil(w, t, () => w.live.mode === 'RESTING'); // tank full, now resting 3 min
    setLevel(w, 40, t); // the house used some water
    const { minute } = istParts(t);
    const hh = String(Math.floor((minute + 1) / 60)).padStart(2, '0');
    const mm = String((minute + 1) % 60).padStart(2, '0');
    writeSchedules(w, [
      { id: 'f1', type: 'fill', enabled: true, days: [1], time: `${hh}:${mm}`, updatedAt: T0 },
    ]);
    t = runUntil(w, t, () => w.published?.scheduleWait?.reason === 'resting');
    expect(w.published?.scheduleWait?.scheduleId).toBe('f1');
    t = runUntil(w, t, () => w.events.some((e) => e.type === 'motor_on' && e.scheduleId === 'f1'));
    t = run(w, t, 61_000);
    expect(w.published?.scheduleWait ?? null).toBeNull();
    expect(w.events.some((e) => e.type === 'schedule_skipped')).toBe(false);
  });

  it('skips a scheduled fill when the tank is within 5 % of Stop, and runs each fill once a day', () => {
    const w = world(99); // stop is 95; the demo tank drains about 6 % a minute, ~93 % at 00:01
    w.appliedConfig = { ...w.appliedConfig, autoRefill: false };
    w.config = { ...w.config, autoRefill: false };
    writeSchedules(w, [
      { id: 'f1', type: 'fill', enabled: true, days: [1], time: '00:01', updatedAt: T0 },
    ]);
    run(w, T0, 15 * 60_000);
    const skips = w.events.filter((e) => e.type === 'schedule_skipped');
    expect(skips).toHaveLength(1);
    expect(skips[0]?.skipReason).toBe('tank_full');
    expect(w.events.some((e) => e.type === 'motor_on' && e.scheduleId === 'f1')).toBe(false);
  });

  it('a schedule edited to a later time runs again the same day', () => {
    const w = world(60);
    w.appliedConfig = { ...w.appliedConfig, autoRefill: false };
    w.config = { ...w.config, autoRefill: false };
    const fill = (time: string) => ({
      id: 'f1',
      type: 'fill' as const,
      enabled: true,
      days: [1],
      time,
      updatedAt: T0,
    });
    writeSchedules(w, [fill('00:01')]);
    let t = runUntil(w, T0, () => w.live.motorOn); // 00:01 fill ran
    t = runUntil(w, t, () => !w.live.motorOn, 900_000);
    setLevel(w, 50, t);
    writeSchedules(w, [fill('00:20')]); // same schedule, new time
    t = runUntil(w, t, () => w.live.motorOn, 1_800_000);
    const starts = w.events.filter((e) => e.type === 'motor_on' && e.scheduleId === 'f1');
    expect(starts).toHaveLength(2);
    expect(istParts(starts[1]!.at).minute).toBeGreaterThanOrEqual(20);
  });

  it('reports the key of the schedules it holds', () => {
    const w = world(50);
    writeSchedules(w, [
      { id: 'f1', type: 'fill', enabled: true, days: [1], time: '06:00', updatedAt: 42 },
    ]);
    run(w, T0, 2000);
    expect(w.published?.schedulesKey).toBe('1:42');
  });

  it('pause window blocks auto refill and manual start', () => {
    const w = world(25);
    writeSchedules(w, [
      {
        id: 'p1',
        type: 'pause',
        enabled: true,
        days: [7],
        from: '22:00',
        to: '05:30',
        updatedAt: T0,
      },
    ]);
    const t = run(w, T0, 15_000);
    expect(w.live.motorOn).toBe(false);
    expect(applyCommand(w, 'motor_on', t)?.reason).toBe('pause_window');
  });

  it('device offline: state stops syncing, commands get no answer, events queue until back', () => {
    const w = world(50);
    let t = run(w, T0, 11_000);
    setDebugFlag(w, 'deviceOffline', true, t);
    const frozen = w.published?.updatedAt;
    t = run(w, t, 120_000);
    expect(w.published?.updatedAt).toBe(frozen);
    expect(applyCommand(w, 'motor_on', t)).toBeNull();
    setDebugFlag(w, 'nodeOffline', true, t);
    expect(w.pendingEvents.length).toBeGreaterThan(0);
    setDebugFlag(w, 'deviceOffline', false, t);
    expect(w.pendingEvents.length).toBe(0);
    expect(w.published?.updatedAt).toBe(t);
  });

  it('config changes are applied and published (T8 "Applied")', () => {
    const w = world(50);
    const t = run(w, T0, 11_000);
    const before = w.published?.updatedAt ?? 0;
    w.config = { ...w.config, startPct: 40 };
    tick(w, t + 1000);
    expect(w.appliedConfig.startPct).toBe(40);
    expect(w.published?.updatedAt).toBeGreaterThan(before);
  });
});

describe('tank setup in the app (activate)', () => {
  const setup = {
    emptyCm: 160,
    fullCm: 30,
    fillMin: 20,
    startPct: 25,
    stopPct: 90,
    autoRefill: true,
  };

  it('an unset tank never runs the pump, even when low', () => {
    const w = world(10);
    let t = run(w, T0, 30_000);
    factoryReset(w, t);
    t = run(w, t, 120_000);
    expect(w.live.setupDone).toBe(false);
    expect(w.live.motorOn).toBe(false);
    expect(applyCommand(w, 'motor_on', t)).toEqual({ status: 'rejected', reason: 'startup_delay' });
  });

  it('activate saves the setup, shares it and allows the pump', () => {
    const w = world(50);
    let t = run(w, T0, 30_000);
    factoryReset(w, t);
    t = run(w, t, 5_000);
    expect(applyCommand(w, 'activate', t, setup)).toEqual({ status: 'done' });
    expect(w.live.setupDone).toBe(true);
    expect(w.config).toMatchObject({
      emptyCm: 160,
      fullCm: 30,
      startPct: 25,
      stopPct: 90,
      maxRunMin: 30,
    });
    expect(w.config.updatedBy).toBe('device_AQS-TEST01');
    expect(applyCommand(w, 'activate', t, setup)).toEqual({
      status: 'rejected',
      reason: 'already_set_up',
    });
  });

  it('refuses without a sensor reading or with bad values', () => {
    const w = world(50);
    let t = run(w, T0, 30_000);
    factoryReset(w, t);
    setDebugFlag(w, 'nodeOffline', true, t);
    t = run(w, t, 2_000);
    expect(applyCommand(w, 'activate', t, setup)).toEqual({
      status: 'rejected',
      reason: 'no_reading',
    });
    setDebugFlag(w, 'nodeOffline', false, t);
    t = run(w, t, 2_000);
    expect(applyCommand(w, 'activate', t, { ...setup, fullCm: 150 })).toEqual({
      status: 'rejected',
      reason: 'invalid_settings',
    });
    expect(w.live.setupDone).toBe(false);
  });
});

describe('factory reset from the app', () => {
  it('stops the pump and asks for the tank setup again', () => {
    const w = world(10);
    const t = run(w, T0, 60_000);
    expect(w.live.motorOn).toBe(true); // auto refill at 10 %
    expect(applyCommand(w, 'factory_reset', t)).toEqual({ status: 'done' });
    expect(w.live.motorOn).toBe(false);
    expect(w.live.setupDone).toBe(false);
    expect(w.live.mode).toBe('STARTUP_DELAY');
  });

  it('clearEvents removes stored and pending events and bumps the events version', () => {
    const w = world(10);
    run(w, T0, 60_000);
    expect(w.events.length).toBeGreaterThan(0);
    const before = w.versions.events;
    clearEvents(w);
    expect(w.events).toEqual([]);
    expect(w.pendingEvents).toEqual([]);
    expect(w.versions.events).toBe(before + 1);
  });
});
