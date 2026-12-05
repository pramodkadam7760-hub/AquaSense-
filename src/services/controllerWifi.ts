// Connecting a controller to home Wi-Fi from inside the app (no browser):
//   1. the phone joins the controller's setup hotspot `AquaSense-XXXXXX` (native module, Android 10+)
//   2. the app talks to the controller at http://192.168.4.1/api/... (firmware phone_setup.h)
//   3. the phone goes back to its normal Wi-Fi / mobile data
// The hotspot password is on the controller label and in its QR code; it is remembered per tank.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';

interface AquaSenseWifiNative {
  isSupported(): boolean;
  connect(ssid: string, password: string, timeoutMs: number): Promise<boolean>;
  disconnect(): Promise<void>;
}

// Missing in Expo Go, on iOS and in builds made before the module was added
const native = requireOptionalNativeModule<AquaSenseWifiNative>('AquaSenseWifi');

const BASE = 'http://192.168.4.1/api';
const JOIN_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const KEY_RE = /^[0-9a-f]{16}$/;
const storeKey = (deviceId: string) => `aquasense.hotspot.${deviceId}`;

export const HOTSPOT_KEY_RE = KEY_RE;

/** In-app Wi-Fi setup works on this phone (Android 10+ with this app build). */
export function inAppWifiSupported(): boolean {
  try {
    return native?.isSupported() ?? false;
  } catch {
    return false;
  }
}

export function hotspotName(deviceId: string): string {
  return `AquaSense-${deviceId.slice(4)}`;
}

export async function rememberHotspotKey(deviceId: string, key: string): Promise<void> {
  if (!KEY_RE.test(key)) return;
  try {
    await AsyncStorage.setItem(storeKey(deviceId), key);
  } catch {
    // not critical: the user can type it from the label
  }
}

export async function savedHotspotKey(deviceId: string): Promise<string | null> {
  try {
    const v = await AsyncStorage.getItem(storeKey(deviceId));
    return v && KEY_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

export type ControllerWifiError =
  | 'unsupported' // no native module / old Android
  | 'join_failed' // hotspot not found, wrong password or the user said no
  | 'no_answer' // joined, but the controller did not answer (pump running, page busy)
  | 'wrong_key' // controller refused the hotspot password
  | 'busy' // a Wi-Fi test is already running
  | 'invalid'; // Wi-Fi name / password not accepted

export class ControllerWifiFailure extends Error {
  constructor(public readonly code: ControllerWifiError) {
    super(code);
    this.name = 'ControllerWifiFailure';
  }
}

export interface ControllerInfo {
  id: string;
  fw: string;
  setupDone: boolean;
  sensorPaired: boolean;
  distanceCm: number | null;
  wifi: { ssid: string; connected: boolean };
}
export interface WifiNetwork {
  ssid: string;
  rssi: number;
  secure: boolean;
}
export type WifiTestState = 'idle' | 'testing' | 'connected' | 'failed';

/** Joins the setup hotspot. Android shows its own "Connect to …?" question once. */
export async function joinHotspot(deviceId: string, key: string): Promise<void> {
  if (!native || !inAppWifiSupported()) throw new ControllerWifiFailure('unsupported');
  try {
    await native.connect(hotspotName(deviceId), key, JOIN_TIMEOUT_MS);
  } catch {
    throw new ControllerWifiFailure('join_failed');
  }
}

/** Gives the phone back its normal Wi-Fi / mobile data. Safe to call any time. */
export async function leaveHotspot(): Promise<void> {
  try {
    await native?.disconnect();
  } catch {
    // already released
  }
}

async function call<T>(key: string, path: string, body?: object): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-AquaSense-Key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: abort.signal,
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (res.status === 401) throw new ControllerWifiFailure('wrong_key');
    if (res.status === 409) throw new ControllerWifiFailure('busy');
    if (!res.ok) throw new ControllerWifiFailure('invalid');
    return json;
  } catch (e) {
    if (e instanceof ControllerWifiFailure) throw e;
    throw new ControllerWifiFailure('no_answer');
  } finally {
    clearTimeout(timer);
  }
}

export const controllerApi = {
  info: (key: string) => call<ControllerInfo>(key, '/info'),
  /** Asks until the controller's scan is done (a few seconds). */
  async scan(key: string): Promise<WifiNetwork[]> {
    for (let i = 0; i < 15; i++) {
      const r = await call<{ scanning: boolean; networks?: WifiNetwork[] }>(key, '/scan');
      if (!r.scanning) return r.networks ?? [];
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    throw new ControllerWifiFailure('no_answer');
  },
  /** Sends the home Wi-Fi and waits for the controller's own connection test (up to ~30 s). */
  async connectHome(key: string, ssid: string, password: string): Promise<WifiTestState> {
    await call(key, '/wifi', { ssid, password });
    let missed = 0;
    for (let i = 0; i < 32; i++) {
      await new Promise((ok) => setTimeout(ok, 1000));
      try {
        const r = await call<{ state: WifiTestState }>(key, '/wifi');
        missed = 0;
        if (r.state === 'connected' || r.state === 'failed') return r.state;
      } catch (e) {
        // ESP32 AP hops channel briefly while STA joins a router on another channel: retry a few misses.
        if (e instanceof ControllerWifiFailure && e.code === 'no_answer' && ++missed <= 3) {
          continue;
        }
        throw e;
      }
    }
    return 'failed';
  },
  /** Closes the setup hotspot (only after home Wi-Fi works). */
  finish: (key: string) => call<{ closing: boolean }>(key, '/finish', {}),
};
