import {
  fillInsidePause,
  isInPauseWindow,
  claimQrSchema,
  maxRunForFill,
  pausesOverlap,
  validateConfig,
  validateScheduleInput,
  validateScheduleSet,
  validateTankLitres,
  validateTankSetup,
} from '@/lib/validation';
import { CLAIM_CODE_RE, normalizeClaimCode } from '@/lib/validation';
import type { DeviceConfig, Schedule, ScheduleInput } from '@/types/aquasense';

const base: DeviceConfig = {
  startPct: 30,
  stopPct: 95,
  autoRefill: true,
  fullCm: 25,
  emptyCm: 150,
  minOffSec: 180,
  maxRunMin: 30,
  updatedAt: 0,
  updatedBy: 'u',
};

const errorsFor = (patch: Partial<DeviceConfig>) => {
  const r = validateConfig({ ...base, ...patch });
  return r.ok ? {} : r.errors;
};

describe('config rules (section 11)', () => {
  it('accepts the default config', () => {
    expect(validateConfig(base).ok).toBe(true);
  });
  it('fullCm ≥ 25', () => {
    expect(errorsFor({ fullCm: 24 }).fullCm).toBe('validation.fullCmMin');
    expect(errorsFor({ fullCm: 25 }).fullCm).toBeUndefined();
  });
  it('emptyCm ≥ fullCm + 20 and ≤ 800', () => {
    expect(errorsFor({ fullCm: 40, emptyCm: 59 }).emptyCm).toBe('validation.emptyCmGap');
    expect(errorsFor({ fullCm: 40, emptyCm: 60 }).emptyCm).toBeUndefined();
    expect(errorsFor({ emptyCm: 801 }).emptyCm).toBe('validation.emptyCmMax');
  });
  it('startPct 5–80', () => {
    expect(errorsFor({ startPct: 4 }).startPct).toBeDefined();
    expect(errorsFor({ startPct: 81, stopPct: 100 }).startPct).toBeDefined();
    expect(errorsFor({ startPct: 5 }).startPct).toBeUndefined();
  });
  it('stopPct 50–100 and ≥ startPct + 15', () => {
    expect(errorsFor({ stopPct: 49, startPct: 10 }).stopPct).toBeDefined();
    expect(errorsFor({ stopPct: 101 }).stopPct).toBeDefined();
    expect(errorsFor({ startPct: 60, stopPct: 74 }).stopPct).toBe('validation.stopStartGap');
    expect(errorsFor({ startPct: 60, stopPct: 75 }).stopPct).toBeUndefined();
  });
  it('minOffSec ≥ 30 (UI 1–30 min)', () => {
    expect(errorsFor({ minOffSec: 29 }).minOffSec).toBeDefined();
    expect(errorsFor({ minOffSec: 30 }).minOffSec).toBeUndefined();
    expect(errorsFor({ minOffSec: 1801 }).minOffSec).toBeDefined();
  });
  it('maxRunMin 1–240', () => {
    expect(errorsFor({ maxRunMin: 0 }).maxRunMin).toBeDefined();
    expect(errorsFor({ maxRunMin: 241 }).maxRunMin).toBeDefined();
    expect(errorsFor({ maxRunMin: 240 }).maxRunMin).toBeUndefined();
  });
  it('tankLitres 100–100000', () => {
    expect(validateTankLitres(99)).not.toBeNull();
    expect(validateTankLitres(100)).toBeNull();
    expect(validateTankLitres(100000)).toBeNull();
    expect(validateTankLitres(100001)).not.toBeNull();
  });
});

const fill = (p: Partial<ScheduleInput> = {}): ScheduleInput => ({
  type: 'fill',
  enabled: true,
  days: [1, 2, 3, 4, 5],
  time: '06:00',
  ...p,
});
const pause = (p: Partial<ScheduleInput> = {}): ScheduleInput => ({
  type: 'pause',
  enabled: true,
  days: [1, 2, 3, 4, 5, 6, 7],
  from: '22:00',
  to: '05:30',
  ...p,
});
const saved = (s: ScheduleInput, id: string): Schedule => ({ ...s, id, updatedAt: 0 });

