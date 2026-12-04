// Validation rules — spec section 11. Must match the controller firmware exactly.
// Messages are i18n keys (see src/i18n/en.json → "validation").
import { z } from 'zod';

import type {
  DeviceConfig,
  DeviceInfoPatch,
  Schedule,
  ScheduleInput,
  TankSetup,
} from '@/types/aquasense';
import { HHMM_RE, hhmmToMinutes } from './time';

export const LIMITS = {
  fullCmMin: 25,
  emptyCmGapMin: 20,
  emptyCmMax: 800,
  startPctMin: 5,
  startPctMax: 80,
  stopPctMin: 50,
  stopPctMax: 100,
  stopStartGapMin: 15,
  minOffSecMin: 30,
  minOffMinUi: 1,
  minOffMaxUi: 30,
  maxRunMin: 3, // the controller's no-flow check (>= 2 min) must fit inside the max run time
  maxRunMax: 240,
  tankLitresMin: 100,
  tankLitresMax: 100000,
  pumpWattsMin: 100, // electricity cost: pump input power
  pumpWattsMax: 5000,
  pricePaiseMax: 5000, // ₹0–50 per unit (₹0: free units)
  schedulesMax: 8,
  labelMax: 30,
  fillGapMin: 30, // fill times on the same day must be at least this far apart
  fillMinMin: 4, // tank setup: minutes to fill an empty tank (same as the controller)
  fillMinMax: 160,
} as const;

const int = () => z.number().int().finite();

export const configSchema = z
  .object({
    startPct: int()
      .min(LIMITS.startPctMin, 'validation.startPctRange')
      .max(LIMITS.startPctMax, 'validation.startPctRange'),
    stopPct: int()
      .min(LIMITS.stopPctMin, 'validation.stopPctRange')
      .max(LIMITS.stopPctMax, 'validation.stopPctRange'),
    autoRefill: z.boolean(),
    fullCm: int().min(LIMITS.fullCmMin, 'validation.fullCmMin'),
    emptyCm: int().max(LIMITS.emptyCmMax, 'validation.emptyCmMax'),
    minOffSec: int()
      .min(LIMITS.minOffSecMin, 'validation.minOffRange')
      .max(LIMITS.minOffMaxUi * 60, 'validation.minOffRange'),
    maxRunMin: int()
      .min(LIMITS.maxRunMin, 'validation.maxRunRange')
      .max(LIMITS.maxRunMax, 'validation.maxRunRange'),
    updatedAt: z.number(),
    updatedBy: z.string(),
  })
  .superRefine((c, ctx) => {
    if (c.emptyCm < c.fullCm + LIMITS.emptyCmGapMin) {
      ctx.addIssue({ code: 'custom', path: ['emptyCm'], message: 'validation.emptyCmGap' });
    }
    if (c.stopPct < c.startPct + LIMITS.stopStartGapMin) {
      ctx.addIssue({ code: 'custom', path: ['stopPct'], message: 'validation.stopStartGap' });
    }
  });

/** First-time tank setup (app wizard). The controller checks the same rules on `activate`. */
export const tankSetupSchema = z
  .object({
    emptyCm: int().max(LIMITS.emptyCmMax, 'validation.emptyCmMax'),
    fullCm: int().min(LIMITS.fullCmMin, 'validation.fullCmMin'),
    fillMin: int()
      .min(LIMITS.fillMinMin, 'validation.fillMinRange')
      .max(LIMITS.fillMinMax, 'validation.fillMinRange'),
    startPct: int()
      .min(LIMITS.startPctMin, 'validation.startPctRange')
      .max(LIMITS.startPctMax, 'validation.startPctRange'),
    stopPct: int()
      .min(LIMITS.stopPctMin, 'validation.stopPctRange')
      .max(LIMITS.stopPctMax, 'validation.stopPctRange'),
    autoRefill: z.boolean(),
  })
  .superRefine((c, ctx) => {
    if (c.emptyCm < c.fullCm + LIMITS.emptyCmGapMin) {
      ctx.addIssue({ code: 'custom', path: ['emptyCm'], message: 'validation.emptyCmGap' });
    }
    if (c.stopPct < c.startPct + LIMITS.stopStartGapMin) {
      ctx.addIssue({ code: 'custom', path: ['stopPct'], message: 'validation.stopStartGap' });
    }
  });

/** Safety cut-off the controller derives from the fill time (firmware: ceil(1.5 × minutes)). */
export function maxRunForFill(fillMin: number): number {
  return Math.min(LIMITS.maxRunMax, Math.ceil(fillMin * 1.5));
}

export const tankLitresSchema = int()
  .min(LIMITS.tankLitresMin, 'validation.tankLitresRange')
  .max(LIMITS.tankLitresMax, 'validation.tankLitresRange');

