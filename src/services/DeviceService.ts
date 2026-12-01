// DeviceService interface — spec section 5.3.
// Screens and components never import an implementation; they use hooks, and hooks use this.
import type {
  CommandName,
  CommandResult,
  DeviceConfig,
  DeviceEvent,
  DeviceInfo,
  DeviceState,
  DeviceSummary,
  Schedule,
  ScheduleInput,
} from '@/types/aquasense';

export type Unsubscribe = () => void;

export interface DeviceService {
  // devices owned by the current user
  subscribeMyDevices(cb: (devices: DeviceSummary[]) => void): Unsubscribe;
  claimDevice(deviceId: string, claimCode: string, name: string, tankLitres: number): Promise<void>;
  updateDeviceInfo(
    deviceId: string,
    patch: Partial<Pick<DeviceInfo, 'name' | 'tankLitres'>>,
  ): Promise<void>;
  removeDevice(deviceId: string): Promise<void>;

  // live data
  subscribeState(deviceId: string, cb: (state: DeviceState | null) => void): Unsubscribe;
  subscribeConfig(deviceId: string, cb: (config: DeviceConfig | null) => void): Unsubscribe;
  subscribeSchedules(deviceId: string, cb: (schedules: Schedule[]) => void): Unsubscribe;
  subscribeEvents(
    deviceId: string,
    limit: number,
    cb: (events: DeviceEvent[]) => void,
  ): Unsubscribe;

  // writes
  setConfig(deviceId: string, patch: Partial<DeviceConfig>): Promise<void>; // validated first
  saveSchedule(deviceId: string, schedule: ScheduleInput, id?: string): Promise<string>;
  deleteSchedule(deviceId: string, id: string): Promise<void>;
  sendCommand(deviceId: string, cmd: CommandName): Promise<CommandResult>; // waits for controller

  /** Whether this phone is connected to the backend (false = showing cached data). */
  subscribeConnection(cb: (online: boolean) => void): Unsubscribe;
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
  | 'validation'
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
