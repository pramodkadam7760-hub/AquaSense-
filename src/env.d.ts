/// <reference types="expo/types" />

// Public env vars inlined by Expo at build time.
declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_USE_MOCK?: string;
  }
}