export const deviceNameSchema = z.string().trim().min(1, 'validation.nameRequired').max(40);

export const DEVICE_ID_RE = /^AQS-[0-9A-F]{6}$/;
export const CLAIM_CODE_RE = /^[A-Za-z0-9]{8}$/;

/**
 * Claim codes are capitals and digits (tools/register-device.mjs). Whatever the customer types or
 * the QR holds is turned into that form: capitals, no spaces or dashes ("ft7u 6e2y" → "FT7U6E2Y").
 * The database compares the code exactly, so this must happen before every claim.
 */
export function normalizeClaimCode(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

export const claimQrSchema = z.object({
  deviceId: z.string().regex(DEVICE_ID_RE, 'validation.deviceIdFormat'),
  claim: z.string().regex(CLAIM_CODE_RE, 'validation.claimCodeFormat'),
  /** Setup hotspot password (16 lowercase hex), printed by tools/register-device.mjs. Optional. */
  hotspot: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional()
    .catch(undefined),
});

const hhmm = z.string().regex(HHMM_RE, 'validation.timeFormat');

export const scheduleInputSchema = z
  .object({
    type: z.enum(['fill', 'pause']),
    enabled: z.boolean(),
    days: z
      .array(int().min(1).max(7))
      .min(1, 'validation.daysRequired')
      .refine((d) => new Set(d).size === d.length, 'validation.daysRequired'),
    time: hhmm.optional(),
    from: hhmm.optional(),
    to: hhmm.optional(),
    label: z.string().max(LIMITS.labelMax, 'validation.labelMax').optional(),
  })
  .superRefine((s, ctx) => {
    if (s.type === 'fill' && !s.time) {
      ctx.addIssue({ code: 'custom', path: ['time'], message: 'validation.timeRequired' });
    }
    if (s.type === 'pause') {
      if (!s.from) {
        ctx.addIssue({ code: 'custom', path: ['from'], message: 'validation.timeRequired' });
      }
      if (!s.to) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'validation.timeRequired' });
      }
      if (s.from && s.to && s.from === s.to) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'validation.pauseSameTime' });
      }
    }
  });

export type FieldErrors = Partial<Record<string, string>>;

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

function toFieldErrors(error: z.ZodError): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!errors[key]) errors[key] = issue.message;
  }
  return errors;
}

/** Validate a full config. */
export function validateConfig(config: DeviceConfig): ValidationResult<DeviceConfig> {
  const r = configSchema.safeParse(config);
  return r.success ? { ok: true, value: r.data } : { ok: false, errors: toFieldErrors(r.error) };
}

/** Merge a patch onto the current config and validate the result. */
export function validateConfigPatch(
  current: DeviceConfig,
  patch: Partial<DeviceConfig>,
): ValidationResult<DeviceConfig> {
  return validateConfig({ ...current, ...patch });
}

export function validateTankSetup(input: TankSetup): ValidationResult<TankSetup> {
  const r = tankSetupSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, errors: toFieldErrors(r.error) };
}

export function validateTankLitres(v: number): string | null {
  const r = tankLitresSchema.safeParse(v);
  return r.success ? null : (r.error.issues[0]?.message ?? 'validation.tankLitresRange');
}

export const pumpWattsSchema = int()
  .min(LIMITS.pumpWattsMin, 'validation.pumpWattsRange')
  .max(LIMITS.pumpWattsMax, 'validation.pumpWattsRange');
export const pricePaiseSchema = int()
  .min(0, 'validation.priceRange')
  .max(LIMITS.pricePaiseMax, 'validation.priceRange');

export function validatePumpWatts(v: number): string | null {
  const r = pumpWattsSchema.safeParse(v);
  return r.success ? null : (r.error.issues[0]?.message ?? 'validation.pumpWattsRange');
}

export function validatePricePaise(v: number): string | null {
  const r = pricePaiseSchema.safeParse(v);
  return r.success ? null : (r.error.issues[0]?.message ?? 'validation.priceRange');
}

/** Field → i18n message for a tank info change, or null when it is fine. */
export function validateInfoPatch(patch: DeviceInfoPatch): Partial<Record<string, string>> | null {
  const errs: Partial<Record<string, string>> = {};
  if (patch.tankLitres != null) {
    const e = validateTankLitres(patch.tankLitres);
    if (e) errs.tankLitres = e;
  }
  if (patch.name != null && !patch.name.trim()) errs.name = 'validation.nameRequired';
  if (patch.pumpWatts != null) {
    const e = validatePumpWatts(patch.pumpWatts);
    if (e) errs.pumpWatts = e;
  }
  if (patch.pricePaise != null) {
    const e = validatePricePaise(patch.pricePaise);
    if (e) errs.pricePaise = e;
  }
  return Object.keys(errs).length ? errs : null;
}

