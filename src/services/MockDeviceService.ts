// MockDeviceService — spec section 13. Runs the controller simulator in-app so every screen
// can be built and demoed with no hardware and no Firebase.
//
// Demo claim rules (Add device):
//   AQS-000000            → "Already registered to another account"
//   claim code 00000000   → "Invalid code"
//   any other AQS-XXXXXX + 8-char code → claimed; it reports ~15 s later (Wi-Fi setup)
//
// What the user sets up (tanks, names, sizes, levels, schedules) is saved on the phone, so it
// survives app restarts. The demo tank starts with no schedules: the user creates their own.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';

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
  Fault,
  MemberRole,
  Schedule,
  ScheduleInput,
  ShareInvite,
  TankSetup,
} from '@/types/aquasense';
import { generateShareCode } from './firebaseMapping';
import {
  CLAIM_CODE_RE,
  normalizeClaimCode,
  DEVICE_ID_RE,
  configSchema,
  scheduleInputSchema,
  validateConfigPatch,
  validateScheduleSet,
  validateInfoPatch,
  validateTankLitres,
  validateTankSetup,
} from '@/lib/validation';
import { ServiceError, type DeviceService, type Unsubscribe } from './DeviceService';
import { MOCK_UID } from './MockAuthService';
import {
  applyCommand,
  clearEvents as clearSimEvents,
  createWorld,
  factoryReset,
  forceFault,
  reboot,
  seedHistory,
  setDebugFlag,
  setLevel,
  tick,
  writeConfig,
  writeInfo,
  writeSchedules,
  type DebugFlag,
  type SimWorld,
} from './mockSimulation';

export const DEMO_DEVICE_ID = 'AQS-DEMO01';
const COMMAND_REPLY_MS = 800;
const COMMAND_TIMEOUT_MS = 5000;
const TICK_MS = 1000;

const STORE_KEY = 'aquasense.mock.devices.v1';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What is saved per tank. Validated on load; anything invalid is ignored. */
const storedSchema = z.array(
  z.object({
    deviceId: z.string().min(1),
    name: z.string().min(1),
    tankLitres: z.number(),
    config: configSchema,
    schedules: z.array(
      z.intersection(scheduleInputSchema, z.object({ id: z.string(), updatedAt: z.number() })),
    ),
  }),
);
type StoredDevice = z.infer<typeof storedSchema>[number];

type Kind = 'state' | 'config' | 'schedules' | 'events' | 'info';
type Versions = SimWorld['versions'];

interface EventListener {
  limit: number;
  cb: (events: DeviceEvent[]) => void;
}

export interface DebugFlags {
  deviceOffline: boolean;
  nodeOffline: boolean;
  levelUnknown: boolean;
  lowBattery: boolean;
  mode: DeviceState['mode'];
  fault: Fault;
  levelPct: number | null;
}

/** Simulator controls for the hidden debug menu. Only exists in mock mode. */
export interface MockDebugApi {
  getFlags(deviceId: string): DebugFlags | null;
  setFlag(deviceId: string, flag: DebugFlag, value: boolean): void;
  forceFault(deviceId: string, fault: Exclude<Fault, 'none'>): void;
  setLevel(deviceId: string, pct: number): void;
  reboot(deviceId: string): void;
  /** Controller `factory` reset: the tank needs setting up again (tests the setup screens). */
  factoryReset(deviceId: string): void;
  subscribe(cb: () => void): Unsubscribe;
}

export class MockDeviceService implements DeviceService, MockDebugApi {
  private worlds = new Map<string, SimWorld>();
  private emitted = new Map<string, Versions>();
  private deviceListeners = new Set<(d: DeviceSummary[]) => void>();
  private stateListeners = new Map<string, Set<(s: DeviceState | null) => void>>();
  private configListeners = new Map<string, Set<(c: DeviceConfig | null) => void>>();
  private scheduleListeners = new Map<string, Set<(s: Schedule[]) => void>>();
  private eventListeners = new Map<string, Set<EventListener>>();
  private debugListeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Saved setup has been loaded (or there was none); from then on every change is saved. */
  private restored = false;
  /** The user changed something before the saved setup finished loading: keep their change. */
  private changedBeforeRestore = false;

