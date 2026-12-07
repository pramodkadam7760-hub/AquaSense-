import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';

import type { LanguagePref } from '@/store/appStore';
import type { NotificationPrefs } from '@/types/aquasense';
import { deviceLanguage } from '@/i18n';
import { USE_MOCK } from './index';

const REGISTRATION_KEY = 'aquasense.push.registration.v1';
const LOCALE_SYNC_KEY = 'aquasense.push.locale.v1';
const PROMPTED_KEY = 'aquasense.push.prompted.v1';
let syncedLaunchKey: string | null = null;

interface LocalRegistration {
  uid: string;
  tokenKey: string;
  syncedAt?: number;
}

export function supportsPushNotifications(): boolean {
  return (
    !USE_MOCK &&
    (Platform.OS === 'android' || Platform.OS === 'ios') &&
    requireOptionalNativeModule('ExpoPushTokenManager') !== null
  );
}

export function getNotifications() {
  if (!supportsPushNotifications()) return null;
  // Importing expo-notifications loads native modules immediately, even before any API call.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-notifications') as typeof import('expo-notifications');
}

function isGranted(
  status: import('expo-notifications').NotificationPermissionsStatus,
  provisional: import('expo-notifications').IosAuthorizationStatus,
): boolean {
  return status.granted || status.ios?.status === provisional;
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

async function getLocalRegistration(): Promise<LocalRegistration | null> {
  const value = await AsyncStorage.getItem(REGISTRATION_KEY);
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as LocalRegistration;
    return typeof parsed.uid === 'string' && typeof parsed.tokenKey === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

async function removeRegistration(registration: LocalRegistration): Promise<void> {
  const { db } = getFirebase();
  const { ref, remove } = getDatabaseApi();
  await remove(ref(db, `users/${registration.uid}/pushTokens/${registration.tokenKey}`));
}

export async function notificationsAllowed(): Promise<boolean> {
  const notifications = getNotifications();
  if (!notifications) return false;
  return isGranted(
    await notifications.getPermissionsAsync(),
    notifications.IosAuthorizationStatus.PROVISIONAL,
  );
}

/** Ask after the user opens notification settings, then associate the Expo token with their account. */
export async function enablePushNotifications(
  uid: string,
  options: { skipIfRecent?: boolean } = {},
): Promise<'enabled' | 'denied' | 'unsupported'> {
  const notifications = getNotifications();
  if (!notifications) return 'unsupported';
  const provisional = notifications.IosAuthorizationStatus.PROVISIONAL;

  if (Platform.OS === 'android') {
    await notifications.setNotificationChannelAsync('aquasense-alerts', {
      name: 'AquaSense alerts',
      importance: notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#0078C0',
    });
  }

  const current = await notifications.getPermissionsAsync();
  const permission = isGranted(current, provisional)
    ? current
    : await notifications.requestPermissionsAsync();
  if (!isGranted(permission, provisional)) return 'denied';

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) throw new Error('Expo project ID is missing from app config.');
  const token = (await notifications.getExpoPushTokenAsync({ projectId })).data;
  const tokenKey = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token);
  const launchKey = `${uid}:${tokenKey}`;
  const previous = await getLocalRegistration();
  if (
    options.skipIfRecent &&
    syncedLaunchKey === launchKey &&
    previous?.uid === uid &&
    previous.tokenKey === tokenKey
  ) {
    return 'enabled';
  }
  if (previous && (previous.uid !== uid || previous.tokenKey !== tokenKey)) {
    await removeRegistration(previous).catch(() => undefined);
  }

  const { db } = getFirebase();
  const { ref, set } = getDatabaseApi();
  const syncedAt = Date.now();
  await set(ref(db, `users/${uid}/pushTokens/${tokenKey}`), {
    token,
    platform: Platform.OS,
    updatedAt: syncedAt,
  });
  syncedLaunchKey = launchKey;
  await AsyncStorage.setItem(REGISTRATION_KEY, JSON.stringify({ uid, tokenKey, syncedAt }));
  return 'enabled';
}

