// Firebase Auth (L1–L3): Google sign-in (Android + iPhone), Sign in with Apple (iPhone; App Store
// guideline 4.8), email + password for reviewers and people without Google, sign out, account
// deletion. The session is restored by Firebase on app start.
import {
  AppleAuthProvider,
  GoogleAuthProvider,
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
} from '@react-native-firebase/auth';
import { get, ref, remove, update } from '@react-native-firebase/database';
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import * as AppleAuthentication from 'expo-apple-authentication';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';

import {
  AuthError,
  type AuthErrorCode,
  type AuthService,
  type AuthSnapshot,
  type AuthUser,
} from './AuthService';
import type { Unsubscribe } from './DeviceService';
import { firebase } from './firebase';
import { useAppStore } from '@/store/appStore';
import {
  authErrorCode,
  leaveSharedUpdates,
  parseDeviceIds,
  releaseUpdates,
} from './firebaseMapping';

/** Firebase only deletes accounts signed in within the last few minutes. */
const RECENT_LOGIN_MS = 4 * 60_000;

/** From google-services.json via app.config.ts (needs the Google provider enabled in Firebase). */
const GOOGLE_WEB_CLIENT_ID = Constants.expoConfig?.extra?.googleWebClientId as string | undefined;

type FirebaseUser = Parameters<typeof deleteUser>[0];
type Credential = Parameters<typeof signInWithCredential>[1];

const toUser = (u: FirebaseUser): AuthUser => ({
  uid: u.uid,
  ...(u.displayName ? { name: u.displayName } : {}),
  ...(u.email ? { email: u.email } : {}),
});

const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;

/** Keeps our own AuthErrors, maps Firebase errors. */
const toAuthError = (e: unknown): AuthError =>
  e instanceof AuthError ? e : new AuthError(authErrorCode(codeOf(e)));

function googleErrorCode(e: unknown): AuthErrorCode {
  if (!isErrorWithCode(e)) return 'unknown';
  switch (e.code) {
    case statusCodes.SIGN_IN_CANCELLED:
    case statusCodes.IN_PROGRESS:
      return 'cancelled';
    case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
      return 'play_services';
    default:
      // e.g. DEVELOPER_ERROR (10): the app's SHA-1 is missing in Firebase (docs/FIREBASE_SETUP.md)
      if (__DEV__) console.warn('Google sign-in failed', e.code, e.message);
      if (e.code === '10') return 'google_setup';
      return 'unknown';
  }
}

export class FirebaseAuthService implements AuthService {
  private snapshot: AuthSnapshot = { ready: false, user: null };
  private listeners = new Set<() => void>();
  private googleReady = false;

  constructor() {
    onAuthStateChanged(firebase.auth, (u) => {
      this.snapshot = { ready: true, user: u ? toUser(u) : null };
      this.listeners.forEach((l) => l());
    });
  }

  getSnapshot = (): AuthSnapshot => this.snapshot;

  subscribe = (cb: () => void): Unsubscribe => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  // ---- Google -----------------------------------------------------------------

  private configureGoogle(): void {
    if (this.googleReady) return;
    if (!GOOGLE_WEB_CLIENT_ID) {
      if (__DEV__)
        console.warn(
          'Google sign-in: no web client id (enable Google in Firebase, re-download google-services.json)',
        );
      throw new AuthError('unknown');
    }
    GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
    this.googleReady = true;
  }

