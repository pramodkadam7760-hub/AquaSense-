// Picks the service implementation (spec 5.2).
// Expo Go and web use the simulator. Installed native builds can opt into Firebase.
// The Firebase modules are only loaded in Firebase mode: their native code is not in Expo Go.
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

import type { AuthService } from './AuthService';
import type { DeviceService } from './DeviceService';
import { MockAuthService } from './MockAuthService';
import { MockDeviceService, type MockDebugApi } from './MockDeviceService';

export const USE_MOCK =
  process.env.EXPO_PUBLIC_USE_MOCK !== 'false' || Platform.OS === 'web' || isRunningInExpoGo();

function create(): { device: DeviceService; auth: AuthService; debug: MockDebugApi | null } {
  if (USE_MOCK) {
    const mock = new MockDeviceService();
    return { device: mock, auth: new MockAuthService(), debug: mock };
  }
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { FirebaseDeviceService } =
    require('./FirebaseDeviceService') as typeof import('./FirebaseDeviceService');
  const { FirebaseAuthService } =
    require('./FirebaseAuthService') as typeof import('./FirebaseAuthService');
  /* eslint-enable @typescript-eslint/no-require-imports */
  return { device: new FirebaseDeviceService(), auth: new FirebaseAuthService(), debug: null };
}

const services = create();

export const deviceService: DeviceService = services.device;
export const authService: AuthService = services.auth;

/** Simulator controls for the hidden debug menu; null when running on real Firebase. */
export const mockDebug: MockDebugApi | null = services.debug;

export type { AuthService, AuthUser, AuthSnapshot } from './AuthService';
export type { DeviceService, Unsubscribe } from './DeviceService';
export { AuthError } from './AuthService';
export { ServiceError, errorCode } from './DeviceService';
export type { DebugFlags, MockDebugApi } from './MockDeviceService';
export type { DebugFlag } from './mockSimulation';
