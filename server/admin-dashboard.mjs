import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import { GoogleAuth } from 'google-auth-library';
import {
  buildAppUpdatePushTargets,
  compareVersions,
  renderJoinPageHtml,
  summarizeAuthUsers,
  validateAdminSettingsPayload,
  waterAnalytics,
} from './dashboard-utils.mjs';

const appEnv = process.env.APP_ENV === 'production' ? 'prod' : 'dev';
const firebaseConfigPath = fileURLToPath(
  new URL(`../firebase/${appEnv}/google-services.json`, import.meta.url),
);
const firebaseConfig = JSON.parse(await readFile(firebaseConfigPath, 'utf8'));
const databaseURL =
  process.env.FIREBASE_DATABASE_URL ?? firebaseConfig.project_info?.firebase_url;
const apiKey =
  process.env.FIREBASE_WEB_API_KEY ?? firebaseConfig.client?.[0]?.api_key?.[0]?.current_key;
if (!databaseURL || !apiKey) {
  throw new Error(`Firebase database URL/API key missing in ${firebaseConfigPath}`);
}

initializeApp({ credential: applicationDefault(), databaseURL });
const db = getDatabase();
const auth = getAuth();
const googleAuth = new GoogleAuth({
  scopes: [
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/firebase.database',
  ],
});
const dashboardHtml = await readFile(
  fileURLToPath(new URL('./admin-dashboard/index.html', import.meta.url)),
);
const faviconPng = await readFile(
  fileURLToPath(new URL('./admin-dashboard/favicon.png', import.meta.url)),
);
const appleTouchIconPng = await readFile(
  fileURLToPath(new URL('./admin-dashboard/apple-touch-icon.png', import.meta.url)),
);
const faviconIcoHeader = Buffer.alloc(22);
faviconIcoHeader.writeUInt16LE(0, 0);
faviconIcoHeader.writeUInt16LE(1, 2);
faviconIcoHeader.writeUInt16LE(1, 4);
faviconIcoHeader.writeUInt8(48, 6);
faviconIcoHeader.writeUInt8(48, 7);
faviconIcoHeader.writeUInt16LE(1, 10);
faviconIcoHeader.writeUInt16LE(32, 12);
faviconIcoHeader.writeUInt32LE(faviconPng.length, 14);
faviconIcoHeader.writeUInt32LE(22, 18);
const faviconIco = Buffer.concat([faviconIcoHeader, faviconPng]);
const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#00C2E0"/><stop offset="1" stop-color="#0068B8"/></linearGradient><clipPath id="c"><path d="M 60 12 C 60 12 28 53.6 28 82.4 A 32 32 0 0 0 92 82.4 C 92 53.6 60 12 60 12 Z"/></clipPath></defs><rect width="120" height="120" rx="28" fill="url(#bg)"/><g transform="translate(12 6) scale(0.8)"><path d="M 60 12 C 60 12 28 53.6 28 82.4 A 32 32 0 0 0 92 82.4 C 92 53.6 60 12 60 12 Z" fill="#FFFFFF"/><g clip-path="url(#c)"><path d="M 10 66 Q 20 60 30 66 Q 40 72 50 66 Q 60 60 70 66 Q 80 72 90 66 Q 100 60 110 66 L 110 130 L 10 130 Z" fill="#00C9A7"/><path d="M 10 84 Q 22 78 34 84 Q 46 90 58 84 Q 70 78 82 84 Q 94 90 106 84 Q 118 78 130 84 L 110 130 L 10 130 Z" fill="#0077C8"/></g><circle cx="60" cy="44" r="7" fill="#FF7A45"/></g></svg>`;
const OFFLINE_AFTER_MS = 180_000;
const LOW_SENSOR_BATTERY_MV = 3400;
const fleetStateCache = new Map();
const fleetStateSubscriptions = new Map();
const fleetOnlineCache = new Map();
const fleetClients = new Set();

function json(res, status, value) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) {
      const err = new Error('Request too large');
      err.statusCode = 413;
      throw err;
    }
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    const err = new Error('Invalid JSON request body.');
    err.statusCode = 400;
    throw err;
  }
}

async function requireAdmin(req, res) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) {
    json(res, 401, { error: 'Sign in to continue.' });
    return false;
  }
  try {
    const decoded = await auth.verifyIdToken(token, true);
    if (decoded.admin !== true) {
      json(res, 403, { error: 'This account does not have admin access.' });
      return false;
    }
    return decoded;
  } catch {
    json(res, 401, { error: 'Your session expired. Please sign in again.' });
    return false;
  }
}

