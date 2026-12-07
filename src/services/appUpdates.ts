import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

import { USE_MOCK } from './index';

const VERSION_SYNC_KEY = 'aquasense.appVersion.v1';
const RELEASE_SEEN_KEY = 'aquasense.appRelease.seenAt.v1';
const VERSION_SYNC_TTL_MS = 24 * 3600_000;
const FOREGROUND_CHECK_COOLDOWN_MS = 120_000;

let checkInFlight = false;
let lastCheckedAt = 0;
let setupFlowCount = 0;
let pendingReload = false;

export function enterSetupFlow(): void {
  setupFlowCount += 1;
}

export function leaveSetupFlow(): void {
  setupFlowCount = Math.max(0, setupFlowCount - 1);
  if (setupFlowCount === 0 && pendingReload) {
    pendingReload = false;
    void Updates.reloadAsync().catch(() => undefined);
  }
}

function supportsLiveAppSync(): boolean {
  return !USE_MOCK && (Platform.OS === 'android' || Platform.OS === 'ios');
}

function getFirebase() {
  // Firebase's native modules must stay out of Expo Go / mock mode.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('./firebase') as typeof import('./firebase')).firebase;
}

function getDatabaseApi() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@react-native-firebase/database') as typeof import('@react-native-firebase/database');
}

/** Report this phone's installed binary version and active OTA update ID to Firebase. */
export async function syncAppVersion(uid: string): Promise<void> {
  if (!supportsLiveAppSync()) return;
  const version = Constants.expoConfig?.version ?? '0.1.0';
  const updateId = Updates.updateId ?? '';
  const channel = Updates.channel ?? '';
  const platform = Platform.OS as 'android' | 'ios';
  const tag = `${uid}:${version}:${updateId}:${channel}:${platform}`;

  const cachedRaw = await AsyncStorage.getItem(VERSION_SYNC_KEY).catch(() => null);
  if (cachedRaw) {
    try {
      const cached = JSON.parse(cachedRaw) as { tag?: string; syncedAt?: number };
      if (
        cached.tag === tag &&
        typeof cached.syncedAt === 'number' &&
        Date.now() - cached.syncedAt < VERSION_SYNC_TTL_MS
      ) {
        return;
      }
    } catch {
      // Ignore corrupt cache and re-sync.
    }
  }

  const syncedAt = Date.now();
  const payload: Record<string, string | number> = {
    version,
    platform,
    updatedAt: syncedAt,
  };
  if (updateId) payload.updateId = updateId;
  if (channel) payload.channel = channel;

  const { db } = getFirebase();
  const { ref, set } = getDatabaseApi();
  await set(ref(db, `users/${uid}/appVersion`), payload);
  await AsyncStorage.setItem(VERSION_SYNC_KEY, JSON.stringify({ tag, syncedAt })).catch(() => undefined);
}

export type AppUpdateOutcome = 'updated' | 'latest' | 'unavailable' | 'busy' | 'failed';

/** Check EAS Updates and immediately reload into a newer OTA bundle when available. */
export async function checkAndApplyAppUpdate(
  force = false,
  onProgress?: (phase: 'checking' | 'downloading') => void,
): Promise<AppUpdateOutcome> {
  if (checkInFlight) return 'busy';
  if (!Updates.isEnabled || __DEV__) return 'unavailable';
  const now = Date.now();
  if (!force && now - lastCheckedAt < FOREGROUND_CHECK_COOLDOWN_MS) return 'latest';

  checkInFlight = true;
  lastCheckedAt = now;
  try {
    onProgress?.('checking');
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) return 'latest';
    onProgress?.('downloading');
    const fetched = await Updates.fetchUpdateAsync();
    if (!fetched.isNew && !fetched.isRollBackToEmbedded) return 'latest';
    if (setupFlowCount > 0) {
      pendingReload = true;
      return 'updated';
    }
    await Updates.reloadAsync();
    return 'updated';
  } catch {
    return 'failed';
  } finally {
    checkInFlight = false;
  }
}

/** Watch `/appRelease` for admin-triggered remote OTA app update requests. */
export function subscribeAppReleaseSignals(): () => void {
  if (!supportsLiveAppSync()) return () => undefined;
  const { db } = getFirebase();
  const { onValue, ref } = getDatabaseApi();
  const releaseRef = ref(db, 'appRelease');

  return onValue(
    releaseRef,
    (snapshot) => {
      const val = snapshot.val() as { requestedAt?: unknown } | null;
      const requestedAt = typeof val?.requestedAt === 'number' ? val.requestedAt : 0;
      if (!requestedAt) return;
      void AsyncStorage.getItem(RELEASE_SEEN_KEY)
        .then(async (raw) => {
          const seenAt = raw ? Number(raw) || 0 : 0;
          if (requestedAt <= seenAt) return;
          const outcome = await checkAndApplyAppUpdate(true);
          if (outcome === 'updated' || outcome === 'latest' || outcome === 'unavailable') {
            await AsyncStorage.setItem(RELEASE_SEEN_KEY, String(requestedAt)).catch(() => undefined);
          }
        })
        .catch(() => undefined);
    },
    () => undefined,
  );
}
