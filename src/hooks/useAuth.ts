import { useSyncExternalStore } from 'react';

import { authService, type AuthSnapshot } from '@/services';

export function useAuth(): AuthSnapshot & {
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  appleAvailable: () => Promise<boolean>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
} {
  const snap = useSyncExternalStore(authService.subscribe, authService.getSnapshot);
  return {
    ...snap,
    signInWithGoogle: () => authService.signInWithGoogle(),
    signInWithApple: () => authService.signInWithApple(),
    appleAvailable: () => authService.appleAvailable(),
    signInWithEmail: (e, p) => authService.signInWithEmail(e, p),
    signOut: () => authService.signOut(),
    deleteAccount: () => authService.deleteAccount(),
  };
}
