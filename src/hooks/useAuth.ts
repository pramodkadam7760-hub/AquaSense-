import { useSyncExternalStore } from 'react';

import { authService, type AuthSnapshot } from '@/services';

const AUTH_ACTIONS = {
  signInWithGoogle: () => authService.signInWithGoogle(),
  signInWithApple: () => authService.signInWithApple(),
  appleAvailable: () => authService.appleAvailable(),
  signInWithEmail: (e: string, p: string) => authService.signInWithEmail(e, p),
  signOut: () => authService.signOut(),
  deleteAccount: () => authService.deleteAccount(),
};

export function useAuth(): AuthSnapshot & typeof AUTH_ACTIONS {
  const snap = useSyncExternalStore(authService.subscribe, authService.getSnapshot);
  return { ...snap, ...AUTH_ACTIONS };
}