async function listDeviceIds() {
  const client = await googleAuth.getClient();
  const accessToken = await client.getAccessToken();
  if (!accessToken.token) throw new Error('Could not get a Firebase admin access token');
  const response = await fetch(`${databaseURL.replace(/\/+$/, '')}/devices.json?shallow=true`, {
    headers: { authorization: `Bearer ${accessToken.token}` },
  });
  if (!response.ok) throw new Error(`Could not list controller IDs (HTTP ${response.status})`);
  const value = await response.json();
  return value && typeof value === 'object' ? Object.keys(value) : [];
}

function fleetStatus(deviceId, state, now = Date.now()) {
  const updatedAt = Number(state?.updatedAt) || 0;
  return {
    deviceId,
    fw: state?.fw || null,
    online: updatedAt > 0 && now - updatedAt <= OFFLINE_AFTER_MS,
    updatedAt,
    levelPct: Number.isFinite(state?.levelPct) ? state.levelPct : null,
    distanceCm: Number.isFinite(state?.distanceCm) ? state.distanceCm : null,
    nodeOnline: state?.nodeOnline === true,
    nodeBattMv: Number(state?.nodeBattMv) || null,
    nodeRssi: Number.isFinite(state?.nodeRssi) ? state.nodeRssi : null,
    nodeSnr: Number.isFinite(state?.nodeSnr) ? state.nodeSnr : null,
    wifiRssi: Number.isFinite(state?.wifiRssi) ? state.wifiRssi : null,
    motorOn: state?.motorOn === true,
    fault: state?.fault && state.fault !== 'none' ? state.fault : null,
    otaFailed: state?.ota?.status === 'failed',
    setupDone: state?.setupDone === true,
  };
}

function writeFleetEvent(res, status) {
  if (!res.destroyed && !res.writableEnded) {
    res.write(`data: ${JSON.stringify(status)}\n\n`);
  }
}

function broadcastFleetStatus(status) {
  for (const client of fleetClients) writeFleetEvent(client, status);
}

function removeFleetStateSubscription(id) {
  const subscription = fleetStateSubscriptions.get(id);
  if (subscription) {
    subscription.ref.off('value', subscription.onValue);
    fleetStateSubscriptions.delete(id);
  }
  fleetStateCache.delete(id);
  fleetOnlineCache.delete(id);
  broadcastFleetStatus({ deviceId: id, removed: true });
}

function refreshFleetOnlineTransitions() {
  const now = Date.now();
  for (const [id, state] of fleetStateCache) {
    const status = fleetStatus(id, state, now);
    if (fleetOnlineCache.get(id) === status.online) continue;
    fleetOnlineCache.set(id, status.online);
    broadcastFleetStatus(status);
  }
}

let syncFleetRunning = false;
async function syncFleetStateSubscriptions() {
  if (syncFleetRunning) return;
  syncFleetRunning = true;
  try {
    const ids = (await listDeviceIds()).filter(validDeviceId);
    const current = new Set(ids);
    for (const id of ids) {
      if (fleetStateSubscriptions.has(id)) continue;
      const stateRef = db.ref(`devices/${id}/state`);
      const onValue = (snapshot) => {
        const state = snapshot.val() ?? {};
        fleetStateCache.set(id, state);
        const status = fleetStatus(id, state);
        fleetOnlineCache.set(id, status.online);
        broadcastFleetStatus(status);
      };
      const onError = (error) => console.error(`Status subscription failed for ${id}:`, error);
      stateRef.on('value', onValue, onError);
      fleetStateSubscriptions.set(id, { ref: stateRef, onValue });
    }
    for (const id of fleetStateSubscriptions.keys()) {
      if (current.has(id)) continue;
      removeFleetStateSubscription(id);
    }
  } catch (error) {
    console.error('Could not refresh controller status subscriptions:', error);
  } finally {
    syncFleetRunning = false;
  }
}

