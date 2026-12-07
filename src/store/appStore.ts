// App-wide UI state (Zustand). Persisted: last-used device (L4), theme and language (T6),
// and notification prefs (T5 — stored locally until phase 6 moves them to /users/{uid}).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { JoinInvitePayload } from '@/lib/joinLink';
import type { NotificationPrefs } from '@/types/aquasense';

export type ThemePref = 'system' | 'light' | 'dark';
export type LanguagePref = 'system' | 'en' | 'kn' | 'hi';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  tankFull: true,
  motorStarted: true,
  faults: true,
  batteryLow: true,
  deviceOffline: true,
  leak: true,
  pumpHealth: true,
};

interface AppState {
  selectedDeviceId: string | null;
  themePref: ThemePref;
  language: LanguagePref;
  notificationPrefs: NotificationPrefs;
  hydrated: boolean;
  /** first-launch intro carousel has been shown */
  onboardingSeen: boolean;
  /** invite link opened while signed out (consumed automatically after login) */
  pendingJoin: JoinInvitePayload | null;
  setPendingJoin: (p: JoinInvitePayload | null) => void;
  setOnboardingSeen: () => void;
  setSelectedDevice: (id: string | null) => void;
  setThemePref: (p: ThemePref) => void;
  setLanguage: (l: LanguagePref) => void;
  setNotificationPref: (k: keyof NotificationPrefs, v: boolean) => void;
  resetAccountState: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      selectedDeviceId: null,
      themePref: 'light',
      language: 'system',
      notificationPrefs: DEFAULT_NOTIFICATION_PREFS,
      hydrated: false,
      onboardingSeen: false,
      pendingJoin: null,
      setPendingJoin: (pendingJoin) => set({ pendingJoin }),
      setOnboardingSeen: () => set({ onboardingSeen: true }),
      setSelectedDevice: (id) => set({ selectedDeviceId: id }),
      setThemePref: (themePref) => set({ themePref }),
      setLanguage: (language) => set({ language }),
      setNotificationPref: (k, v) =>
        set((s) => ({ notificationPrefs: { ...s.notificationPrefs, [k]: v } })),
      resetAccountState: () =>
        set({
          selectedDeviceId: null,
          notificationPrefs: DEFAULT_NOTIFICATION_PREFS,
          pendingJoin: null,
        }),
    }),
    {
      name: 'aquasense.app',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      migrate: (persistedState, version) => {
        const state = persistedState as AppState;
        // Older installs defaulted to the phone's system theme, which could start AquaSense dark.
        if (version === 0 && state.themePref === 'system') {
          return { ...state, themePref: 'light' };
        }
        return state;
      },
      partialize: (s) => ({
        selectedDeviceId: s.selectedDeviceId,
        themePref: s.themePref,
        language: s.language,
        notificationPrefs: s.notificationPrefs,
        onboardingSeen: s.onboardingSeen,
      }),
      // Alerts added in later versions start switched on for existing installs too
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>;
        return {
          ...current,
          ...p,
          notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS, ...p.notificationPrefs },
        };
      },
      onRehydrateStorage: () => () => {
        useAppStore.setState({ hydrated: true });
      },
    },
  ),
);