export function validateScheduleInput(input: ScheduleInput): ValidationResult<ScheduleInput> {
  const r = scheduleInputSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, errors: toFieldErrors(r.error) };
}

// ---------------------------------------------------------------------------
// Pause-window geometry. Times are minutes in a week starting Monday 00:00 IST.

const WEEK = 7 * 1440;

/** Week-minute intervals [start, end) for a pause schedule; windows may cross midnight. */
export function pauseIntervals(s: Pick<ScheduleInput, 'days' | 'from' | 'to'>): [number, number][] {
  if (!s.from || !s.to) return [];
  const f = hhmmToMinutes(s.from);
  const t = hhmmToMinutes(s.to);
  const len = t > f ? t - f : 1440 - f + t;
  return s.days.map((d) => {
    const start = (d - 1) * 1440 + f;
    return [start, start + len];
  });
}

function intervalsOverlap(a: [number, number], b: [number, number]): boolean {
  // compare on a circular week: test b shifted by -WEEK, 0, +WEEK
  for (const shift of [-WEEK, 0, WEEK]) {
    if (a[0] < b[1] + shift && b[0] + shift < a[1]) return true;
  }
  return false;
}

export function pausesOverlap(
  a: Pick<ScheduleInput, 'days' | 'from' | 'to'>,
  b: Pick<ScheduleInput, 'days' | 'from' | 'to'>,
): boolean {
  const ia = pauseIntervals(a);
  const ib = pauseIntervals(b);
  return ia.some((x) => ib.some((y) => intervalsOverlap(x, y)));
}

/** True if week-minute `wm` falls inside the pause schedule. */
export function inPause(s: Pick<ScheduleInput, 'days' | 'from' | 'to'>, wm: number): boolean {
  return pauseIntervals(s).some(([a, b]) => {
    for (const shift of [-WEEK, 0]) {
      if (wm - shift >= a && wm - shift < b) return true;
    }
    return false;
  });
}

/** Is the given IST day (1..7) + minute inside any enabled pause window? */
export function isInPauseWindow(schedules: Schedule[], day: number, minute: number): boolean {
  const wm = (day - 1) * 1440 + minute;
  return schedules.some((s) => s.type === 'pause' && s.enabled && inPause(s, wm));
}

/** S3 warning: does this fill fall inside an enabled pause window (any of its days)? */
export function fillInsidePause(
  fill: Pick<ScheduleInput, 'days' | 'time'>,
  others: Pick<Schedule, 'type' | 'enabled' | 'days' | 'from' | 'to'>[],
): boolean {
  if (!fill.time) return false;
  const m = hhmmToMinutes(fill.time);
  return fill.days.some((d) =>
    others.some((s) => s.type === 'pause' && s.enabled && inPause(s, (d - 1) * 1440 + m)),
  );
}

/**
 * Do two fill times run within `LIMITS.fillGapMin` minutes of each other on some day? Compared on a
 * circular week, so 23:50 Monday and 00:10 Tuesday are 20 minutes apart.
 */
export function fillsTooClose(
  a: Pick<ScheduleInput, 'days' | 'time'>,
  b: Pick<ScheduleInput, 'days' | 'time'>,
): boolean {
  if (!a.time || !b.time) return false;
  const ma = hhmmToMinutes(a.time);
  const mb = hhmmToMinutes(b.time);
  return a.days.some((da) =>
    b.days.some((db) => {
      const diff = Math.abs((da - 1) * 1440 + ma - ((db - 1) * 1440 + mb));
      return Math.min(diff, WEEK - diff) < LIMITS.fillGapMin;
    }),
  );
}

/**
 * Validate a schedule against the rest of the device's schedules: max 8, pause windows must not
 * overlap each other, and switched-on fill times must be at least 30 minutes apart (two fills that
 * close would only make the second one skip, because the tank is still full or the pump resting).
 * `editingId` is the id of the schedule being replaced (if editing).
 */
export function validateScheduleSet(
  input: ScheduleInput,
  existing: Schedule[],
  editingId?: string,
): ValidationResult<ScheduleInput> {
  const base = validateScheduleInput(input);
  if (!base.ok) return base;
  const others = existing.filter((s) => s.id !== editingId);
  if (others.length + 1 > LIMITS.schedulesMax) {
    return { ok: false, errors: { _: 'validation.schedulesMax' } };
  }
  if (input.type === 'pause') {
    const clash = others.some((s) => s.type === 'pause' && pausesOverlap(input, s));
    if (clash) return { ok: false, errors: { _: 'validation.pauseOverlap' } };
  }
  if (input.type === 'fill' && input.enabled) {
    const clash = others.some((s) => s.type === 'fill' && s.enabled && fillsTooClose(input, s));
    if (clash) return { ok: false, errors: { time: 'validation.fillTooClose' } };
  }
  return base;
}
