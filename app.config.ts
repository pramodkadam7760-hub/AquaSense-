// Selects the matching Firebase project and app identity (docs/FIREBASE_SETUP.md).
// Dev uses a separate Android/iOS ID so its Google OAuth signing fingerprint cannot conflict
// with Production. Production keeps the store app ID.
import { existsSync, readFileSync } from 'node:fs';

import type { ConfigContext, ExpoConfig } from 'expo/config';

const BASE_ID = 'com.quantumclk.aquasense';

/**
 * Google sign-in needs the project's "web client" ID (Firebase creates it when the Google
 * provider is enabled). It is listed in google-services.json as oauth_client type 3.
 */
function googleWebClientId(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as {
      client?: { oauth_client?: { client_id?: string; client_type?: number }[] }[];
    };
    for (const c of json.client ?? []) {
      const web = c.oauth_client?.find((o) => o.client_type === 3)?.client_id;
      if (web) return web;
    }
  } catch {
    // unreadable file: Google sign-in shows an error instead of crashing the build
  }
  return undefined;
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const production = process.env.APP_ENV === 'production';
  const dir = production ? 'firebase/prod' : 'firebase/dev';
  const appId = production ? BASE_ID : `${BASE_ID}.dev`;
  const androidFile = `./${dir}/google-services.json`;
  const iosFile = `./${dir}/GoogleService-Info.plist`;

  return {
    ...config,
    name: production ? 'AquaSense' : 'AquaSense Dev',
    scheme: production ? 'aquasense' : 'aquasense-dev',
    // Keep Dev/test OTA compatible with the installed test APK (no native changes since it was built).
    ...(production ? {} : { runtimeVersion: '85ee356e9978f927e0f7e8a98a335cee8911b512' }),
    extra: { ...config.extra, googleWebClientId: googleWebClientId(androidFile) },
    slug: config.slug ?? 'aquasense',
    ios: {
      ...config.ios,
      bundleIdentifier: appId,
      // Only set when the file is there, so mock mode / Expo Go work before Firebase is set up.
      ...(existsSync(iosFile) ? { googleServicesFile: iosFile } : {}),
    },
    android: {
      ...config.android,
      package: appId,
      ...(existsSync(androidFile) ? { googleServicesFile: androidFile } : {}),
    },
  };
};
