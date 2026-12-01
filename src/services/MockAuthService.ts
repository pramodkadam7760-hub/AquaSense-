// Mock auth for the simulator (Expo Go, web). "Continue with Google" signs in a demo user
// straight away; email login accepts any address with a password of 6+ characters.
// The session is persisted so it survives app restarts (L3).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { AuthError, type AuthService, type AuthSnapshot, type AuthUser } from './AuthService';

const KEY = 'aquasense.mockAuth.user';
export const MOCK_UID = 'mock-user-1';
const DEMO_USER: AuthUser = { uid: MOCK_UID, name: 'Demo user', email: 'demo@aquasense.app' };

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class MockAuthService implements AuthService {
  private snapshot: AuthSnapshot = { ready: false, user: null };
  private listeners = new Set<() => void>();

  constructor() {
    void this.restore();
  }

  private async restore(): Promise<void> {
    let user: AuthUser | null = null;
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && 'uid' in parsed) {
          const p = parsed as Record<string, unknown>;
          if (typeof p.uid === 'string') {
            user = {
              uid: p.uid,
              ...(typeof p.name === 'string' ? { name: p.name } : {}),
              ...(typeof p.email === 'string' ? { email: p.email } : {}),
            };
          }
        }
      }
    } catch {
      user = null;
    }
    this.set({ ready: true, user });
  }

  private set(s: AuthSnapshot): void {
    this.snapshot = s;
    this.listeners.forEach((l) => l());
  }

  private async setUser(user: AuthUser | null): Promise<void> {
    try {
      if (user) await AsyncStorage.setItem(KEY, JSON.stringify(user));
      else await AsyncStorage.removeItem(KEY);
    } catch {
      // storage unavailable: keep the in-memory session
    }
    this.set({ ready: true, user });
  }

  getSnapshot = (): AuthSnapshot => this.snapshot;

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  async signInWithGoogle(): Promise<void> {
    await delay(600);
    await this.setUser(DEMO_USER);
  }

  async signInWithApple(): Promise<void> {
    await delay(600);
    await this.setUser(DEMO_USER);
  }

  /** Shows the Apple button in the simulator on iOS, like the real app. */
  async appleAvailable(): Promise<boolean> {
    return Platform.OS === 'ios';
  }

  async signInWithEmail(email: string, password: string): Promise<void> {
    await delay(600);
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new AuthError('invalid_email');
    if (password.length < 6) throw new AuthError('wrong_password');
    await this.setUser({ uid: MOCK_UID, email });
  }

  async signOut(): Promise<void> {
    await this.setUser(null);
  }

  /** Simulator: there is no server account, so this just ends the session. */
  async deleteAccount(): Promise<void> {
    await delay(600);
    await this.setUser(null);
  }
}