async function loadDevices() {
  const ids = (await listDeviceIds()).filter(validDeviceId);
  const now = Date.now();
  const result = [];
  // Fetch only small info/latest events, reusing live fleetStateCache when already subscribed.
  for (let start = 0; start < ids.length; start += 25) {
    const batch = await Promise.all(ids.slice(start, start + 25).map(async (id) => {
      const cachedState = fleetStateCache.get(id);
      const [infoSnap, stateSnap, eventsSnap] = await Promise.all([
        db.ref(`devices/${id}/info`).get(),
        cachedState ? Promise.resolve(null) : db.ref(`devices/${id}/state`).get(),
        db.ref(`devices/${id}/events`).orderByChild('at').limitToLast(20).get(),
      ]);
      const info = infoSnap.val() ?? {};
      const state = cachedState ?? stateSnap?.val() ?? {};
      const events = eventsSnap.val() ?? {};
      const updatedAt = Number(state.updatedAt) || 0;
      const online = updatedAt > 0 && now - updatedAt <= OFFLINE_AFTER_MS;
      const issues = [];
      const faultDetails = {
        LINK_LOST: ['Sensor connection lost', 'The controller lost contact with the tank sensor; the pump is stopped for safety.'],
        SENSOR: ['Sensor reading problem', 'The sensor is returning invalid readings. Check its position, wiring, and water surface.'],
        MAX_RUN: ['Pump ran too long', 'The maximum run time was reached. Check the tank, pump, and for possible leaks.'],
        NO_FLOW: ['Water level did not rise', 'The pump ran but the level did not rise enough. Check the water supply and pump.'],
        POWER: ['Controller power problem', 'The controller restarted while switching the pump. Check the power supply.'],
      };
      if (!online) {
        issues.push({ type: 'controller_offline', title: 'Controller offline', detail: 'No recent status update from the controller.', at: updatedAt || null });
      }
      if (state.fault && state.fault !== 'none') {
        const [title, detail] = faultDetails[state.fault] ?? ['Controller fault', String(state.fault)];
        issues.push({ type: state.fault, title, detail, at: updatedAt || null });
      }
      const nodeRssi = Number.isFinite(state.nodeRssi) ? state.nodeRssi : null;
      const nodeSnr = Number.isFinite(state.nodeSnr) ? state.nodeSnr : null;
      const wifiRssi = Number.isFinite(state.wifiRssi) ? state.wifiRssi : null;
      if (online && state.setupDone && state.nodeOnline === false) {
        const loraDetail = nodeRssi != null
          ? ` Last LoRa: ${nodeRssi} dBm${nodeSnr != null ? `, SNR ${nodeSnr} dB` : ''}.`
          : '';
        issues.push({ type: 'sensor_offline', title: 'Tank sensor not reporting', detail: `The controller is online but has not heard from the tank sensor.${loraDetail}`, at: updatedAt });
      }
      const battMv = Number(state.nodeBattMv) || 0;
      if (online && battMv > 0 && battMv < LOW_SENSOR_BATTERY_MV) {
        issues.push({ type: 'low_battery', title: 'Tank sensor battery low', detail: `Sensor battery is ${(battMv / 1000).toFixed(2)} V (low-battery alert below 3.4 V).`, at: updatedAt });
      }
      if (state.ota?.status === 'failed') {
        issues.push({ type: 'ota_failed', title: 'Firmware update failed', detail: state.ota.error ? `Update problem: ${String(state.ota.error).replaceAll('_', ' ')}.` : 'The latest firmware update failed.', at: updatedAt || null });
      }
      for (const event of Object.values(events)) {
        if (!event || !Number.isFinite(event.at) || now - event.at > 7 * 86400000) continue;
        if (event.type === 'leak_suspected') {
          issues.push({ type: 'leak_suspected', title: 'Possible leak detected', detail: `The tank level dropped ${Number(event.dropPct) || 0}% overnight while the pump was off.`, at: event.at, recent: true });
        } else if (event.type === 'pump_slow') {
          issues.push({ type: 'pump_slow', title: 'Pump filling slower than usual', detail: `Recent fills were ${Number(event.slowerPct) || 0}% slower than normal.`, at: event.at, recent: true });
        }
      }
      const ownerUid = typeof info.ownerUid === 'string' && info.ownerUid ? info.ownerUid : null;
      return {
        id,
        name: typeof info.name === 'string' && info.name ? info.name : 'Unclaimed controller',
        claimed: ownerUid !== null,
        ownerUid,
        tankLitres: Number.isFinite(info.tankLitres) ? info.tankLitres : null,
        firmware: state.fw || info.fw || 'Unknown',
        online,
        updatedAt,
        levelPct: Number.isFinite(state.levelPct) ? state.levelPct : null,
        distanceCm: Number.isFinite(state.distanceCm) ? state.distanceCm : null,
        nodeOnline: state.nodeOnline === true,
        nodeBattMv: battMv || null,
        nodeRssi,
        nodeSnr,
        wifiRssi,
        motorOn: state.motorOn === true,
        fault: state.fault && state.fault !== 'none' ? state.fault : null,
        issues,
      };
    }));
    result.push(...batch);
  }
  return result;
}

async function listHumanAuthUsers() {
  const records = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    records.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return records;
}

function validDeviceId(id) {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

function expoHeaders() {
  const headers = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  };
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }
  return headers;
}

