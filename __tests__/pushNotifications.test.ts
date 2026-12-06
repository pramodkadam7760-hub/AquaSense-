import { requireOptionalNativeModule } from 'expo';

import {
  enablePushNotifications,
  ensurePushNotificationsPrompted,
  notificationsAllowed,
} from '@/services/pushNotifications';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn(() => null) }));
jest.mock('expo-crypto', () => ({}));
jest.mock('@/services', () => ({ USE_MOCK: false }));
jest.mock('@/i18n', () => ({ deviceLanguage: () => 'en' }));
jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('expo-notifications', () => {
  throw new Error("Cannot find native module 'ExpoPushTokenManager'");
});

test('an installed build without native push support skips loading notifications', async () => {
  await expect(notificationsAllowed()).resolves.toBe(false);
  await expect(enablePushNotifications('user')).resolves.toBe('unsupported');
  await expect(ensurePushNotificationsPrompted('user')).resolves.toBeUndefined();
  expect(requireOptionalNativeModule).toHaveBeenCalledWith('ExpoPushTokenManager');
});