  constructor() {
    const now = Date.now();
    const w = createWorld({
      deviceId: DEMO_DEVICE_ID,
      name: 'Home tank',
      tankLitres: 1000,
      ownerUid: MOCK_UID,
      now,
      initialLevel: 55,
    });
    seedHistory(w, now);
    this.worlds.set(w.deviceId, w);
    this.markEmitted(w);
    this.start();
    void this.restore();
  }

  // ---- saved setup --------------------------------------------------------

  private async restore(): Promise<void> {
    let saved: StoredDevice[] | null = null;
    try {
      const raw = await AsyncStorage.getItem(STORE_KEY);
      if (raw) {
        const r = storedSchema.safeParse(JSON.parse(raw));
        if (r.success) saved = r.data;
      }
    } catch {
      saved = null;
    }
    let dropped = false;
    if (saved && !this.changedBeforeRestore) {
      const now = Date.now();
      const next = new Map<string, SimWorld>();
      for (const d of saved) {
        const w =
          this.worlds.get(d.deviceId) ??
          createWorld({
            deviceId: d.deviceId,
            name: d.name,
            tankLitres: d.tankLitres,
            ownerUid: MOCK_UID,
            now,
            initialLevel: 40,
          });
        writeInfo(w, { name: d.name, tankLitres: d.tankLitres });
        writeConfig(w, d.config);
        // Quiet hours are no longer offered in the app (2026-11-28): drop any saved earlier.
        const fills = d.schedules.filter((x) => x.type === 'fill');
        if (fills.length !== d.schedules.length) dropped = true;
        writeSchedules(w, fills);
        next.set(d.deviceId, w);
      }
      this.worlds = next;
      for (const id of [...this.emitted.keys()]) if (!next.has(id)) this.emitted.delete(id);
      for (const w of next.values()) this.flush(w);
      this.emitDevices();
    }
    this.restored = true;
    if (this.changedBeforeRestore || dropped) this.persist();
  }

  /** Save the user's setup on the phone (fire and forget). */
  private persist(): void {
    if (!this.restored) {
      this.changedBeforeRestore = true;
      return;
    }
    const data: StoredDevice[] = [...this.worlds.values()].map((w) => ({
      deviceId: w.deviceId,
      name: w.info.name,
      tankLitres: w.info.tankLitres,
      config: { ...w.config },
      schedules: w.schedules.map((x) => ({ ...x, days: [...x.days] })),
    }));
    AsyncStorage.setItem(STORE_KEY, JSON.stringify(data)).catch(() => undefined);
  }

  // ---- loop -------------------------------------------------------------