/** Re-register silently on launch only if notification permission was previously granted. */
export async function registerIfAlreadyAllowed(uid: string, force = false): Promise<void> {
  if (await notificationsAllowed()) await enablePushNotifications(uid, { skipIfRecent: !force });
}

async function hasPromptedForPush(uid: string): Promise<boolean> {
  const raw = await AsyncStorage.getItem(PROMPTED_KEY).catch(() => null);
  if (!raw) return false;
  try {
    const map = JSON.parse(raw) as Record<string, boolean>;
    return map?.[uid] === true;
  } catch {
    return false;
  }
}

async function markPromptedForPush(uid: string): Promise<void> {
  const raw = await AsyncStorage.getItem(PROMPTED_KEY).catch(() => null);
  let map: Record<string, boolean> = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, boolean>;
      if (parsed && typeof parsed === 'object') map = parsed;
    } catch {
      map = {};
    }
  }
  map[uid] = true;
  await AsyncStorage.setItem(PROMPTED_KEY, JSON.stringify(map)).catch(() => undefined);
}

/** Register silently if granted, or ask OS notification permission once per account. */
export async function ensurePushNotificationsPrompted(uid: string): Promise<void> {
  const notifications = getNotifications();
  if (!notifications) return;
  const provisional = notifications.IosAuthorizationStatus.PROVISIONAL;
  const current = await notifications.getPermissionsAsync();
  if (isGranted(current, provisional)) {
    await enablePushNotifications(uid, { skipIfRecent: true });
    return;
  }
  if (current.canAskAgain === false || (await hasPromptedForPush(uid))) return;
  await markPromptedForPush(uid);
  await enablePushNotifications(uid);
}

/** Remove this app installation's token after sign-out without blocking offline logouts. */
export async function unregisterPushNotifications(): Promise<void> {
  const registration = await getLocalRegistration();
  syncedLaunchKey = null;
  await AsyncStorage.removeItem(LOCALE_SYNC_KEY).catch(() => undefined);
  let removed = !registration || USE_MOCK || Platform.OS === 'web';
  if (registration && !USE_MOCK && Platform.OS !== 'web') {
    removed = await Promise.race([
      removeRegistration(registration)
        .then(() => true)
        .catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
    ]);
  }
  if (removed) {
    await AsyncStorage.removeItem(REGISTRATION_KEY).catch(() => undefined);
  }
}

export async function readNotificationSettings(
  uid: string,
): Promise<{ prefs: NotificationPrefs | null; locale: 'en' | 'kn' | 'hi' | null }> {
  if (USE_MOCK) return { prefs: null, locale: null };
  const { db } = getFirebase();
  const { get, ref } = getDatabaseApi();
  const snapshot = await get(ref(db, `users/${uid}`));
  const userData = snapshot.val() as {
    notificationPrefs?: NotificationPrefs;
    notificationLocale?: 'en' | 'kn' | 'hi';
  } | null;
  return {
    prefs: userData?.notificationPrefs ?? null,
    locale: userData?.notificationLocale ?? null,
  };
}

export async function saveNotificationSettings(
  uid: string,
  prefs: NotificationPrefs,
): Promise<void> {
  if (USE_MOCK) return;
  const { db } = getFirebase();
  const { ref, set } = getDatabaseApi();
  await set(ref(db, `users/${uid}/notificationPrefs`), prefs);
}

export async function saveNotificationLocale(uid: string, language: LanguagePref): Promise<void> {
  if (USE_MOCK || Platform.OS === 'web') return;
  const locale = language === 'system' ? deviceLanguage() : language;
  const tag = `${uid}:${locale}`;
  const last = await AsyncStorage.getItem(LOCALE_SYNC_KEY).catch(() => null);
  if (last === tag) return;
  const { db } = getFirebase();
  const { ref, set } = getDatabaseApi();
  await set(ref(db, `users/${uid}/notificationLocale`), locale);
  await AsyncStorage.setItem(LOCALE_SYNC_KEY, tag).catch(() => undefined);
}
