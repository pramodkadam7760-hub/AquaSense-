// Shared types and enums — copied exactly from docs/AQUASENSE_SPEC.md section 6.2.
// The ESP32 firmware uses the same names. Do not rename.

export type Mode = 'STARTUP_DELAY' | 'IDLE' | 'RUNNING' | 'RESTING' | 'FAULT';
// NO_FLOW: level did not rise while pumping. POWER: controller kept restarting as the pump switched.
export type Fault = 'none' | 'LINK_LOST' | 'SENSOR' | 'MAX_RUN' | 'NO_FLOW' | 'POWER';
export type StopReason =
  | 'none'
  | 'tank_full'
  | 'manual'
  | 'link_lost'
  | 'sensor'
  | 'max_run'
  | 'no_flow'
  | 'schedule_pause';
export type StartReason = 'level_low' | 'schedule' | 'manual_app' | 'manual_local';

export interface DeviceInfo {
  name: string; // "Home tank"
  tankLitres: number; // 100..100000
  ownerUid: string;
  model: string; // "AquaSense 7K"
  fw: string; // controller firmware version, written by controller
  createdAt: number;
  /** Pump electrical input in watts (for the electricity cost), set by the owner. */
  pumpWatts?: number;
  /** Price of one electricity unit (kWh) in paise, set by the owner. */
  pricePaise?: number;
}

/** What the owner can change about a tank. */
export type DeviceInfoPatch = Partial<
  Pick<DeviceInfo, 'name' | 'tankLitres' | 'pumpWatts' | 'pricePaise'>
>;

export interface DeviceState {
  levelPct: number | null; // 0..100, null = unknown (no valid reading)
  distanceCm: number | null; // raw sensor distance
  motorOn: boolean;
  mode: Mode;
  fault: Fault;
  lastStop: StopReason;
  lastStart: StartReason | null;
  motorStartedAt: number | null; // when motorOn became true
  restEndsAt: number | null; // when RESTING ends (start allowed again)
  nodeOnline: boolean; // Tank Node heard recently
  nodeBattMv: number | null; // Tank Node battery, null if not fitted
  nodeRssi: number | null; // dBm
  nodeSnr: number | null; // dB
  wifiRssi: number | null; // controller Wi-Fi dBm
  fw: string;
  /** False until the tank has been set up (in the app or on the controller's setup page). */
  setupDone: boolean;
  /** A due fill that is waiting (rest time, start-up delay, sensor) — fw 1.8.0+. */
  scheduleWait?: ScheduleWait | null;
  /** Key of the fill schedules the controller holds ("<entries>:<newest updatedAt>", fw 1.7.0+). */
  schedulesKey?: string | null;
  /** Controller firmware update in progress or just finished (firmware 1.5.0+). */
  ota?: OtaState;
  updatedAt: number; // controller writes on every change and every 60 s
}

export interface DeviceConfig {
  startPct: number; // motor starts at or below this
  stopPct: number; // motor stops at or above this
  autoRefill: boolean; // automatic start by level (schedules still work when false)
  fullCm: number; // sensor-to-water distance at 100 %
  emptyCm: number; // sensor-to-water distance at 0 %
  minOffSec: number; // rest time between starts
  maxRunMin: number; // maximum continuous run
  updatedAt: number;
  updatedBy: string; // uid
}

export type ScheduleType = 'fill' | 'pause';
export interface Schedule {
  id: string;
  type: ScheduleType;
  enabled: boolean;
  days: number[]; // 1 = Monday ... 7 = Sunday, at least one
  time?: string; // 'HH:mm' 24h, required for 'fill'
  from?: string; // 'HH:mm', required for 'pause'
  to?: string; // 'HH:mm', required for 'pause' (may cross midnight)
  label?: string; // optional user label, max 30 chars
  updatedAt: number;
}
export type ScheduleInput = Omit<Schedule, 'id' | 'updatedAt'>;

/** `factory_reset`: tank setup back to defaults (owner only); the tank must be set up again. */
export type CommandName =
  'motor_on' | 'motor_off' | 'reset_fault' | 'activate' | 'factory_reset' | 'update_firmware';