  private start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.step(), TICK_MS);
  }

  private step(): void {
    const now = Date.now();
    for (const w of this.worlds.values()) {
      tick(w, now);
      this.flush(w);
    }
    this.debugListeners.forEach((l) => l());
  }

  private markEmitted(w: SimWorld): void {
    this.emitted.set(w.deviceId, { ...w.versions });
  }

  /** Emit whatever changed since the last flush. */
  private flush(w: SimWorld): void {
    const last = this.emitted.get(w.deviceId);
    const changed = (k: Kind) => !last || last[k] !== w.versions[k];
    if (changed('state')) this.emitState(w.deviceId);
    if (changed('config')) this.emitConfig(w.deviceId);
    if (changed('schedules')) this.emitSchedules(w.deviceId);
    if (changed('events')) this.emitEvents(w.deviceId);
    if (changed('info')) this.emitDevices();
    this.markEmitted(w);
  }

  // ---- snapshots ---------------------------------------------------------

  private summaries(): DeviceSummary[] {
    return [...this.worlds.values()].map((w) => ({
      deviceId: w.deviceId,
      info: { ...w.info },
      role: 'owner' as const,
    }));
  }

  private stateOf(id: string): DeviceState | null {
    const p = this.worlds.get(id)?.published;
    return p ? { ...p } : null;
  }

  private configOf(id: string): DeviceConfig | null {
    const c = this.worlds.get(id)?.config;
    return c ? { ...c } : null;
  }

  private schedulesOf(id: string): Schedule[] {
    return (this.worlds.get(id)?.schedules ?? []).map((s) => ({ ...s, days: [...s.days] }));
  }

  private eventsOf(id: string, limit: number): DeviceEvent[] {
    const ev = this.worlds.get(id)?.events ?? [];
    return ev
      .slice(-limit)
      .reverse()
      .map((e) => ({ ...e }));
  }

  private emitDevices(): void {
    const list = this.summaries();
    this.deviceListeners.forEach((cb) => cb(list));
  }
  private emitState(id: string): void {
    const s = this.stateOf(id);
    this.stateListeners.get(id)?.forEach((cb) => cb(s));
  }
  private emitConfig(id: string): void {
    const c = this.configOf(id);
    this.configListeners.get(id)?.forEach((cb) => cb(c));
  }
  private emitSchedules(id: string): void {
    const s = this.schedulesOf(id);
    this.scheduleListeners.get(id)?.forEach((cb) => cb(s));
  }
  private emitEvents(id: string): void {
    this.eventListeners.get(id)?.forEach((l) => l.cb(this.eventsOf(id, l.limit)));
  }

  private addListener<T>(map: Map<string, Set<T>>, id: string, l: T): Unsubscribe {
    let set = map.get(id);
    if (!set) {
      set = new Set();
      map.set(id, set);
    }
    set.add(l);
    return () => {
      map.get(id)?.delete(l);
    };
  }

  private world(id: string): SimWorld {
    const w = this.worlds.get(id);
    if (!w) throw new ServiceError('not_found');
    return w;
  }

  // ---- DeviceService ------------------------------------------------------

  subscribeMyDevices(cb: (devices: DeviceSummary[]) => void): Unsubscribe {
    this.deviceListeners.add(cb);
    cb(this.summaries());
    return () => {
      this.deviceListeners.delete(cb);
    };
  }

  async claimDevice(
    deviceId: string,
    claimCode: string,
    name: string,
    tankLitres: number,
  ): Promise<void> {
    await delay(900);
    const id = deviceId.trim().toUpperCase();
    if (!DEVICE_ID_RE.test(id)) throw new ServiceError('invalid_device_id');
    const code = normalizeClaimCode(claimCode);
    if (!CLAIM_CODE_RE.test(code)) throw new ServiceError('invalid_code');
    if (id === 'AQS-000000') throw new ServiceError('already_owned');
    if (code === '00000000') throw new ServiceError('invalid_code');
    const litresErr = validateTankLitres(tankLitres);
    if (litresErr) throw new ServiceError('validation', { tankLitres: litresErr });
    if (this.worlds.has(id)) return; // already yours
    const w = createWorld({
      deviceId: id,
      name: name.trim() || 'Home tank',
      tankLitres,
      ownerUid: MOCK_UID,
      now: Date.now(),
      initialLevel: 40,
      firstReportDelayMs: 15_000,
    });
    this.worlds.set(id, w);
    this.emitDevices();
    this.persist();
  }

  async updateDeviceInfo(deviceId: string, patch: DeviceInfoPatch): Promise<void> {
    await delay(300);
    const w = this.world(deviceId);
    const errs = validateInfoPatch(patch);
    if (errs) throw new ServiceError('validation', errs);
    writeInfo(w, { ...patch, ...(patch.name != null ? { name: patch.name.trim() } : {}) });
    this.flush(w);
    this.persist();
  }

  async removeDevice(deviceId: string): Promise<void> {
    await delay(500);
    this.worlds.delete(deviceId);
    this.emitted.delete(deviceId);
    this.emitDevices();
    this.persist();
  }

  subscribeState(deviceId: string, cb: (state: DeviceState | null) => void): Unsubscribe {
    const un = this.addListener(this.stateListeners, deviceId, cb);
    cb(this.stateOf(deviceId));
    return un;
  }

  subscribeConfig(deviceId: string, cb: (config: DeviceConfig | null) => void): Unsubscribe {
    const un = this.addListener(this.configListeners, deviceId, cb);
    cb(this.configOf(deviceId));
    return un;
  }

  subscribeSchedules(deviceId: string, cb: (schedules: Schedule[]) => void): Unsubscribe {
    const un = this.addListener(this.scheduleListeners, deviceId, cb);
    cb(this.schedulesOf(deviceId));
    return un;
  }

  subscribeEvents(
    deviceId: string,
    limit: number,
    cb: (events: DeviceEvent[]) => void,
  ): Unsubscribe {
    const l: EventListener = { limit, cb };
    const un = this.addListener(this.eventListeners, deviceId, l);
    cb(this.eventsOf(deviceId, limit));
    return un;
  }

  subscribeLevelLog(deviceId: string, sinceDate: string, cb: (log: LevelLog) => void): Unsubscribe {
    // sent along with the events (the demo bumps the events version when it logs a level)
    const pick = () => {
      const log = this.worlds.get(deviceId)?.levelLog ?? {};
      cb(Object.fromEntries(Object.entries(log).filter(([d]) => d >= sinceDate)));
    };
    const l: EventListener = { limit: 1, cb: pick };
    const un = this.addListener(this.eventListeners, deviceId, l);
    pick();
    return un;
  }

  subscribeEventsSince(
    deviceId: string,
    since: number,
    cb: (events: DeviceEvent[]) => void,
  ): Unsubscribe {
    // every event (limit Infinity), then only the ones since `since`
    const pick = (events: DeviceEvent[]) => cb(events.filter((e) => e.at >= since));
    const l: EventListener = { limit: Infinity, cb: pick };
    const un = this.addListener(this.eventListeners, deviceId, l);
    pick(this.eventsOf(deviceId, Infinity));
    return un;
  }

  async setConfig(deviceId: string, patch: Partial<DeviceConfig>): Promise<void> {
    await delay(300);
    const w = this.world(deviceId);
    const r = validateConfigPatch(w.config, {
      ...patch,
      updatedAt: Date.now(),
      updatedBy: MOCK_UID,
    });
    if (!r.ok) throw new ServiceError('validation', r.errors);
    writeConfig(w, r.value);
    this.flush(w);
    this.persist();
  }

  async saveSchedule(deviceId: string, schedule: ScheduleInput, id?: string): Promise<string> {
    await delay(300);
    const w = this.world(deviceId);
    const r = validateScheduleSet(schedule, w.schedules, id);
    if (!r.ok) throw new ServiceError('validation', r.errors);
    const newId = id ?? `sch_${Date.now().toString(36)}`;
    const saved: Schedule = { ...r.value, id: newId, updatedAt: Date.now() };
    const rest = w.schedules.filter((s) => s.id !== newId);
    writeSchedules(w, [...rest, saved]);
    this.flush(w);
    this.persist();
    return newId;
  }

  async deleteSchedule(deviceId: string, id: string): Promise<void> {
    await delay(300);
    const w = this.world(deviceId);
    writeSchedules(
      w,
      w.schedules.filter((s) => s.id !== id),
    );
    this.flush(w);
    this.persist();
  }

  async clearEvents(deviceId: string): Promise<void> {
    await delay(300);
    const w = this.world(deviceId);
    clearSimEvents(w);
    this.flush(w);
  }

  private shareInvites = new Map<string, ShareInvite | null>();
  private membersMap = new Map<string, DeviceMember[]>();
  private memberListeners = new Map<string, Set<(m: DeviceMember[]) => void>>();
  private inviteListeners = new Map<string, Set<(i: ShareInvite | null) => void>>();

  async joinSharedDevice(deviceId: string, shareCode: string): Promise<void> {
    await delay(250);
    const id = deviceId.trim().toUpperCase();
    if (!DEVICE_ID_RE.test(id)) throw new ServiceError('invalid_device_id');
    const code = normalizeClaimCode(shareCode);
    if (!CLAIM_CODE_RE.test(code) || code === '00000000') throw new ServiceError('invalid_code');
    throw new ServiceError('not_found');
  }

  async leaveSharedDevice(deviceId: string): Promise<void> {
    await this.removeDevice(deviceId);
  }

  subscribeMembers(deviceId: string, cb: (members: DeviceMember[]) => void): Unsubscribe {
    let set = this.memberListeners.get(deviceId);
    if (!set) {
      set = new Set();
      this.memberListeners.set(deviceId, set);
    }
    set.add(cb);
    cb([...(this.membersMap.get(deviceId) ?? [])]);
    return () => {
      set?.delete(cb);
    };
  }

  subscribeShareInvite(deviceId: string, cb: (invite: ShareInvite | null) => void): Unsubscribe {
    let set = this.inviteListeners.get(deviceId);
    if (!set) {
      set = new Set();
      this.inviteListeners.set(deviceId, set);
    }
    set.add(cb);
    cb(this.shareInvites.get(deviceId) ?? null);
    return () => {
      set?.delete(cb);
    };
  }

  async createShareInvite(deviceId: string, role: MemberRole): Promise<ShareInvite> {
    await delay(200);
    const invite: ShareInvite = { code: generateShareCode(role), role, createdAt: Date.now() };
    this.shareInvites.set(deviceId, invite);
    this.inviteListeners.get(deviceId)?.forEach((cb) => cb(invite));
    return invite;
  }

  async revokeShareInvite(deviceId: string): Promise<void> {
    await delay(150);
    this.shareInvites.set(deviceId, null);
    this.inviteListeners.get(deviceId)?.forEach((cb) => cb(null));
  }

  async updateMemberRole(deviceId: string, memberUid: string, role: MemberRole): Promise<void> {
    await delay(150);
    const list = (this.membersMap.get(deviceId) ?? []).map((m) =>
      m.uid === memberUid ? { ...m, role } : m,
    );
    this.membersMap.set(deviceId, list);
    this.memberListeners.get(deviceId)?.forEach((cb) => cb([...list]));
  }

  async removeMember(deviceId: string, memberUid: string): Promise<void> {
    await delay(150);
    const list = (this.membersMap.get(deviceId) ?? []).filter((m) => m.uid !== memberUid);
    this.membersMap.set(deviceId, list);
    this.memberListeners.get(deviceId)?.forEach((cb) => cb([...list]));
  }

  /** The simulator has no firmware releases. */
  subscribeFirmwareRelease(cb: (release: FirmwareRelease | null) => void): Unsubscribe {
    cb(null);
    return () => undefined;
  }

  /** The simulator is always "connected". */
  subscribeConnection(cb: (online: boolean) => void): Unsubscribe {
    cb(true);
    return () => undefined;
  }

  subscribeServerTimeOffset(cb: (offsetMs: number) => void): Unsubscribe {
    cb(0);
    return () => undefined;
  }

  async sendCommand(deviceId: string, cmd: CommandName): Promise<CommandResult> {
    return this.runCommand(deviceId, cmd);
  }

  async activateSetup(deviceId: string, setup: TankSetup): Promise<CommandResult> {
    const r = validateTankSetup(setup);
    if (!r.ok) throw new ServiceError('validation', r.errors);
    const result = await this.runCommand(deviceId, 'activate', r.value);
    this.persist();
    return result;
  }

  private async runCommand(
    deviceId: string,
    cmd: CommandName,
    setup?: TankSetup,
  ): Promise<CommandResult> {
    const w = this.world(deviceId);
    await delay(COMMAND_REPLY_MS);
    const result = applyCommand(w, cmd, Date.now(), setup);
    if (!result) {
      await delay(COMMAND_TIMEOUT_MS - COMMAND_REPLY_MS);
      return { status: 'timeout' };
    }
    this.flush(w);
    return result;
  }

  // ---- MockDebugApi -------------------------------------------------------

  getFlags(deviceId: string): DebugFlags | null {
    const w = this.worlds.get(deviceId);
    if (!w) return null;
    const h = w.hidden;
    return {
      deviceOffline: h.deviceOffline,
      nodeOffline: h.nodeOffline,
      levelUnknown: h.levelUnknown,
      lowBattery: h.lowBattery,
      mode: w.live.mode,
      fault: w.live.fault,
      levelPct: w.live.levelPct,
    };
  }

  private debugAction(deviceId: string, fn: (w: SimWorld, now: number) => void): void {
    const w = this.worlds.get(deviceId);
    if (!w) return;
    fn(w, Date.now());
    this.flush(w);
    this.debugListeners.forEach((l) => l());
  }

  setFlag(deviceId: string, flag: DebugFlag, value: boolean): void {
    this.debugAction(deviceId, (w, now) => setDebugFlag(w, flag, value, now));
  }

  forceFault(deviceId: string, fault: Exclude<Fault, 'none'>): void {
    this.debugAction(deviceId, (w, now) => forceFault(w, fault, now));
  }

  setLevel(deviceId: string, pct: number): void {
    this.debugAction(deviceId, (w, now) => setLevel(w, pct, now));
  }

  reboot(deviceId: string): void {
    this.debugAction(deviceId, (w, now) => reboot(w, now));
  }

  factoryReset(deviceId: string): void {
    this.debugAction(deviceId, (w, now) => factoryReset(w, now));
  }

  subscribe(cb: () => void): Unsubscribe {
    this.debugListeners.add(cb);
    return () => {
      this.debugListeners.delete(cb);
    };
  }
}
