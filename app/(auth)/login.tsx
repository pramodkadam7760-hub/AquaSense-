// L1 login: "Continue with Google" (main), "Continue with Apple" on iPhone (App Store guideline
// 4.8), and email + password behind a link (reviewers' demo account, people without Google).
// L3: the session is kept by the auth service.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Redirect } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Screen } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { Logo, Wordmark } from '@/components/Logo';
import { AppButton, FieldMessage, LinkButton, TextField } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { PRIVACY_POLICY_URL } from '@/lib/appInfo';
import { AuthError, USE_MOCK } from '@/services';
import { useAppStore } from '@/store/appStore';
import { BUTTON_HEIGHT, useTheme } from '@/theme';

type Busy = 'google' | 'apple' | 'email' | null;

/** Google's four-colour "G" (brand guidelines: keep its colours on a white button). */
function GoogleG({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}

/** Full-width provider button: white with a border (Google) or black (Apple). */
function ProviderButton({
  label,
  icon,
  dark,
  loading,
  disabled,
  onPress,
}: {
  label: string;
  icon: ReactNode;
  dark?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors, typography, radius } = useTheme();
  const bg = dark ? '#000000' : '#FFFFFF';
  const fg = dark ? '#FFFFFF' : '#1F1F1F';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!loading, disabled: !!disabled }}
      style={({ pressed }) => [
        styles.provider,
        {
          backgroundColor: bg,
          borderColor: dark ? bg : colors.border,
          borderRadius: radius.lg,
          opacity: pressed ? 0.75 : disabled ? 0.6 : 1,
        },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon}
      <Text style={[typography.button, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export default function LoginScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const { signInWithGoogle, signInWithApple, appleAvailable, signInWithEmail } = useAuth();
  const onboardingSeen = useAppStore((s) => s.onboardingSeen);
  const [showEmail, setShowEmail] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [apple, setApple] = useState(false);

  useEffect(() => {
    let alive = true;
    void appleAvailable().then((ok) => {
      if (alive) setApple(ok);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- check once
  }, []);

  if (!onboardingSeen) return <Redirect href="/onboarding" />;

  const run = async (which: Exclude<Busy, null>, fn: () => Promise<void>) => {
    setBusy(which);
    setError(null);
    try {
      await fn(); // on success the auth state changes and the app opens Home
    } catch (e) {
      const code = e instanceof AuthError ? e.code : 'unknown';
      if (code !== 'cancelled') setError(t(`auth.errors.${code}`));
    } finally {
      setBusy(null);
    }
  };

  const toggleEmail = (on: boolean) => {
    setShowEmail(on);
    setError(null);
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen blueTop={250} contentStyle={styles.content}>
        <View style={styles.hero}>
          <Logo size={76} style={styles.logo} />
          <Wordmark size={34} onBlue />
          <View style={styles.subtitle}>
            <Text style={[typography.body, { color: colors.textOnBlue }]}>
              {t('auth.subtitle')}
            </Text>
          </View>
        </View>

        <GlassCard style={styles.form} radius={26}>
          {showEmail ? (
            <>
              <TextField
                label={t('auth.emailLabel')}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />
              <TextField
                label={t('auth.passwordLabel')}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete="password"
                error={error}
              />
              <AppButton
                label={t('auth.signIn')}
                onPress={() => void run('email', () => signInWithEmail(email.trim(), password))}
                loading={busy === 'email'}
              />
              <LinkButton
                label={t('auth.backToGoogle')}
                onPress={() => toggleEmail(false)}
                style={styles.center}
              />
            </>
          ) : (
            <>
              <ProviderButton
                label={t('auth.google')}
                icon={<GoogleG />}
                loading={busy === 'google'}
                disabled={busy != null}
                onPress={() => void run('google', signInWithGoogle)}
              />
              {apple && (
                <ProviderButton
                  dark
                  label={t('auth.apple')}
                  icon={<MaterialCommunityIcons name="apple" size={22} color="#FFFFFF" />}
                  loading={busy === 'apple'}
                  disabled={busy != null}
                  onPress={() => void run('apple', signInWithApple)}
                />
              )}
              <FieldMessage text={error} />
              <LinkButton
                label={t('auth.useEmail')}
                onPress={() => toggleEmail(true)}
                style={styles.center}
              />
            </>
          )}
        </GlassCard>

        <View style={styles.flex} />
        <View style={styles.footer}>
          {USE_MOCK && (
            <Text style={[typography.caption, styles.centerText, { color: colors.textMuted }]}>
              {showEmail ? t('auth.mockEmailHint') : t('auth.mockHint')}
            </Text>
          )}
          <Text style={[typography.caption, styles.centerText, { color: colors.textMuted }]}>
            {t('auth.agree')}
          </Text>
          <LinkButton
            label={t('auth.privacy')}
            onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => undefined)}
          />
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingTop: 40, gap: 20 },
  hero: { gap: 12, paddingHorizontal: 8 },
  subtitle: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(20, 33, 61, 0.76)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  logo: { borderRadius: 22, boxShadow: '0px 12px 28px rgba(0, 90, 160, 0.30)' },
  form: { gap: 14 },
  provider: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    minHeight: BUTTON_HEIGHT,
    borderWidth: 1.5,
    paddingHorizontal: 16,
  },
  center: { alignSelf: 'center' },
  centerText: { textAlign: 'center' },
  footer: { alignItems: 'center', gap: 4, paddingHorizontal: 16 },
});