describe('schedule rules', () => {
  it('fill needs a time, pause needs from/to, days non-empty', () => {
    expect(validateScheduleInput(fill()).ok).toBe(true);
    expect(validateScheduleInput(fill({ time: undefined })).ok).toBe(false);
    expect(validateScheduleInput(fill({ time: '24:00' })).ok).toBe(false);
    expect(validateScheduleInput(fill({ days: [] })).ok).toBe(false);
    expect(validateScheduleInput(pause({ to: undefined })).ok).toBe(false);
    expect(validateScheduleInput(pause({ from: '10:00', to: '10:00' })).ok).toBe(false);
    expect(validateScheduleInput(fill({ label: 'x'.repeat(31) })).ok).toBe(false);
  });

  it('max 8 schedules per device', () => {
    const existing = Array.from({ length: 8 }, (_, i) =>
      saved(fill({ time: `0${i}:00` }), `s${i}`),
    );
    expect(validateScheduleSet(fill(), existing).ok).toBe(false);
    // editing one of the 8 is fine
    expect(validateScheduleSet(fill({ time: '03:15' }), existing, 's3').ok).toBe(true);
  });

  it('switched-on fill times on a shared day must be at least 30 minutes apart', () => {
    const existing = [saved(fill({ time: '06:00', days: [1, 2, 3] }), 'a')];
    const at = (time: string, days = [1]) => validateScheduleSet(fill({ time, days }), existing);
    expect(at('06:00').ok).toBe(false); // same time
    expect(at('06:20').ok).toBe(false);
    expect(at('05:40').ok).toBe(false);
    const r = at('06:29');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.time).toBe('validation.fillTooClose');
    expect(at('06:30').ok).toBe(true);
    expect(at('06:00', [4, 5]).ok).toBe(true); // different days
    // editing the same schedule never clashes with itself
    expect(validateScheduleSet(fill({ time: '06:10', days: [1] }), existing, 'a').ok).toBe(true);
    // a switched-off fill does not count, and saving one switched off is allowed
    const off = [saved(fill({ time: '06:00', days: [1], enabled: false }), 'b')];
    expect(validateScheduleSet(fill({ time: '06:05', days: [1] }), off).ok).toBe(true);
    expect(
      validateScheduleSet(fill({ time: '06:05', days: [1], enabled: false }), existing).ok,
    ).toBe(true);
  });

  it('fill gap also works across midnight and the end of the week', () => {
    const late = [saved(fill({ time: '23:50', days: [7] }), 'z')]; // Sunday night
    expect(validateScheduleSet(fill({ time: '00:10', days: [1] }), late).ok).toBe(false);
    expect(validateScheduleSet(fill({ time: '00:20', days: [1] }), late).ok).toBe(true);
    expect(validateScheduleSet(fill({ time: '00:10', days: [3] }), late).ok).toBe(true);
  });

  it('pause windows on the same day must not overlap (incl. across midnight)', () => {
    expect(pausesOverlap(pause(), pause({ from: '04:00', to: '06:00' }))).toBe(true);
    expect(pausesOverlap(pause(), pause({ from: '05:30', to: '07:00' }))).toBe(false);
    expect(pausesOverlap(pause({ days: [1] }), pause({ days: [3] }))).toBe(false);
    // Sunday 22:00 → Monday 05:30 overlaps a Monday 01:00–02:00 window
    expect(
      pausesOverlap(pause({ days: [7] }), pause({ days: [1], from: '01:00', to: '02:00' })),
    ).toBe(true);
    const r = validateScheduleSet(pause({ from: '23:00', to: '23:30' }), [saved(pause(), 'p1')]);
    expect(r.ok).toBe(false);
  });

  it('detects a fill inside an enabled pause window', () => {
    const p = saved(pause(), 'p1');
    expect(fillInsidePause(fill({ time: '05:00' }), [p])).toBe(true);
    expect(fillInsidePause(fill({ time: '06:00' }), [p])).toBe(false);
    expect(fillInsidePause(fill({ time: '05:00' }), [{ ...p, enabled: false }])).toBe(false);
  });

  it('isInPauseWindow handles the after-midnight part on the next day', () => {
    const p = [saved(pause({ days: [1] }), 'p1')]; // Mon 22:00 → Tue 05:30
    expect(isInPauseWindow(p, 1, 23 * 60)).toBe(true);
    expect(isInPauseWindow(p, 2, 5 * 60)).toBe(true);
    expect(isInPauseWindow(p, 2, 6 * 60)).toBe(false);
    expect(isInPauseWindow(p, 1, 5 * 60)).toBe(false);
  });
});

describe('tank setup (app wizard)', () => {
  const ok = {
    emptyCm: 160,
    fullCm: 30,
    fillMin: 20,
    startPct: 30,
    stopPct: 95,
    autoRefill: false,
  };
  it('accepts a normal setup', () => {
    expect(validateTankSetup(ok).ok).toBe(true);
  });
  it('uses the same limits as the controller', () => {
    const err = (p: Partial<typeof ok>) => {
      const r = validateTankSetup({ ...ok, ...p });
      return r.ok ? null : r.errors;
    };
    expect(err({ fullCm: 20 })?.fullCm).toBe('validation.fullCmMin');
    expect(err({ emptyCm: 40 })?.emptyCm).toBe('validation.emptyCmGap');
    expect(err({ emptyCm: 900 })?.emptyCm).toBe('validation.emptyCmMax');
    expect(err({ fillMin: 3 })?.fillMin).toBe('validation.fillMinRange');
    expect(err({ fillMin: 161 })?.fillMin).toBe('validation.fillMinRange');
    expect(err({ startPct: 85, stopPct: 95 })?.startPct).toBe('validation.startPctRange');
    expect(err({ startPct: 50, stopPct: 60 })?.stopPct).toBe('validation.stopStartGap');
  });
  it('derives the safety cut-off like the firmware (ceil 1.5 x, max 240)', () => {
    expect(maxRunForFill(4)).toBe(6);
    expect(maxRunForFill(15)).toBe(23);
    expect(maxRunForFill(160)).toBe(240);
  });
});

describe('controller QR code', () => {
  it('reads the setup hotspot password when present, and works without it', () => {
    const qr = { deviceId: 'AQS-0A1B2C', claim: 'ABC12345', hotspot: '0123456789abcdef' };
    expect(claimQrSchema.parse(qr).hotspot).toBe('0123456789abcdef');
    expect(claimQrSchema.parse({ ...qr, hotspot: undefined }).hotspot).toBeUndefined();
    expect(claimQrSchema.parse({ ...qr, hotspot: 'NOT-A-KEY' }).hotspot).toBeUndefined();
  });
});

describe('claim codes', () => {
  it('turns what the customer types into the stored form', () => {
    expect(normalizeClaimCode('abcd2345')).toBe('ABCD2345');
    expect(normalizeClaimCode(' ABCD-2345 ')).toBe('ABCD2345');
    expect(normalizeClaimCode('abcd 2345')).toBe('ABCD2345');
    expect(CLAIM_CODE_RE.test(normalizeClaimCode('abcd-2345'))).toBe(true);
    expect(CLAIM_CODE_RE.test(normalizeClaimCode('abcd234'))).toBe(false);
  });
});
