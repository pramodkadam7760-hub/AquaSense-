// Auth interface: MockAuthService (simulator) or FirebaseAuthService (Google, Apple on iPhone,
// email + password). Phone OTP was dropped on 2026-11-30: no SMS cost and one-tap sign-in.
import type { Unsubscribe } from './DeviceService';

export interface AuthUser {
  uid: string;
  name?: string;
  email?: string;
}

export interface AuthSnapshot {
  /** false until the persisted session has been restored (L3). */
  ready: boolean;
  user: AuthUser | null;
}

export type AuthErrorCode =
  /** The user closed the Google / Apple sheet: not an error, show nothing. */
  | 'cancelled'
  /** Android phone without (up-to-date) Google Play services. */
  | 'play_services'
  /** This email already signs in with another method (e.g. email + password). */
  | 'account_exists'
  | 'invalid_email'
  | 'wrong_password'
  | 'too_many_requests'
  | 'network'
  /** Android Google OAuth app configuration (for example, a missing or conflicting SHA). */
  | 'google_setup'
  /** Deleting the account needs a fresh sign-in first. */
  | 'reauth_required'
  | 'unknown';

export class AuthError extends Error {
  constructor(public readonly code: AuthErrorCode) {
    super(code);
    this.name = 'AuthError';
  }
}

export interface AuthService {
  getSnapshot(): AuthSnapshot;
  subscribe(cb: () => void): Unsubscribe;
  /** Opens the Google account picker and signs in. */
  signInWithGoogle(): Promise<void>;
  /** Sign in with Apple: only offered where `appleAvailable()` is true (iPhone). */
  signInWithApple(): Promise<void>;
  appleAvailable(): Promise<boolean>;
  signInWithEmail(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /**
   * Deletes the account and the user's data (app-store requirement). Google / Apple users
   * confirm with their account again; email users get `reauth_required` and log in again.
   */
  deleteAccount(): Promise<void>;
}
