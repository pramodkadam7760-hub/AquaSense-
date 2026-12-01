// Firebase start-up (React Native Firebase, modular API). Imported only when
// EXPO_PUBLIC_USE_MOCK=false, so the simulator keeps working in Expo Go.
// Which Firebase project is used comes from the native config files picked in app.config.ts.
import { getAuth } from '@react-native-firebase/auth';
import { getDatabase, setPersistenceEnabled } from '@react-native-firebase/database';

const db = getDatabase();
// Keep the last data on the phone so the app opens offline (spec 15). Must run before any ref().
// Typed as a Promise, but the Android native call returns nothing (and it may throw if the
// database was already used), so handle every case.
try {
  void Promise.resolve(setPersistenceEnabled(db, true)).catch(() => undefined);
} catch {
  // persistence is a nice-to-have; the app works without it
}

export const firebase = {
  auth: getAuth(),
  db,
};
