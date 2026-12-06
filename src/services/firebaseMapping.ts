// Pure helpers for the Firebase services: turn raw Realtime Database values into the app's types
// (spec 6.2) without trusting them, and map Firebase error codes to the app's own codes.
// No Firebase imports here, so it is unit-tested in Jest.
import { z } from 'zod';

import { DEFAULT_CONFIG } from '@/lib/defaults';
import { scheduleInputSchema } from '@/lib/validation';
import type {
  CommandResult,
  DeviceConfig,
  DeviceEvent,
  DeviceInfo,
  DeviceMember,
  LevelLog,
  DeviceState,
  EventType,
  Fault,
  FirmwareRelease,
  MemberRole,
  RejectReason,
  Schedule,
  ShareInvite,
  StopReason,
} from '@/types/aquasense';
import type { AuthErrorCode } from './AuthService';
import type { ServiceErrorCode } from './DeviceService';

const num = z.number().finite();
const numOrNull = num.nullable().catch(null);
const str = z.string();

const MODES = ['STARTUP_DELAY', 'IDLE', 'RUNNING', 'RESTING', 'FAULT'] as const;
const FAULTS = [
  'none',
  'LINK_LOST',
  'SENSOR',
  'MAX_RUN',
  'NO_FLOW',
  'POWER',
] as const satisfies readonly Fault[];
const STOPS = [
  'none',
  'tank_full',
  'manual',
  'link_lost',
  'sensor',
  'max_run',
  'no_flow',
  'schedule_pause',
] as const satisfies readonly StopReason[];
const STARTS = ['level_low', 'schedule', 'manual_app', 'manual_local'] as const;
const REJECTS = [
  'tank_full',
  'resting',
  'fault',
  'node_offline',
  'level_unknown',
  'already_running',
  'not_running',
  'no_fault',
  'startup_delay',
  'pause_window',
  'already_set_up',
  'not_paired',
  'no_reading',
  'invalid_settings',
] as const satisfies readonly RejectReason[];
const EVENT_TYPES = [
  'motor_on',
  'motor_off',
  'fault_raised',
  'fault_cleared',
  'schedule_skipped',
  'node_battery_low',
  'node_offline',
  'node_online',
  'device_boot',
  'firmware_updated',
  'firmware_rollback',
  'leak_suspected',
  'pump_slow',
] as const satisfies readonly EventType[];

const infoSchema = z.object({
  name: str.min(1),
  tankLitres: num,
  ownerUid: str.catch(''),
  model: str.catch(''),
  fw: str.catch(''),
  createdAt: num.catch(0),
  pumpWatts: num.optional().catch(undefined),
  pricePaise: num.optional().catch(undefined),
});