async function verifyAppPushReceipts(ticketToTarget) {
  const ids = Object.keys(ticketToTarget);
  if (!ids.length) return;
  for (let i = 0; i < ids.length; i += 1000) {
    const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
      method: 'POST',
      headers: expoHeaders(),
      body: JSON.stringify({ ids: ids.slice(i, i + 1000) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) continue;
    const result = await response.json();
    const staleDeletes = [];
    for (const [id, receipt] of Object.entries(result.data ?? {})) {
      if (receipt?.status === 'error' && receipt.details?.error === 'DeviceNotRegistered') {
        const target = ticketToTarget[id];
        if (target?.uid && target?.tokenKey) {
          staleDeletes.push(
            db.ref(`users/${target.uid}/pushTokens/${target.tokenKey}`).remove().catch(() => undefined),
          );
        }
      }
    }
    if (staleDeletes.length) await Promise.all(staleDeletes);
  }
}

async function sendAppUpdatePushes(targets) {
  let notifiedPhones = 0;
  const staleDeletes = [];
  const ticketToTarget = {};
  for (let i = 0; i < targets.length; i += 100) {
    const chunk = targets.slice(i, i + 100);
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: expoHeaders(),
      body: JSON.stringify(chunk.map((item) => item.message)),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Expo Push API returned HTTP ${response.status}`);
    const result = await response.json();
    for (const [index, ticket] of (result.data ?? []).entries()) {
      const target = chunk[index];
      if (ticket?.status === 'ok') {
        notifiedPhones += 1;
        if (ticket.id && target) ticketToTarget[ticket.id] = target;
      } else if (ticket?.details?.error === 'DeviceNotRegistered' && target?.uid && target?.tokenKey) {
        staleDeletes.push(
          db.ref(`users/${target.uid}/pushTokens/${target.tokenKey}`).remove().catch(() => undefined),
        );
      }
    }
  }
  if (staleDeletes.length) await Promise.all(staleDeletes);
  if (Object.keys(ticketToTarget).length > 0) {
    setTimeout(() => {
      void verifyAppPushReceipts(ticketToTarget).catch(() => undefined);
    }, 15_000);
  }
  return notifiedPhones;
}

function validControllerId(id) {
  return /^AQS-[0-9A-F]{6}$/.test(id);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (isRead && url.pathname === '/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': dashboardHtml.length,
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:",
        'x-content-type-options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : dashboardHtml);
      return;
    }
    if (isRead && url.pathname === '/join') {
      const { valid, html } = renderJoinPageHtml(url.searchParams, {
        apkUrl: process.env.AQUASENSE_TEST_APK_URL,
      });
      res.writeHead(valid ? 200 : 400, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': Buffer.byteLength(html),
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:",
        'x-content-type-options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/config') {
      json(res, 200, { apiKey });
      return;
    }
    const logsMatch = url.pathname.match(/^\/api\/devices\/([^/]+)\/logs$/);
    if (req.method === 'GET' && logsMatch) {
      if (!(await requireAdmin(req, res))) return;
      const [, deviceId] = logsMatch;
      if (!validDeviceId(deviceId)) {
        json(res, 400, { error: 'Invalid controller ID.' });
        return;
      }
      const [events, levels, commands, info, state, adminConfig] = await Promise.all([
        db.ref(`devices/${deviceId}/events`).get(),
        db.ref(`devices/${deviceId}/levels`).get(),
        db.ref(`devices/${deviceId}/commands`).get(),
        db.ref(`devices/${deviceId}/info`).get(),
        db.ref(`devices/${deviceId}/state`).get(),
        db.ref(`devices/${deviceId}/adminConfig`).get(),
      ]);
      const infoVal = info.val() ?? null;
      const stateVal = state.val() ?? null;
      const eventData = events.val() ?? {};
      const tankLitres = Number(infoVal?.tankLitres) || null;
      json(res, 200, {
        deviceId,
        tankLitres,
        state: stateVal ? { fw: stateVal.fw || null } : null,
        adminConfig: adminConfig.val() ?? null,
        events: eventData,
        levels: levels.val() ?? {},
        commands: commands.val() ?? {},
        waterAnalytics: waterAnalytics(eventData, tankLitres, Date.now()),
        loadedAt: Date.now(),
      });
      return;
    }
    const liveMatch = url.pathname.match(/^\/api\/devices\/([^/]+)\/live$/);
    if (req.method === 'GET' && liveMatch) {
      if (!(await requireAdmin(req, res))) return;
    const [, deviceId] = liveMatch;
      if (!validDeviceId(deviceId)) {
        json(res, 400, { error: 'Invalid controller ID.' });
        return;
      }
      const stateRef = db.ref(`devices/${deviceId}/state`);
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write('retry: 5000\n\n');
      const sendState = (snapshot) => {
        if (res.destroyed || res.writableEnded) return;
        const state = snapshot.val() ?? {};
        const updatedAt = Number(state.updatedAt) || 0;
        res.write(`data: ${JSON.stringify({
          levelPct: Number.isFinite(state.levelPct) ? state.levelPct : null,
          distanceCm: Number.isFinite(state.distanceCm) ? state.distanceCm : null,
          fw: state.fw || null,
          mode: state.mode || null,
          setupDone: state.setupDone === true,
          updatedAt,
          online: updatedAt > 0 && Date.now() - updatedAt <= OFFLINE_AFTER_MS,
          nodeOnline: state.nodeOnline === true,
          nodeBattMv: Number(state.nodeBattMv) || null,
          nodeRssi: Number.isFinite(state.nodeRssi) ? state.nodeRssi : null,
          nodeSnr: Number.isFinite(state.nodeSnr) ? state.nodeSnr : null,
          wifiRssi: Number.isFinite(state.wifiRssi) ? state.wifiRssi : null,
          motorOn: state.motorOn === true,
          fault: state.fault && state.fault !== 'none' ? state.fault : null,
        })}\n\n`);
      };
      const keepAlive = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
      }, 25_000);
      const onError = () => {
        clearInterval(keepAlive);
        if (!res.destroyed && !res.writableEnded) res.end();
      };
      stateRef.on('value', sendState, onError);
      res.on('close', () => {
        clearInterval(keepAlive);
        stateRef.off('value', sendState);
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/status') {
      if (!(await requireAdmin(req, res))) return;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write('retry: 5000\n\n');
      fleetClients.add(res);
      for (const [id, state] of fleetStateCache) {
        writeFleetEvent(res, fleetStatus(id, state));
      }
      const heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
      }, 25_000);
      res.on('close', () => {
        clearInterval(heartbeat);
        fleetClients.delete(res);
      });
      return;
    }
    const settingsMatch = url.pathname.match(/^\/api\/devices\/([^/]+)\/settings$/);
    if (req.method === 'PUT' && settingsMatch) {
      const adminUser = await requireAdmin(req, res);
      if (!adminUser) return;
      const [, deviceId] = settingsMatch;
      if (!validControllerId(deviceId)) {
        json(res, 400, { error: 'Invalid controller ID.' });
        return;
      }
      const body = await readJson(req);
      const [maxRunSnap, stateSnap, retiredSnap] = await Promise.all([
        db.ref(`devices/${deviceId}/config/maxRunMin`).get(),
        db.ref(`devices/${deviceId}/state/fw`).get(),
        db.ref(`retiredControllers/${deviceId}`).get(),
      ]);
      if (retiredSnap.exists()) {
        json(res, 409, { error: 'Controller has been retired.' });
        return;
      }
      const maxRunRaw = maxRunSnap.val() == null ? null : Number(maxRunSnap.val());
      const parsed = validateAdminSettingsPayload(body, Number.isFinite(maxRunRaw) ? maxRunRaw : null);
      if (!parsed.ok) {
        json(res, 400, { error: parsed.error });
        return;
      }
      const now = Date.now();
      const updatedBy = `admin_${adminUser.uid}`;
      const adminPatch = { ...parsed.adminConfig, updatedAt: now, updatedBy };
      await db.ref(`devices/${deviceId}/adminConfig`).update(adminPatch);
      const savedAdminSnap = await db.ref(`devices/${deviceId}/adminConfig`).get();
      const adminWrite = savedAdminSnap.val() ?? adminPatch;

      const fw = String(stateSnap.val() || '');
      const supportsLiveAdminSync = compareVersions(fw, '1.9.0') >= 0;
      if (supportsLiveAdminSync) {
        await db.ref(`devices/${deviceId}/commands`).push({
          cmd: 'sync_config',
          by: updatedBy,
          at: now,
          status: 'pending',
        });
      }
      json(res, 200, {
        saved: true,
        adminConfig: adminWrite,
        supportsLiveAdminSync,
      });
      return;
    }
    const commandMatch = url.pathname.match(/^\/api\/devices\/([^/]+)\/command$/);
    if (req.method === 'POST' && commandMatch) {
      const adminUser = await requireAdmin(req, res);
      if (!adminUser) return;
      const [, deviceId] = commandMatch;
      if (!validControllerId(deviceId)) {
        json(res, 400, { error: 'Invalid controller ID.' });
        return;
      }
      const retiredSnap = await db.ref(`retiredControllers/${deviceId}`).get();
      if (retiredSnap.exists()) {
        json(res, 409, { error: 'Controller has been retired.' });
        return;
      }
      const body = await readJson(req);
      const cmd = String(body.cmd || '');
      const ALLOWED_CMDS = new Set([
        'update_firmware', 'watch', 'watch_off', 'pair', 'pair_id', 'unpair', 'reboot',
      ]);
      if (!ALLOWED_CMDS.has(cmd)) {
        json(res, 400, { error: 'Unsupported installer command.' });
        return;
      }
      const payload = { cmd, by: `admin_${adminUser.uid}`, at: Date.now(), status: 'pending' };
      if (cmd === 'pair_id') {
        const nodeId = Number(body.nodeId);
        if (!Number.isInteger(nodeId) || nodeId <= 0 || nodeId > 0xffffff) {
          json(res, 400, { error: 'Enter a valid Tank Node ID (1 to 16777215).' });
          return;
        }
        payload.nodeId = nodeId;
      }
      if (cmd === 'watch') {
        const mins = body.minutes == null ? 10 : Number(body.minutes);
        if (!Number.isInteger(mins) || mins < 1 || mins > 60) {
          json(res, 400, { error: 'Watch duration must be 1 to 60 minutes.' });
          return;
        }
        payload.minutes = mins;
      }

      const [initialStateSnap, releaseSnap] =
        cmd === 'update_firmware'
          ? await Promise.all([
              db.ref(`devices/${deviceId}/state`).get(),
              db.ref('firmware/controller/version').get(),
            ])
          : [null, null];
      const initialFw = String(initialStateSnap?.val()?.fw || '');
      const latestFw = String(releaseSnap?.val() || '');
      const alreadyUpToDate = !!(initialFw && latestFw && compareVersions(initialFw, latestFw) >= 0);
      if (cmd === 'update_firmware' && alreadyUpToDate) {
        json(res, 200, {
          commandId: null,
          status: 'done',
          reason: 'up_to_date',
          fw: initialFw,
          latestFw,
        });
        return;
      }
      const initialOtaAt = Number(initialStateSnap?.val()?.updatedAt) || 0;
      const initialOtaStatus = String(initialStateSnap?.val()?.ota?.status || '');
      const otaRef = cmd === 'update_firmware' ? db.ref(`devices/${deviceId}/state`) : null;

      const cmdRef = db.ref(`devices/${deviceId}/commands`).push();
      const timeoutMs = cmd === 'update_firmware' ? 25_000 : 10_000;
      const result = await new Promise((resolve) => {
        let settled = false;
        let sawActiveOta = false;
        let cmdWritten = false;
        const onResClose = () => {
          if (!res.writableFinished) {
            if (cmdWritten && !settled) void cmdRef.remove().catch(() => undefined);
            finish({ status: 'closed', reason: null });
          }
        };
        const finish = (outcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cmdRef.off('value', onVal);
          if (otaRef) otaRef.off('value', onOtaState);
          res.off('close', onResClose);
          resolve(outcome);
        };
        const onVal = (snap) => {
          const val = snap.val();
          if (!val || val.status === 'pending') return;
          if (cmd === 'update_firmware' && val.status === 'done' && !val.reason && alreadyUpToDate) {
            finish({ status: 'done', reason: 'up_to_date' });
            return;
          }
          finish({ status: val.status, reason: val.reason ?? null });
        };
        const onOtaState = (snap) => {
          const st = snap.val();
          if (!st || typeof st !== 'object') return;
          const updatedAt = Number(st.updatedAt) || 0;
          const fw = String(st.fw || '');
          const fwChanged = !!(initialFw && fw && fw !== initialFw);
          if (updatedAt <= initialOtaAt && !fwChanged) return;
          const otaStatus = String(st.ota?.status || '');
          if (otaStatus === 'downloading' || otaStatus === 'installing' || otaStatus === 'restarting') {
            sawActiveOta = true;
          }
          if (otaStatus === 'failed') {
            if (sawActiveOta || initialOtaStatus !== 'failed') {
              finish({ status: 'rejected', reason: st.ota?.error || 'ota_failed' });
            }
          } else if (
            otaStatus === 'downloading' ||
            otaStatus === 'installing' ||
            otaStatus === 'restarting' ||
            (otaStatus === 'up_to_date' && (sawActiveOta || initialOtaStatus !== 'up_to_date')) ||
            fwChanged
          ) {
            finish({ status: 'done', reason: otaStatus === 'up_to_date' ? 'up_to_date' : 'ota_started' });
          }
        };
        const timer = setTimeout(() => {
          void cmdRef.remove().catch(() => undefined);
          finish({ status: 'timeout', reason: null });
        }, timeoutMs);
        cmdRef.on('value', onVal, () => finish({ status: 'timeout', reason: null }));
        if (otaRef) otaRef.on('value', onOtaState, () => undefined);
        res.on('close', onResClose);
        void cmdRef.set(payload)
          .then(() => { cmdWritten = true; })
          .catch(() => finish({ status: 'error', reason: 'write_failed' }));
      });
      if (result.status === 'closed') return;
      json(res, 200, { commandId: cmdRef.key, ...result });
      return;
    }
    const deleteLogsMatch = url.pathname.match(
      /^\/api\/devices\/([^/]+)\/logs\/(events|levels)$/,
    );
    if (req.method === 'DELETE' && deleteLogsMatch) {
      if (!(await requireAdmin(req, res))) return;
      const [, deviceId, logType] = deleteLogsMatch;
      if (!validDeviceId(deviceId)) {
        json(res, 400, { error: 'Invalid controller ID.' });
        return;
      }
      const body = await readJson(req);
      if (body.confirm !== deviceId) {
        json(res, 400, { error: 'Confirmation must match the controller ID.' });
        return;
      }
      await db.ref(`devices/${deviceId}/${logType}`).remove();
      json(res, 200, { deleted: true, deviceId, logType });
      return;
    }
    const deleteControllerMatch = url.pathname.match(/^\/api\/devices\/([^/]+)$/);
    if (req.method === 'DELETE' && deleteControllerMatch) {
      if (!(await requireAdmin(req, res))) return;
      const [, deviceId] = deleteControllerMatch;
      if (!validControllerId(deviceId)) {
        json(res, 400, { error: 'Invalid controller ID.' });
        return;
      }
      const body = await readJson(req);
      if (body.confirm !== deviceId || body.permanent !== true) {
        json(res, 400, { error: 'Type the controller ID and confirm permanent removal.' });
        return;
      }

      const deviceSnap = await db.ref(`devices/${deviceId}`).get();
      const ownerUid = deviceSnap.child('info/ownerUid').val();
      const authUid = `device_${deviceId}`;

      // Delete only the controller's dedicated login, never the owner's human account.
      try {
        await auth.deleteUser(authUid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }

      // The tombstone blocks a stale controller token from recreating data if it is still powered on.
      const updates = {
        [`retiredControllers/${deviceId}`]: true,
        [`devices/${deviceId}`]: null,
        [`claimCodes/${deviceId}`]: null,
        [`notificationState/deviceOffline/${deviceId}`]: null,
      };
      if (typeof ownerUid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(ownerUid)) {
        updates[`users/${ownerUid}/devices/${deviceId}`] = null;
      }
      const membersVal = deviceSnap.child('members').val();
      if (membersVal && typeof membersVal === 'object') {
        for (const memberUid of Object.keys(membersVal)) {
          if (/^[A-Za-z0-9_-]{1,128}$/.test(memberUid)) {
            updates[`users/${memberUid}/devices/${deviceId}`] = null;
          }
        }
      }
      await db.ref().update(updates);
      removeFleetStateSubscription(deviceId);
      json(res, 200, {
        deleted: true,
        deviceId,
        deviceLoginRemoved: true,
        ownerAccountDeleted: false,
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/app-update') {
      const adminUser = await requireAdmin(req, res);
      if (!adminUser) return;
      const body = await readJson(req);
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 140) : '';
      const notify = body.notify !== false;
      const requestedAt = Date.now();
      const appRelease = {
        requestedAt,
        requestedBy: adminUser.email || adminUser.uid,
        ...(note ? { note } : {}),
      };
      await db.ref('appRelease').set(appRelease);

      let notifiedPhones = 0;
      let totalPhones = 0;
      let pushError = null;
      if (notify) {
        try {
          const usersSnap = await db.ref('users').get();
          const targets = buildAppUpdatePushTargets(usersSnap.val() ?? {}, { note, requestedAt });
          totalPhones = targets.length;
          if (targets.length) notifiedPhones = await sendAppUpdatePushes(targets);
        } catch (error) {
          pushError = error?.message || 'Push notification request failed.';
        }
      }
      json(res, 200, { ok: true, appRelease, notifiedPhones, totalPhones, pushError });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/devices') {
      if (!(await requireAdmin(req, res))) return;
      const [rawDevices, rawUsers, usersSnap, release, appReleaseSnap] = await Promise.all([
        loadDevices(),
        listHumanAuthUsers(),
        db.ref('users').get(),
        db.ref('firmware/controller').get(),
        db.ref('appRelease').get(),
      ]);
      const users = summarizeAuthUsers(rawUsers, rawDevices, usersSnap.val() ?? {});
      const userByUid = new Map(users.map((user) => [user.uid, user]));
      const devices = rawDevices.map(({ ownerUid, ...device }) => {
        const owner = ownerUid ? userByUid.get(ownerUid) : null;
        return {
          ...device,
          owner: ownerUid
            ? {
                uid: ownerUid,
                displayName: owner?.displayName ?? null,
                email: owner?.email ?? null,
                providers: owner?.providers ?? [],
                lastSignInAt: owner?.lastSignInAt ?? null,
              }
            : null,
        };
      });
      json(res, 200, {
        devices,
        users,
        release: release.val() ?? null,
        appRelease: appReleaseSnap.val() ?? null,
        serverTime: Date.now(),
      });
      return;
    }
    if (isRead && url.pathname === '/download/aquasense-dev.apk') {
      const apkPath = process.env.AQUASENSE_APK_PATH || '/var/lib/aquasense/aquasense-dev.apk';
      try {
        const info = await stat(apkPath);
        if (!info.isFile()) throw new Error('not_file');
        res.writeHead(200, {
          'content-type': 'application/vnd.android.package-archive',
          'content-length': info.size,
          'content-disposition': 'attachment; filename="AquaSense-Dev.apk"',
          'cache-control': 'public, max-age=300',
          'x-content-type-options': 'nosniff',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        createReadStream(apkPath)
          .on('error', () => {
            if (!res.headersSent) json(res, 500, { error: 'Could not read APK file.' });
            else res.destroy();
          })
          .pipe(res);
      } catch {
        const fallback =
          process.env.AQUASENSE_TEST_APK_URL ||
          'https://expo.dev/artifacts/eas/VcLA3hJ1lzBbliL7Myj92JKJNq_5CFG7MDLnHJNsJ1Y.apk';
        res.writeHead(302, { location: fallback, 'cache-control': 'no-store' });
        res.end();
      }
      return;
    }
    if (isRead && /^\/firmware\/controller-\d+\.\d+\.\d+\.bin$/.test(url.pathname)) {
      const fwDir = process.env.AQUASENSE_FIRMWARE_DIR || '/var/lib/aquasense/firmware';
      const fwFile = url.pathname.slice('/firmware/'.length);
      const fwPath = `${fwDir}/${fwFile}`;
      try {
        const info = await stat(fwPath);
        if (!info.isFile()) throw new Error('not_file');
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': info.size,
          'cache-control': 'public, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        createReadStream(fwPath)
          .on('error', () => {
            if (!res.headersSent) json(res, 500, { error: 'Could not read firmware file.' });
            else res.destroy();
          })
          .pipe(res);
      } catch {
        json(res, 404, { error: 'Firmware binary not found.' });
      }
      return;
    }
    if (isRead && url.pathname === '/favicon.ico') {
      res.writeHead(200, {
        'content-type': 'image/x-icon',
        'content-length': faviconIco.length,
        'cache-control': 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? undefined : faviconIco);
      return;
    }
    if (isRead && url.pathname === '/favicon.png') {
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': faviconPng.length,
        'cache-control': 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? undefined : faviconPng);
      return;
    }
    if (
      isRead &&
      (url.pathname === '/apple-touch-icon.png' || url.pathname === '/apple-touch-icon-precomposed.png')
    ) {
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': appleTouchIconPng.length,
        'cache-control': 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? undefined : appleTouchIconPng);
      return;
    }
    if (isRead && url.pathname === '/favicon.svg') {
      res.writeHead(200, {
        'content-type': 'image/svg+xml; charset=utf-8',
        'content-length': Buffer.byteLength(faviconSvg),
        'cache-control': 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? undefined : faviconSvg);
      return;
    }
    json(res, 404, { error: 'Not found' });
  } catch (error) {
    if (error?.statusCode === 400 || error?.statusCode === 413) {
      json(res, error.statusCode, { error: error.message });
      return;
    }
    console.error('Dashboard request failed:', error);
    json(res, 500, { error: 'Could not load controller data. Try again shortly.' });
  }
});

const port = Number(process.env.PORT) || 4173;
void syncFleetStateSubscriptions();
setInterval(() => void syncFleetStateSubscriptions(), 30_000);
setInterval(refreshFleetOnlineTransitions, 5_000);
server.listen(port, '0.0.0.0', () => {
  console.log(`AquaSense admin dashboard listening on port ${port}`);
});
