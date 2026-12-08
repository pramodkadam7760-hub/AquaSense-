// DeviceService interface — spec section 5.3.
// Screens and components never import an implementation; they use hooks, and hooks use this.
import type {
  CommandName,
  CommandResult,
  DeviceConfig,
  DeviceEvent,
  DeviceInfoPatch,
  DeviceMember,
  LevelLog,
  DeviceState,
  DeviceSummary,
  FirmwareRelease,
  MemberRole,
  Schedule,
  ScheduleInput,
  ShareInvite,
  TankSetup,
} from '@/types/aquasense';

export type Unsubscribe = () => void;

export interface DeviceService {
  // devices owned by the current user
  subscribeMyDevices(cb: (devices: DeviceSummary[]) => void): Unsubscribe;
  claimDevice(deviceId: string, claimCode: string, name: string, tankLitres: number): Promise<void>;
  /** Name, tank size, pump size and electricity price (owner only). */
  updateDeviceInfo(deviceId: string, patch: DeviceInfoPatch): Promise<void>;
  removeDevice(deviceId: string): Promise<void>;

  // family / multi-user sharing
  joinSharedDevice(deviceId: string, shareCode: string): Promise<void>;
  leaveSharedDevice(deviceId: string): Promise<void>;
  subscribeMembers(deviceId: string, cb: (members: DeviceMember[]) => void): Unsubscribe;
  subscribeShareInvite(deviceId: string, cb: (invite: ShareInvite | null) => void): Unsubscribe;
  createShareInvite(deviceId: string, role: MemberRole): Promise<ShareInvite>;
  revokeShareInvite(deviceId: string): Promise<void>;
  updateMemberRole(deviceId: string, memberUid: string, role: MemberRole): Promise<void>;
  removeMember(deviceId: string, memberUid: string): Promise<void>;

  // live data
  subscribeState(deviceId: string, cb: (state: DeviceState | null) => void): Unsubscribe;
  subscribeConfig(deviceId: string, cb: (config: DeviceConfig | null) => void): Unsubscribe;
  subscribeSchedules(deviceId: string, cb: (schedules: Schedule[]) => void): Unsubscribe;
  subscribeEvents(
    deviceId: string,
    limit: number,
    cb: (events: DeviceEvent[]) => void,
  ): Unsubscribe;
  /** Hourly levels from IST date `sinceDate` ("2026-11-27") on (fw 1.8.0+; {} before). */
  subscribeLevelLog(deviceId: string, sinceDate: string, cb: (log: LevelLog) => void): Unsubscribe;
  /** Every event at or after `since` (ms), newest first: the Usage screen's 60 days. */
  subscribeEventsSince(
    deviceId: string,
    since: number,
    cb: (events: DeviceEvent[]) => void,
  ): Unsubscribe;

  // writes
  setConfig(deviceId: string, patch: Partial<DeviceConfig>): Promise<void>; // validated first
  saveSchedule(deviceId: string, schedule: ScheduleInput, id?: string): Promise<string>;
  deleteSchedule(deviceId: string, id: string): Promise<void>;
  clearEvents(deviceId: string): Promise<void>;
  sendCommand(deviceId: string, cmd: CommandName): Promise<CommandResult>; // waits for controller
  /** First-time tank setup: the controller checks it, saves it and only then allows the pump. */
  activateSetup(deviceId: string, setup: TankSetup): Promise<CommandResult>;

  /** The newest controller firmware published for over-the-air updates (null = none). */
  subscribeFirmwareRelease(cb: (release: FirmwareRelease | null) => void): Unsubscribe;

  /** Whether this phone is connected to the backend (false = showing cached data). */
  subscribeConnection(cb: (online: boolean) => void): Unsubscribe;

  /** Estimated offset between server time and device clock in ms (`serverTime - Date.now()`). */
  subscribeServerTimeOffset(cb: (offsetMs: number) => void): Unsubscribe;
}

/**
 * Errors thrown by DeviceService implementations carry a stable code that the UI maps to
 * an i18n message ("errors.<code>"). Never show raw backend errors.
 */
export type ServiceErrorCode =
  | 'already_owned'
  | 'invalid_code'
  | 'invalid_device_id'
  | 'not_found'
  | 'permission'
  | 'validation'
  /** The controller has not shared its settings yet (it is not set up or has never connected). */
  | 'not_ready'
  | 'network'
  | 'unknown';

export class ServiceError extends Error {
  constructor(
    public readonly code: ServiceErrorCode,
    /** For 'validation': field → i18n key. */
    public readonly fields?: Partial<Record<string, string>>,
  ) {
    super(code);
    this.name = 'ServiceError';
  }
}

export function errorCode(e: unknown): ServiceErrorCode {
  return e instanceof ServiceError ? e.code : 'unknown';
}
