// DeviceService on Firebase Realtime Database (spec 5.3, data model 6.1, who-writes-what 6.3).
// Same behaviour as MockDeviceService: writes are validated with the same zod rules first,
// reads are checked before the UI sees them, errors become ServiceError codes.
import { onAuthStateChanged } from '@react-native-firebase/auth';
import {
  get,
  goOnline,
  limitToLast,
  onValue,
  orderByChild,
  orderByKey,
  push,
  query,
  ref,
  remove,
  serverTimestamp,
  set,
  startAt,
  update,
} from '@react-native-firebase/database';
import { AppState } from 'react-native';

import {
  CLAIM_CODE_RE,
  normalizeClaimCode,
  DEVICE_ID_RE,
  validateConfigPatch,
  validateInfoPatch,
  validateScheduleSet,
  validateTankLitres,
  validateTankSetup,
} from '@/lib/validation';
import type {
  Command,
  CommandName,
  CommandResult,
  DeviceConfig,
  DeviceEvent,
  DeviceInfo,
  DeviceInfoPatch,
  DeviceMember,
  DeviceRole,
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
import { ServiceError, type DeviceService, type Unsubscribe } from './DeviceService';
import { firebase } from './firebase';
import {
  claimUpdates,
  commandOutcome,
  generateShareCode,
  joinSharedUpdates,
  leaveSharedUpdates,
  parseConfig,
  parseConfigForEdit,
  parseFirmwareRelease,
  parseDeviceIds,
  parseEvents,
  parseInfo,
  parseLevelLog,
  parseMemberRole,
  parseMembers,
  parsePublic,
  parseSchedules,
  parseShareInvite,
  parseState,
  releaseUpdates,
  withoutUndefined,
} from './firebaseMapping';

/** How long to wait for the controller to answer a pump command. */
const COMMAND_TIMEOUT_MS = 10_000;

const dev = (id: string, sub = '') => `devices/${id}${sub ? `/${sub}` : ''}`;

/** Database / network failure → ServiceError (never show raw Firebase errors). */
function dbError(e: unknown): ServiceError {
  if (e instanceof ServiceError) return e;
  const code = String((e as { code?: unknown } | null)?.code ?? '');
  if (/network|disconnected|unavailable/i.test(code)) return new ServiceError('network');
  if (/permission/i.test(code)) return new ServiceError('permission');
  return new ServiceError('unknown');
}

export class FirebaseDeviceService implements DeviceService {
  private online = false;
  private onlineWaiters = new Set<() => void>();
  private inFlightJoins = new Map<string, Promise<void>>();

  constructor() {
    onValue(ref(firebase.db, '.info/connected'), (s) => {
      this.online = s.val() === true;
      if (this.online && this.onlineWaiters.size > 0) {
        const waiters = [...this.onlineWaiters];
        this.onlineWaiters.clear();
        waiters.forEach((resolve) => resolve());
      }
    });
    AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        try {
          goOnline(firebase.db);
        } catch {
          // ignore if native module isn't ready
        }
      }
    });
  }

  /** Wait briefly for `.info/connected` so cold-start deep links don't race the RTDB handshake. */
  private ensureOnline(timeoutMs = 6000): Promise<boolean> {
    if (this.online) return Promise.resolve(true);
    try {
      goOnline(firebase.db);
    } catch {
      // ignore if native module isn't ready
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.onlineWaiters.delete(done);
        resolve(this.online);
      }, timeoutMs);
      this.onlineWaiters.add(done);
    });
  }

  private uid(): string {
    const uid = firebase.auth.currentUser?.uid;
    if (!uid) throw new ServiceError('unknown');
    return uid;
  }

  // ---- devices owned by the current user ----------------------------------

  subscribeMyDevices(cb: (devices: DeviceSummary[]) => void): Unsubscribe {
    let stopList: Unsubscribe | null = null;
    const infoSubs = new Map<string, Unsubscribe>();
    const roleSubs = new Map<string, Unsubscribe>();
    // undefined = still loading, null = not readable / not a tank any more
    const infos = new Map<string, DeviceInfo | null | undefined>();
    const roles = new Map<string, DeviceRole | null | undefined>();

    // Only report once every tank's details and role have arrived. Reporting the list while they are
    // still loading said "no tanks" for a moment, and Home then sent the user to Add tank.
    const emit = () => {
      const list: DeviceSummary[] = [];
      for (const [deviceId, info] of infos) {
        if (info === undefined) return;
        const role = roles.get(deviceId);
        if (info && role === undefined) return;
        if (info && role) list.push({ deviceId, info, role });
      }
      cb(list.sort((a, b) => a.info.name.localeCompare(b.info.name)));
    };
    const dropRoleSub = (id: string) => {
      roleSubs.get(id)?.();
      roleSubs.delete(id);
    };
    const clear = () => {
      stopList?.();
      stopList = null;
      infoSubs.forEach((u) => u());
      infoSubs.clear();
      roleSubs.forEach((u) => u());
      roleSubs.clear();
      infos.clear();
      roles.clear();
    };

    // Re-attach whenever the signed-in user changes.
    const stopAuth = onAuthStateChanged(firebase.auth, (user) => {
      clear();
      if (!user) {
        cb([]);
        return;
      }
      stopList = onValue(
        ref(firebase.db, `users/${user.uid}/devices`),
        (snap) => {
          const ids = parseDeviceIds(snap.val());
          for (const [id, un] of infoSubs) {
            if (!ids.includes(id)) {
              un();
              infoSubs.delete(id);
              dropRoleSub(id);
              infos.delete(id);
              roles.delete(id);
            }
          }
          for (const id of ids) {
            if (infoSubs.has(id)) continue;
            infos.set(id, undefined);
            roles.set(id, undefined);
            infoSubs.set(
              id,
              onValue(
                ref(firebase.db, dev(id, 'info')),
                (s) => {
                  const info = parseInfo(s.val());
                  infos.set(id, info);
                  if (!info) {
                    dropRoleSub(id);
                    roles.set(id, null);
                    emit();
                    return;
                  }
                  if (info.ownerUid === user.uid) {
                    dropRoleSub(id);
                    roles.set(id, 'owner');
                    emit();
                    return;
                  }
                  if (!roleSubs.has(id)) {
                    roles.set(id, undefined);
                    roleSubs.set(
                      id,
                      onValue(
                        ref(firebase.db, dev(id, `members/${user.uid}/role`)),
                        (rs) => {
                          const r = parseMemberRole(rs.val());
                          roles.set(id, r);
                          emit();
                        },
                        () => {
                          roles.set(id, null);
                          emit();
                        },
                      ),
                    );
                  }
                  emit();
                },
                () => {
                  infos.set(id, null);
                  dropRoleSub(id);
                  roles.set(id, null);
                  emit();
                },
              ),
            );
          }
          emit();
        },
        () => cb([]),
      );
    });

    return () => {
      stopAuth();
      clear();
    };
  }

  /**
   * Claims a tank with the code on its label (spec 12). No server: the database rules accept the
   * claim only if the tank is unowned and the typed code matches the secret `claimCodes/{id}`.
   * The public flags are read first so the user gets the right message.
   */
  async claimDevice(
    deviceId: string,
    claimCode: string,
    name: string,
    tankLitres: number,
  ): Promise<void> {
    const id = deviceId.trim().toUpperCase();
    if (!DEVICE_ID_RE.test(id)) throw new ServiceError('invalid_device_id');
    const code = normalizeClaimCode(claimCode);
    if (!CLAIM_CODE_RE.test(code)) throw new ServiceError('invalid_code');
    const litresErr = validateTankLitres(tankLitres);
    if (litresErr) throw new ServiceError('validation', { tankLitres: litresErr });
    // Offline, the write would be queued and the claim screen would wait forever.
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    const uid = this.uid();

    let pub: { exists: boolean; claimed: boolean };
    try {
      pub = parsePublic((await get(ref(firebase.db, dev(id, 'public')))).val());
    } catch (e) {
      throw dbError(e);
    }
    if (!pub.exists) throw new ServiceError('not_found');
    if (pub.claimed) {
      let mine = false;
      try {
        mine = (await get(ref(firebase.db, `users/${uid}/devices/${id}`))).val() === true;
      } catch {
        mine = false;
      }
      if (mine) return; // already in this account
      throw new ServiceError('already_owned');
    }

    try {
      await update(
        ref(firebase.db),
        claimUpdates(uid, id, code, name.trim() || 'Home tank', tankLitres, serverTimestamp()),
      );
    } catch (e) {
      // The tank exists and is free, so a refusal from the rules means a wrong code.
      if (/permission/i.test(String((e as { code?: unknown } | null)?.code ?? ''))) {
        throw new ServiceError('invalid_code');
      }
      throw dbError(e);
    }
  }

  async updateDeviceInfo(deviceId: string, patch: DeviceInfoPatch): Promise<void> {
    const errs = validateInfoPatch(patch);
    if (errs) throw new ServiceError('validation', errs);
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      await update(
        ref(firebase.db, dev(deviceId, 'info')),
        withoutUndefined({
          name: patch.name?.trim(),
          tankLitres: patch.tankLitres,
          pumpWatts: patch.pumpWatts,
          pricePaise: patch.pricePaise,
        }),
      );
    } catch (e) {
      throw dbError(e);
    }
  }

  /** Removes the tank from this account and frees it, so it can be claimed again. */
  async removeDevice(deviceId: string): Promise<void> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      const membersVal = (await get(ref(firebase.db, dev(deviceId, 'members')))).val();
      const memberUids =
        membersVal && typeof membersVal === 'object' ? Object.keys(membersVal as object) : [];
      await update(ref(firebase.db), releaseUpdates(this.uid(), deviceId, memberUids));
    } catch (e) {
      throw dbError(e);
    }
  }

  // ---- family / multi-user sharing ----------------------------------------

  async joinSharedDevice(deviceId: string, shareCode: string): Promise<void> {
    const id = deviceId.trim().toUpperCase();
    if (!DEVICE_ID_RE.test(id)) throw new ServiceError('invalid_device_id');
    const code = normalizeClaimCode(shareCode);
    if (!CLAIM_CODE_RE.test(code)) throw new ServiceError('invalid_code');
    const user = firebase.auth.currentUser;
    if (!user) throw new ServiceError('unknown');

    const flightKey = `${user.uid}:${id}`;
    const existing = this.inFlightJoins.get(flightKey);
    if (existing) return existing;

    const task = this.runJoinSharedDevice(id, code, user).finally(() => {
      if (this.inFlightJoins.get(flightKey) === task) {
        this.inFlightJoins.delete(flightKey);
      }
    });
    this.inFlightJoins.set(flightKey, task);
    return task;
  }

  private async verifyJoinedViaRest(
    id: string,
    user: NonNullable<typeof firebase.auth.currentUser>,
  ): Promise<boolean> {
    const dbUrl = (firebase.db.app.options.databaseURL ?? '').replace(/\/+$/, '');
    if (!dbUrl) return false;
    try {
      const token = await user.getIdToken();
      const authParam = `auth=${encodeURIComponent(token)}`;
      const infoRes = await fetch(`${dbUrl}/devices/${id}/info.json?${authParam}`);
      if (!infoRes.ok || (await infoRes.json()) == null) return false;
      await fetch(`${dbUrl}/users/${user.uid}/devices/${id}.json?${authParam}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: 'true',
      }).catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }

  private async runJoinSharedDevice(
    id: string,
    code: string,
    user: NonNullable<typeof firebase.auth.currentUser>,
  ): Promise<void> {
    // Wait briefly for the RTDB WebSocket; if slow or blocked on this network, fall back to HTTPS REST.
    if (!(await this.ensureOnline(2000))) {
      await this.joinSharedDeviceViaRest(id, code, user);
      return;
    }

    let pub: { exists: boolean; claimed: boolean };
    try {
      pub = parsePublic((await get(ref(firebase.db, dev(id, 'public')))).val());
    } catch (e) {
      throw dbError(e);
    }
    if (!pub.exists || !pub.claimed) throw new ServiceError('not_found');

    // Already owner or already joined? (Other users get permission_denied reading /info.)
    try {
      const infoSnap = await get(ref(firebase.db, dev(id, 'info')));
      if (infoSnap.exists()) {
        // Ensure the user's own device list link exists in case an earlier join left it missing.
        await set(ref(firebase.db, `users/${user.uid}/devices/${id}`), true);
        return;
      }
    } catch {
      // ignore permission_denied
    }

    const firstRole: MemberRole = code.startsWith('V') ? 'view' : 'control';
    const rolesToTry: MemberRole[] =
      firstRole === 'view' ? ['view', 'control'] : ['control', 'view'];

    let lastErr: unknown;
    for (const role of rolesToTry) {
      try {
        await update(
          ref(firebase.db),
          joinSharedUpdates(
            user.uid,
            id,
            code,
            role,
            user.email,
            user.displayName,
            serverTimestamp(),
          ),
        );
        return;
      } catch (e) {
        lastErr = e;
        if (!/permission/i.test(String((e as { code?: unknown } | null)?.code ?? ''))) {
          throw dbError(e);
        }
      }
    }
    if (/permission/i.test(String((lastErr as { code?: unknown } | null)?.code ?? ''))) {
      // If a concurrent join or stale local cache just succeeded, verify live server state before failing.
      if (await this.verifyJoinedViaRest(id, user)) return;
      throw new ServiceError('invalid_code');
    }
    throw dbError(lastErr);
  }

  private async joinSharedDeviceViaRest(
    id: string,
    code: string,
    user: NonNullable<typeof firebase.auth.currentUser>,
  ): Promise<void> {
    const dbUrl = (firebase.db.app.options.databaseURL ?? '').replace(/\/+$/, '');
    if (!dbUrl) throw new ServiceError('network');

    let token: string;
    try {
      token = await user.getIdToken();
    } catch {
      throw new ServiceError('network');
    }
    const authParam = `auth=${encodeURIComponent(token)}`;

    let pub: { exists: boolean; claimed: boolean };
    try {
      const pubRes = await fetch(`${dbUrl}/devices/${id}/public.json?${authParam}`);
      if (!pubRes.ok) {
        throw new ServiceError(pubRes.status === 401 || pubRes.status === 403 ? 'not_found' : 'network');
      }
      pub = parsePublic(await pubRes.json());
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      throw new ServiceError('network');
    }
    if (!pub.exists || !pub.claimed) throw new ServiceError('not_found');

    try {
      const infoRes = await fetch(`${dbUrl}/devices/${id}/info.json?${authParam}`);
      if (infoRes.ok && (await infoRes.json()) != null) {
        await fetch(`${dbUrl}/users/${user.uid}/devices/${id}.json?${authParam}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: 'true',
        }).catch(() => undefined);
        return;
      }
    } catch {
      // ignore permission_denied
    }

    const firstRole: MemberRole = code.startsWith('V') ? 'view' : 'control';
    const rolesToTry: MemberRole[] =
      firstRole === 'view' ? ['view', 'control'] : ['control', 'view'];

    let denied = false;
    for (const role of rolesToTry) {
      let res: Response;
      try {
        res = await fetch(`${dbUrl}/.json?${authParam}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            joinSharedUpdates(
              user.uid,
              id,
              code,
              role,
              user.email,
              user.displayName,
              { '.sv': 'timestamp' },
            ),
          ),
        });
      } catch {
        throw new ServiceError('network');
      }
      if (res.ok) {
        try {
          goOnline(firebase.db);
        } catch {
          // ignore
        }
        return;
      }
      if (res.status === 401 || res.status === 403) {
        denied = true;
        continue;
      }
      throw new ServiceError('unknown');
    }
    if (denied) {
      if (await this.verifyJoinedViaRest(id, user)) return;
      throw new ServiceError('invalid_code');
    }
    throw new ServiceError('unknown');
  }

  async leaveSharedDevice(deviceId: string): Promise<void> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      await update(ref(firebase.db), leaveSharedUpdates(this.uid(), deviceId));
    } catch (e) {
      throw dbError(e);
    }
  }

  subscribeMembers(deviceId: string, cb: (members: DeviceMember[]) => void): Unsubscribe {
    return onValue(
      ref(firebase.db, dev(deviceId, 'members')),
      (s) => cb(parseMembers(s.val())),
      () => cb([]),
    );
  }

  subscribeShareInvite(deviceId: string, cb: (invite: ShareInvite | null) => void): Unsubscribe {
    return onValue(
      ref(firebase.db, dev(deviceId, 'shareInvite')),
      (s) => cb(parseShareInvite(s.val())),
      () => cb(null),
    );
  }

  async createShareInvite(deviceId: string, role: MemberRole): Promise<ShareInvite> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    const code = generateShareCode(role);
    const createdAt = Date.now();
    try {
      await set(ref(firebase.db, dev(deviceId, 'shareInvite')), {
        code,
        role,
        createdAt: serverTimestamp(),
      });
      return { code, role, createdAt };
    } catch (e) {
      throw dbError(e);
    }
  }

  async revokeShareInvite(deviceId: string): Promise<void> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      await remove(ref(firebase.db, dev(deviceId, 'shareInvite')));
    } catch (e) {
      throw dbError(e);
    }
  }

  async updateMemberRole(deviceId: string, memberUid: string, role: MemberRole): Promise<void> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      await set(ref(firebase.db, dev(deviceId, `members/${memberUid}/role`)), role);
    } catch (e) {
      throw dbError(e);
    }
  }

  async removeMember(deviceId: string, memberUid: string): Promise<void> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      await update(ref(firebase.db), {
        [`devices/${deviceId}/members/${memberUid}`]: null,
        [`devices/${deviceId}/claim/${memberUid}`]: null,
        [`devices/${deviceId}/shareInvite`]: null,
        [`users/${memberUid}/devices/${deviceId}`]: null,
      });
    } catch (e) {
      throw dbError(e);
    }
  }

  // ---- live data ------------------------------------------------------------

  subscribeState(deviceId: string, cb: (state: DeviceState | null) => void): Unsubscribe {
    return onValue(
      ref(firebase.db, dev(deviceId, 'state')),
      (s) => cb(parseState(s.val())),
      () => cb(null),
    );
  }

  subscribeConfig(deviceId: string, cb: (config: DeviceConfig | null) => void): Unsubscribe {
    return onValue(
      ref(firebase.db, dev(deviceId, 'config')),
      (s) => cb(parseConfig(s.val())),
      () => cb(null),
    );
  }

  subscribeSchedules(deviceId: string, cb: (schedules: Schedule[]) => void): Unsubscribe {
    return onValue(
      ref(firebase.db, dev(deviceId, 'schedules')),
      (s) => cb(parseSchedules(s.val())),
      () => cb([]),
    );
  }

  subscribeEvents(
    deviceId: string,
    limit: number,
    cb: (events: DeviceEvent[]) => void,
  ): Unsubscribe {
    const q = query(
      ref(firebase.db, dev(deviceId, 'events')),
      orderByChild('at'),
      limitToLast(limit),
    );
    return onValue(
      q,
      (s) => cb(parseEvents(s.val())),
      () => cb([]),
    );
  }

  subscribeLevelLog(deviceId: string, sinceDate: string, cb: (log: LevelLog) => void): Unsubscribe {
    const q = query(ref(firebase.db, dev(deviceId, 'levels')), orderByKey(), startAt(sinceDate));
    return onValue(
      q,
      (s) => cb(parseLevelLog(s.val())),
      () => cb({}),
    );
  }

  subscribeEventsSince(
    deviceId: string,
    since: number,
    cb: (events: DeviceEvent[]) => void,
  ): Unsubscribe {
    const q = query(ref(firebase.db, dev(deviceId, 'events')), orderByChild('at'), startAt(since));
    return onValue(
      q,
      (s) => cb(parseEvents(s.val())),
      () => cb([]),
    );
  }

  subscribeFirmwareRelease(cb: (release: FirmwareRelease | null) => void): Unsubscribe {
    return onValue(
      ref(firebase.db, 'firmware/controller'),
      (s) => cb(parseFirmwareRelease(s.val())),
      () => cb(null),
    );
  }

  subscribeConnection(cb: (online: boolean) => void): Unsubscribe {
    return onValue(ref(firebase.db, '.info/connected'), (s) => cb(s.val() === true));
  }

  subscribeServerTimeOffset(cb: (offsetMs: number) => void): Unsubscribe {
    return onValue(ref(firebase.db, '.info/serverTimeOffset'), (s) => {
      const v = s.val();
      cb(typeof v === 'number' && Number.isFinite(v) ? v : 0);
    });
  }

  // ---- writes -------------------------------------------------------------

  async setConfig(deviceId: string, patch: Partial<DeviceConfig>): Promise<void> {
    const uid = this.uid();
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    let current: DeviceConfig;
    try {
      const found = parseConfigForEdit(
        (await get(ref(firebase.db, dev(deviceId, 'config')))).val(),
      );
      if (!found) throw new ServiceError('not_ready');
      current = found;
    } catch (e) {
      throw dbError(e);
    }
    const r = validateConfigPatch(current, { ...patch, updatedAt: Date.now(), updatedBy: uid });
    if (!r.ok) throw new ServiceError('validation', r.errors);
    try {
      await set(ref(firebase.db, dev(deviceId, 'config')), {
        ...r.value,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      });
    } catch (e) {
      throw dbError(e);
    }
  }

  async saveSchedule(deviceId: string, schedule: ScheduleInput, id?: string): Promise<string> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    const listRef = ref(firebase.db, dev(deviceId, 'schedules'));
    let existing: Schedule[];
    try {
      existing = parseSchedules((await get(listRef)).val());
    } catch (e) {
      throw dbError(e);
    }
    const r = validateScheduleSet(schedule, existing, id);
    if (!r.ok) throw new ServiceError('validation', r.errors);
    const key = id ?? push(listRef).key;
    if (!key) throw new ServiceError('unknown');
    try {
      await set(
        ref(firebase.db, dev(deviceId, `schedules/${key}`)),
        withoutUndefined({ ...r.value, updatedAt: serverTimestamp() }),
      );
    } catch (e) {
      throw dbError(e);
    }
    return key;
  }

  async deleteSchedule(deviceId: string, id: string): Promise<void> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      await remove(ref(firebase.db, dev(deviceId, `schedules/${id}`)));
    } catch (e) {
      throw dbError(e);
    }
  }

  async clearEvents(deviceId: string): Promise<void> {
    if (!(await this.ensureOnline())) throw new ServiceError('network');
    try {
      await remove(ref(firebase.db, dev(deviceId, 'events')));
    } catch (e) {
      throw dbError(e);
    }
  }

  /**
   * Writes a pending command and waits for the controller's answer (spec 6.3). When this phone
   * is offline nothing is written: a queued command could otherwise reach the controller
   * minutes later with a fresh server timestamp and start the pump unexpectedly.
   */
  async sendCommand(deviceId: string, cmd: CommandName): Promise<CommandResult> {
    return this.runCommand(deviceId, cmd);
  }

  async activateSetup(deviceId: string, setup: TankSetup): Promise<CommandResult> {
    const r = validateTankSetup(setup);
    if (!r.ok) throw new ServiceError('validation', r.errors);
    return this.runCommand(deviceId, 'activate', { settings: r.value });
  }

  private async runCommand(
    deviceId: string,
    cmd: CommandName,
    extra: Partial<Command> = {},
  ): Promise<CommandResult> {
    if (!(await this.ensureOnline(2000))) return { status: 'timeout', errorCode: 'network' };
    const uid = this.uid();
    const cmdRef = push(ref(firebase.db, dev(deviceId, 'commands')));
    let stop: Unsubscribe = () => undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const answer = new Promise<CommandResult>((resolve) => {
      stop = onValue(cmdRef, (s) => {
        const outcome = commandOutcome(s.val());
        if (outcome) resolve(outcome);
      });
    });
    const timeout = new Promise<CommandResult>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'timeout' }), COMMAND_TIMEOUT_MS);
    });

    try {
      try {
        await set(cmdRef, { ...extra, cmd, by: uid, at: serverTimestamp(), status: 'pending' });
      } catch (e) {
        const code = dbError(e).code;
        return {
          status: 'rejected',
          errorCode: code === 'permission' || code === 'network' ? code : 'unknown',
        };
      }
      const result = await Promise.race([answer, timeout]);
      // Don't leave a command behind that nobody is waiting for any more.
      if (result.status === 'timeout') void remove(cmdRef).catch(() => undefined);
      return result;
    } finally {
      stop();
      if (timer) clearTimeout(timer);
    }
  }
}
