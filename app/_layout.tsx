import {
  Outfit_300Light,
  Outfit_400Regular,
  Outfit_500Medium,
  Outfit_600SemiBold,
  Outfit_700Bold,
} from '@expo-google-fonts/outfit';
import { useFonts } from 'expo-font';
import * as Linking from 'expo-linking';
import {
  DarkTheme,
  DefaultTheme,
  SplashScreen,
  Stack,
  ThemeProvider,
  router,
  usePathname,
} from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { AnimatedSplash } from '@/components/AnimatedSplash';
import { ToastHost } from '@/components/Toast';
import { useAuth } from '@/hooks/useAuth';
import { useNotificationLifecycle } from '@/hooks/useNotificationLifecycle';
import i18n, { deviceLanguage } from '@/i18n';
import { parseJoinInviteInput } from '@/lib/joinLink';
import {
  checkAndApplyAppUpdate,
  subscribeAppReleaseSignals,
  syncAppVersion,
} from '@/services/appUpdates';
import { saveNotificationLocale } from '@/services/pushNotifications';
import { useAppStore } from '@/store/appStore';
import { useTheme } from '@/theme';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const { ready, user } = useAuth();
  const hydrated = useAppStore((s) => s.hydrated);
  const language = useAppStore((s) => s.language);
  const pendingJoin = useAppStore((s) => s.pendingJoin);
  const setPendingJoin = useAppStore((s) => s.setPendingJoin);
  const pathname = usePathname();
  const uid = user?.uid;
  const authStatusRef = useRef({ ready: false, signedIn: false });
  const pushedJoinRef = useRef<string | null>(null);
  const theme = useTheme();
  // Outfit is loaded at runtime so it also works in Expo Go and on web. If loading fails we
  // carry on with the system font rather than blocking the app.
  const [fontsLoaded, fontError] = useFonts({
    Outfit_300Light,
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_600SemiBold,
    Outfit_700Bold,
  });
  const fontsReady = fontsLoaded || fontError != null;
  useNotificationLifecycle(ready && hydrated && fontsReady, user);

  useEffect(() => {
    authStatusRef.current = { ready: ready && hydrated && fontsReady, signedIn: user != null };
  }, [ready, hydrated, fontsReady, user]);

  useEffect(() => {
    void i18n.changeLanguage(language === 'system' ? deviceLanguage() : language);
  }, [language]);

  useEffect(() => {
    if (ready && hydrated && uid) {
      void saveNotificationLocale(uid, language).catch(() => undefined);
    }
  }, [ready, hydrated, uid, language]);

  useEffect(() => {
    if (ready && hydrated && fontsReady) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready, hydrated, fontsReady]);

  useEffect(() => {
    const handleUrl = (url: string | null, isInitial: boolean) => {
      if (!url) return;
      const parsed = parseJoinInviteInput(url);
      if (!parsed) return;
      // When already signed in at cold launch, Expo Router opens /join directly; don't push twice.
      if (isInitial && authStatusRef.current.ready && authStatusRef.current.signedIn) return;
      setPendingJoin(parsed);
    };
    void Linking.getInitialURL()
      .then((url) => handleUrl(url, true))
      .catch(() => undefined);
    const sub = Linking.addEventListener('url', (ev) => handleUrl(ev.url, false));
    return () => sub.remove();
  }, [setPendingJoin]);

  useEffect(() => {
    if (!ready || !hydrated || !uid) return;
    void syncAppVersion(uid).catch(() => undefined);
    void checkAndApplyAppUpdate(false).catch(() => undefined);
    const stopReleaseWatch = subscribeAppReleaseSignals();
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void checkAndApplyAppUpdate(false).catch(() => undefined);
    });
    return () => {
      stopReleaseWatch();
      appStateSub.remove();
    };
  }, [ready, hydrated, uid]);

  useEffect(() => {
    if (!ready || !hydrated || !fontsReady || !user || !pendingJoin) {
      if (!pendingJoin) pushedJoinRef.current = null;
      return;
    }
    if (pathname === '/join') {
      setPendingJoin(null);
      return;
    }
    const key = `${pendingJoin.deviceId}:${pendingJoin.code}`;
    if (pushedJoinRef.current === key) return;
    pushedJoinRef.current = key;
    router.replace({ pathname: '/join', params: { id: pendingJoin.deviceId, code: pendingJoin.code } });
  }, [ready, hydrated, fontsReady, user, pendingJoin, setPendingJoin, pathname]);

  if (!ready || !hydrated || !fontsReady) return null;

  const base = theme.dark ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...base,
    colors: {
      ...base.colors,
      primary: theme.colors.primary,
      background: theme.colors.background,
      card: theme.colors.surface,
      text: theme.colors.text,
      border: theme.colors.border,
    },
  };
  const signedIn = user != null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={navTheme}>
        <StatusBar style={theme.dark ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.colors.background },
          }}
        >
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="(auth)" />
          </Stack.Protected>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="tank" />
            <Stack.Screen name="add-device" />
            <Stack.Screen name="tank-setup" />
            <Stack.Screen name="controller-wifi" />
            <Stack.Screen name="schedule-edit" />
            <Stack.Screen name="settings-advanced" />
            <Stack.Screen name="share-device" />
            <Stack.Screen name="join" />
            <Stack.Screen name="notifications-settings" />
            <Stack.Screen name="usage" />
            <Stack.Screen name="about" />
            <Stack.Screen name="how-it-works" />
            <Stack.Screen name="debug" />
          </Stack.Protected>
        </Stack>
        <ToastHost />
        <AnimatedSplash />
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