const stateSchema = z.object({
  levelPct: numOrNull,
  distanceCm: numOrNull,
  motorOn: z.boolean().catch(false),
  mode: z.enum(MODES).catch('IDLE'),
  fault: z.enum(FAULTS).catch('none'),
  lastStop: z.enum(STOPS).catch('none'),
  lastStart: z.enum(STARTS).nullable().catch(null),
  motorStartedAt: numOrNull,
  restEndsAt: numOrNull,
  nodeOnline: z.boolean().catch(false),
  nodeBattMv: numOrNull,
  nodeRssi: numOrNull,
  nodeSnr: numOrNull,
  wifiRssi: numOrNull,
  fw: str.catch(''),
  // Controllers before 1.3.0 never report it, and they are always set up on the controller.
  setupDone: z.boolean().catch(true),
  schedulesKey: str.nullable().optional().catch(undefined),
  scheduleWait: z
    .object({ scheduleId: str, reason: z.enum(REJECTS) })
    .nullable()
    .optional()
    .catch(undefined),
  ota: z
    .object({
      status: z.enum(['downloading', 'installing', 'restarting', 'failed', 'up_to_date']),
      progress: num.optional().catch(undefined),
      target: str.optional().catch(undefined),
      error: z
        .enum(['pump_running', 'download', 'install', 'verify', 'rolled_back'])
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
  updatedAt: num,
});

const configSchemaLoose = z.object({
  startPct: num.catch(DEFAULT_CONFIG.startPct),
  stopPct: num.catch(DEFAULT_CONFIG.stopPct),
  autoRefill: z.boolean().catch(DEFAULT_CONFIG.autoRefill),
  fullCm: num.catch(DEFAULT_CONFIG.fullCm),
  emptyCm: num.catch(DEFAULT_CONFIG.emptyCm),
  minOffSec: num.catch(DEFAULT_CONFIG.minOffSec),
  maxRunMin: num.catch(DEFAULT_CONFIG.maxRunMin),
  updatedAt: num.catch(0),
  updatedBy: str.catch(''),
});

const eventSchema = z.object({
  type: z.enum(EVENT_TYPES),
  at: num,
  levelPct: numOrNull.optional(),
  startReason: z.enum(STARTS).optional().catch(undefined),
  stopReason: z.enum(STOPS).optional().catch(undefined),
  ranSec: num.optional().catch(undefined),
  fault: z.enum(FAULTS).optional().catch(undefined),
  scheduleId: str.optional().catch(undefined),
  skipReason: z.enum(REJECTS).optional().catch(undefined),
  battMv: num.optional().catch(undefined),
  fw: str.optional().catch(undefined),
  dropPct: num.optional().catch(undefined),
  slowerPct: num.optional().catch(undefined),
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Drops keys whose value is undefined (the database rejects undefined). */
function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export function parseInfo(v: unknown): DeviceInfo | null {
  const r = infoSchema.safeParse(v);
  return r.success ? r.data : null;
}

export function parseState(v: unknown): DeviceState | null {
  const r = stateSchema.safeParse(v);
  return r.success ? r.data : null;
}

export function parseConfig(v: unknown): DeviceConfig | null {
  if (!isObject(v)) return null;
  return configSchemaLoose.parse(v);
}

const configSchemaStrict = z.object({
  startPct: num,
  stopPct: num,
  autoRefill: z.boolean(),
  fullCm: num,
  emptyCm: num,
  minOffSec: num,
  maxRunMin: num,
  updatedAt: num.catch(0),
  updatedBy: str.catch(''),
});

/**
 * The settings to change, only when the controller has shared all of them. Never filled in with
 * defaults: saving a change on top of defaults would overwrite the controller's calibration.
 */
export function parseConfigForEdit(v: unknown): DeviceConfig | null {
  const r = configSchemaStrict.safeParse(v);
  return r.success ? r.data : null;
}

/** `/schedules` map → list. Entries that fail validation are skipped. */
export function parseSchedules(v: unknown): Schedule[] {
  if (!isObject(v)) return [];
  const out: Schedule[] = [];
  for (const [id, raw] of Object.entries(v)) {
    if (!isObject(raw)) continue;
    const r = scheduleInputSchema.safeParse(raw);
    if (!r.success) continue;
    const updatedAt = typeof raw.updatedAt === 'number' ? raw.updatedAt : 0;
    out.push(compact({ ...r.data, id, updatedAt }));
  }
  return out;
}

/** `/events` map → newest first (same order as the simulator). */
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_KEY_RE = /^([01]\d|2[0-3])$/;

/** Hourly levels (fw 1.8.0+): keeps only well-formed dates, hours and 0..100 values. */
export function parseLevelLog(v: unknown): LevelLog {
  const out: LevelLog = {};
  if (!isObject(v)) return out;
  for (const [date, hours] of Object.entries(v)) {
    if (!DATE_KEY_RE.test(date) || !isObject(hours)) continue;
    const day: Record<string, number> = {};
    for (const [h, pct] of Object.entries(hours)) {
      if (HOUR_KEY_RE.test(h) && typeof pct === 'number' && pct >= 0 && pct <= 100) day[h] = pct;
    }
    if (Object.keys(day).length) out[date] = day;
  }
  return out;
}

export function parseEvents(v: unknown): DeviceEvent[] {
  if (!isObject(v)) return [];
  const out: DeviceEvent[] = [];
  for (const [id, raw] of Object.entries(v)) {
    const r = eventSchema.safeParse(raw);
    if (r.success) out.push(compact({ ...r.data, id }) as DeviceEvent);
  }
  return out.sort((a, b) => b.at - a.at);
}

const releaseSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  size: num,
  auto: z.boolean().catch(false),
  releasedAt: num.catch(0),
});

/** `/firmware/controller` → the newest controller firmware, or null. */
export function parseFirmwareRelease(v: unknown): FirmwareRelease | null {
  const r = releaseSchema.safeParse(v);
  return r.success ? r.data : null;
}

/** `/users/{uid}/devices` map → device ids. */
export function parseDeviceIds(v: unknown): string[] {
  if (!isObject(v)) return [];
  return Object.entries(v)
    .filter(([, on]) => on === true)
    .map(([id]) => id)
    .sort();
}

/** A command's outcome once the controller has answered; null while still pending. */
export function commandOutcome(v: unknown): CommandResult | null {
  if (!isObject(v)) return null;
  const status = v.status;
  if (status === 'done') return { status: 'done' };
  if (status === 'rejected') {
    const reason = REJECTS.includes(v.reason as RejectReason)
      ? (v.reason as RejectReason)
      : undefined;
    return reason ? { status: 'rejected', reason } : { status: 'rejected' };
  }
  if (status === 'expired') return { status: 'timeout' };
  return null;
}

/** Firebase Auth error code ("auth/…") → the app's login error. */
export function authErrorCode(code: unknown): AuthErrorCode {
  switch (typeof code === 'string' ? code.replace(/^auth\//, '') : '') {
    case 'account-exists-with-different-credential':
      return 'account_exists';
    case 'invalid-email':
      return 'invalid_email';
    case 'wrong-password':
    case 'invalid-credential':
    case 'invalid-login-credentials':
    case 'user-not-found':
    case 'user-disabled':
      return 'wrong_password';
    case 'too-many-requests':
    case 'quota-exceeded':
      return 'too_many_requests';
    case 'network-request-failed':
      return 'network';
    case 'requires-recent-login':
      return 'reauth_required';
    default:
      return 'unknown';
  }
}

/** Cloud Functions callable error code (e.g. "already-exists") → the app's service error. */
export function functionsErrorCode(code: unknown): ServiceErrorCode {
  switch (typeof code === 'string' ? code.replace(/^functions\//, '') : '') {
    case 'already-exists':
      return 'already_owned';
    case 'permission-denied':
      return 'invalid_code';
    case 'not-found':
      return 'not_found';
    case 'invalid-argument':
      return 'validation';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'network';
    default:
      return 'unknown';
  }
}

/** `devices/{id}/public`: what any signed-in user may know about a tank before claiming it. */
export function parsePublic(v: unknown): { exists: boolean; claimed: boolean } {
  if (!isObject(v)) return { exists: false, claimed: false };
  return { exists: v.exists === true, claimed: v.claimed === true };
}

/**
 * The single multi-location update that claims a tank. The database rules accept it only when
 * the tank has no owner and `claim/{uid}` equals the secret `claimCodes/{id}` (spec 12).
 * `ts` is the server-timestamp placeholder.
 */
export function claimUpdates(
  uid: string,
  deviceId: string,
  claimCode: string,
  name: string,
  tankLitres: number,
  ts: object,
): Record<string, unknown> {
  const d = `devices/${deviceId}`;
  return {
    [`${d}/info/ownerUid`]: uid,
    [`${d}/info/name`]: name,
    [`${d}/info/tankLitres`]: tankLitres,
    [`${d}/info/claimedAt`]: ts,
    [`${d}/claim/${uid}`]: claimCode,
    [`${d}/public/claimed`]: true,
    [`users/${uid}/devices/${deviceId}`]: true,
  };
}

/**
 * Frees a tank so it can be claimed again (remove tank / delete account): ownership, the
 * user's link, schedules, history and the owner's pump size and electricity price are cleared;
 * settings stay with the tank.
 */
export function releaseUpdates(
  uid: string,
  deviceId: string,
  memberUids: string[] = [],
): Record<string, unknown> {
  const d = `devices/${deviceId}`;
  const updates: Record<string, unknown> = {
    [`${d}/info/ownerUid`]: null,
    [`${d}/info/claimedAt`]: null,
    [`${d}/info/pumpWatts`]: null,
    [`${d}/info/pricePaise`]: null,
    [`${d}/claim/${uid}`]: null,
    [`${d}/shareInvite`]: null,
    [`${d}/members`]: null,
    [`${d}/public/claimed`]: false,
    [`${d}/schedules`]: null,
    [`${d}/commands`]: null,
    [`${d}/events`]: null,
    [`${d}/levels`]: null,
    [`users/${uid}/devices/${deviceId}`]: null,
  };
  for (const memberUid of memberUids) {
    if (!memberUid || memberUid === uid) continue;
    updates[`${d}/claim/${memberUid}`] = null;
    updates[`users/${memberUid}/devices/${deviceId}`] = null;
  }
  return updates;
}

const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Generates an 8-char share code whose 1st char hints the role (`C` vs `V`). */
export function generateShareCode(role: MemberRole): string {
  let code = role === 'view' ? 'V' : 'C';
  for (let i = 0; i < 7; i++) {
    code += SHARE_ALPHABET[Math.floor(Math.random() * SHARE_ALPHABET.length)];
  }
  return code;
}

export function parseMemberRole(v: unknown): MemberRole | null {
  return v === 'control' || v === 'view' ? v : null;
}

export function parseShareInvite(v: unknown): ShareInvite | null {
  if (!isObject(v)) return null;
  const role = parseMemberRole(v.role);
  if (typeof v.code !== 'string' || v.code.length !== 8 || !role) return null;
  const createdAt = typeof v.createdAt === 'number' ? v.createdAt : 0;
  return { code: v.code, role, createdAt };
}

export function parseMembers(v: unknown): DeviceMember[] {
  if (!isObject(v)) return [];
  const out: DeviceMember[] = [];
  for (const [uid, raw] of Object.entries(v)) {
    if (!isObject(raw)) continue;
    const role = parseMemberRole(raw.role);
    if (!role) continue;
    const joinedAt = typeof raw.joinedAt === 'number' ? raw.joinedAt : 0;
    const email = typeof raw.email === 'string' && raw.email.trim() ? raw.email.trim() : undefined;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined;
    out.push(compact({ uid, role, email, name, joinedAt }));
  }
  return out.sort((a, b) => a.joinedAt - b.joinedAt);
}

/** Atomic multi-location update for a family member joining via an owner's share code. */
export function joinSharedUpdates(
  uid: string,
  deviceId: string,
  shareCode: string,
  role: MemberRole,
  email: string | null | undefined,
  name: string | null | undefined,
  ts: unknown,
): Record<string, unknown> {
  const d = `devices/${deviceId}`;
  const member: Record<string, unknown> = { role, joinedAt: ts };
  const e = email?.trim().slice(0, 120);
  const n = name?.trim().slice(0, 80);
  if (e) member.email = e;
  if (n) member.name = n;
  return {
    [`${d}/claim/${uid}`]: shareCode,
    [`${d}/members/${uid}`]: member,
    [`users/${uid}/devices/${deviceId}`]: true,
  };
}

/** Multi-location update for a member leaving a shared tank. */
export function leaveSharedUpdates(uid: string, deviceId: string): Record<string, unknown> {
  return {
    [`devices/${deviceId}/members/${uid}`]: null,
    [`devices/${deviceId}/claim/${uid}`]: null,
    [`users/${uid}/devices/${deviceId}`]: null,
  };
}

export { compact as withoutUndefined };