  /** Shows the Google account picker and returns a Firebase credential. */
  private async googleCredential(): Promise<Credential> {
    this.configureGoogle();
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const res = await GoogleSignin.signIn();
      if (!isSuccessResponse(res)) throw new AuthError('cancelled');
      const idToken = res.data.idToken;
      if (!idToken) throw new AuthError('unknown');
      return GoogleAuthProvider.credential(idToken);
    } catch (e) {
      if (e instanceof AuthError) throw e;
      throw new AuthError(googleErrorCode(e));
    }
  }

  async signInWithGoogle(): Promise<void> {
    const credential = await this.googleCredential();
    try {
      await signInWithCredential(firebase.auth, credential);
    } catch (e) {
      throw toAuthError(e);
    }
  }

  // ---- Apple (iPhone) -----------------------------------------------------------

  appleAvailable(): Promise<boolean> {
    return AppleAuthentication.isAvailableAsync().catch(() => false);
  }

  /** Apple gets a hashed one-time value; Firebase checks it against the raw one. */
  private async appleCredential(): Promise<Credential> {
    const rawNonce = Crypto.randomUUID();
    const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
    try {
      const apple = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: hashed,
      });
      if (!apple.identityToken) throw new AuthError('unknown');
      return AppleAuthProvider.credential(apple.identityToken, rawNonce);
    } catch (e) {
      if (e instanceof AuthError) throw e;
      throw new AuthError(codeOf(e) === 'ERR_REQUEST_CANCELED' ? 'cancelled' : 'unknown');
    }
  }

  async signInWithApple(): Promise<void> {
    const credential = await this.appleCredential();
    try {
      await signInWithCredential(firebase.auth, credential);
    } catch (e) {
      throw toAuthError(e);
    }
  }

  // ---- email -----------------------------------------------------------------------

  async signInWithEmail(email: string, password: string): Promise<void> {
    try {
      await signInWithEmailAndPassword(firebase.auth, email.trim(), password);
    } catch (e) {
      throw toAuthError(e);
    }
  }

  async signOut(): Promise<void> {
    // Remove this phone's push token before clearing Firebase auth so RTDB rules allow the delete.
    const { unregisterPushNotifications } = await import('./pushNotifications');
    await unregisterPushNotifications().catch(() => undefined);
    // Also forget the Google account, so the picker shows again next time.
    try {
      this.configureGoogle();
      await GoogleSignin.signOut().catch(() => null);
    } catch {
      // ignore if Google sign-in isn't configured in this build
    }
    await signOut(firebase.auth);
    useAppStore.getState().resetAccountState();
  }

  /**
   * Google / Apple users confirm with their account, then the user's data and the account are
   * removed. Email users must have signed in a few minutes ago (otherwise `reauth_required`).
   * The user's tanks are freed first so they can be claimed again (rules-based claim, spec 12).
   */
  async deleteAccount(): Promise<void> {
    const user = firebase.auth.currentUser;
    if (!user) return;
    const providers = user.providerData.map((p) => p.providerId);
    if (providers.includes('google.com')) {
      const credential = await this.googleCredential();
      await reauthenticateWithCredential(user, credential).catch((e: unknown) => {
        throw toAuthError(e);
      });
    } else if (providers.includes('apple.com')) {
      const credential = await this.appleCredential();
      await reauthenticateWithCredential(user, credential).catch((e: unknown) => {
        throw toAuthError(e);
      });
    } else {
      // Check first, so we never remove the data and then fail to delete the account.
      const lastSignIn = Date.parse(user.metadata.lastSignInTime ?? '');
      if (!Number.isFinite(lastSignIn) || Date.now() - lastSignIn > RECENT_LOGIN_MS) {
        throw new AuthError('reauth_required');
      }
    }
    try {
      const ids = parseDeviceIds((await get(ref(firebase.db, `users/${user.uid}/devices`))).val());
      if (ids.length > 0) {
        const updates: Record<string, unknown> = {};
        for (const id of ids) {
          try {
            const ownerUid = (await get(ref(firebase.db, `devices/${id}/info/ownerUid`))).val();
            if (ownerUid === user.uid) {
              const membersVal = (await get(ref(firebase.db, `devices/${id}/members`))).val();
              const memberUids =
                membersVal && typeof membersVal === 'object' ? Object.keys(membersVal as object) : [];
              Object.assign(updates, releaseUpdates(user.uid, id, memberUids));
            } else {
              Object.assign(updates, leaveSharedUpdates(user.uid, id));
            }
          } catch {
            // Stale, retired, or unowned device entry: skip so users/${uid} cleanup still succeeds.
          }
        }
        if (Object.keys(updates).length > 0) await update(ref(firebase.db), updates);
      }
      await remove(ref(firebase.db, `users/${user.uid}`));
      await deleteUser(user);
    } catch (e) {
      throw toAuthError(e);
    }
    if (this.googleReady) await GoogleSignin.revokeAccess().catch(() => null);
  }
}
