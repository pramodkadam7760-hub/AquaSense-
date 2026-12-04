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

interface LocalRegistration {
  uid: string;
  tokenKey: string;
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
  const previous = await getLocalRegistration();
  if (previous && (previous.uid !== uid || previous.tokenKey !== tokenKey)) {
    await removeRegistration(previous).catch(() => undefined);
  }

  const { db } = getFirebase();
  const { ref, set } = getDatabaseApi();
  await set(ref(db, `users/${uid}/pushTokens/${tokenKey}`), {
    token,
    platform: Platform.OS,
    updatedAt: Date.now(),
  });
  await AsyncStorage.setItem(REGISTRATION_KEY, JSON.stringify({ uid, tokenKey }));
  return 'enabled';
}

/** Re-register silently on launch only if notification permission was previously granted. */
export async function registerIfAlreadyAllowed(uid: string): Promise<void> {
  if (await notificationsAllowed()) await enablePushNotifications(uid);
}

/** Remove this app installation's token after sign-out to avoid sending alerts to the wrong account. */
export async function unregisterPushNotifications(): Promise<void> {
  const registration = await getLocalRegistration();
  if (!registration) return;
  if (!USE_MOCK && Platform.OS !== 'web') {
    await removeRegistration(registration);
  }
  await AsyncStorage.removeItem(REGISTRATION_KEY);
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
  const { db } = getFirebase();
  const { ref, set } = getDatabaseApi();
  const locale = language === 'system' ? deviceLanguage() : language;
  await set(ref(db, `users/${uid}/notificationLocale`), locale);
}