export type OtaStatus = 'downloading' | 'installing' | 'restarting' | 'failed' | 'up_to_date';
export type OtaError = 'pump_running' | 'download' | 'install' | 'verify' | 'rolled_back';
export interface OtaState {
  status: OtaStatus;
  progress?: number; // 0..100 while downloading
  target?: string; // version being installed
  error?: OtaError;
}

/** `/firmware/controller`: the newest controller firmware (tools/release-firmware.mjs). */
export interface FirmwareRelease {
  version: string;
  size: number;
  auto: boolean;
  releasedAt: number;
}

/** First-time tank setup done in the app; sent with the `activate` command. */
export interface TankSetup {
  emptyCm: number; // sensor to water at 0 % (outlet level)
  fullCm: number; // sensor to water at 100 % (desired full waterline)
  fillMin: number; // rough time to fill an empty tank; max run = 1.5 × this
  startPct: number;
  stopPct: number;
  autoRefill: boolean;
}
export type CommandStatus = 'pending' | 'done' | 'rejected' | 'expired';
export type RejectReason =
  | 'tank_full'
  | 'resting'
  | 'fault'
  | 'node_offline'
  | 'level_unknown'
  | 'already_running'
  | 'not_running'
  | 'no_fault'
  | 'startup_delay'
  | 'pause_window'
  // `activate` (tank setup)
  | 'already_set_up'
  | 'not_paired'
  | 'no_reading'
  | 'invalid_settings';

export interface Command {
  cmd: CommandName;
  by: string; // uid
  at: number; // server timestamp
  status: CommandStatus;
  reason?: RejectReason; // when rejected
  doneAt?: number;
  settings?: TankSetup; // `activate` only
}
export interface CommandResult {
  status: 'done' | 'rejected' | 'timeout';
  reason?: RejectReason;
  errorCode?: 'network' | 'permission' | 'unknown';
}

export interface ScheduleWait {
  scheduleId: string;
  reason: RejectReason;
}

/** Hourly tank level from the controller (fw 1.8.0+): IST date "2026-12-04" → hour "06" → %. */
export type LevelLog = Record<string, Record<string, number>>;

export type EventType =
  | 'motor_on'
  | 'motor_off'
  | 'fault_raised'
  | 'fault_cleared'
  | 'schedule_skipped'
  | 'node_battery_low'
  | 'node_offline'
  | 'node_online'
  | 'device_boot'
  | 'firmware_updated'
  | 'firmware_rollback'
  // fw 1.8.0+ (insights): two nights in a row with a drop while the pump was off / slower fills
  | 'leak_suspected'
  | 'pump_slow';
export interface DeviceEvent {
  id: string;
  type: EventType;
  at: number;
  levelPct?: number | null;
  startReason?: StartReason; // motor_on
  stopReason?: StopReason; // motor_off
  ranSec?: number; // motor_off
  fault?: Fault; // fault_raised / fault_cleared
  scheduleId?: string; // schedule_skipped / motor_on by schedule
  skipReason?: RejectReason; // schedule_skipped
  battMv?: number; // node_battery_low
  fw?: string; // firmware_updated (new version) / firmware_rollback (version that failed)
  dropPct?: number; // leak_suspected: % lost overnight
  slowerPct?: number; // pump_slow: % slower than the pump's normal speed
}

export interface NotificationPrefs {
  tankFull: boolean;
  motorStarted: boolean;
  faults: boolean;
  batteryLow: boolean;
  deviceOffline: boolean;
  /** Possible leak (fw 1.8.0+) */
  leak: boolean;
  /** Pump filling slower than usual (fw 1.8.0+) */
  pumpHealth: boolean;
}

// ---- App-side helper types (not stored in Firebase) ----

export type DeviceRole = 'owner' | 'control' | 'view';
export type MemberRole = 'control' | 'view';

export interface DeviceMember {
  uid: string;
  role: MemberRole;
  email?: string;
  name?: string;
  joinedAt: number;
}

export interface ShareInvite {
  code: string;
  role: MemberRole;
  createdAt: number;
}

/** Entry for the device list: what `subscribeMyDevices` returns. */
export interface DeviceSummary {
  deviceId: string;
  info: DeviceInfo;
  role?: DeviceRole;
}
