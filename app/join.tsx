// Deep-link / QR join target (`/join?id=AQS-XXXXXX&code=XXXXXXXX`).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { AppButton, Muted } from '@/components/ui';
import { useDeviceActions } from '@/hooks/useDevices';
import i18n from '@/i18n';
import { CLAIM_CODE_RE, DEVICE_ID_RE, normalizeClaimCode } from '@/lib/validation';
import { errorCode } from '@/services';
import { useAppStore } from '@/store/appStore';
import { showToast } from '@/store/toastStore';
import { useTheme } from '@/theme';

export default function JoinSharedTankScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const params = useLocalSearchParams<{ id?: string; code?: string }>();
  const { joinSharedDevice } = useDeviceActions();
  const selectDevice = useAppStore((s) => s.setSelectedDevice);
  const setPendingJoin = useAppStore((s) => s.setPendingJoin);

  const parsed = useMemo(() => {
    const deviceId = typeof params.id === 'string' ? params.id.trim().toUpperCase() : '';
    const code = typeof params.code === 'string' ? normalizeClaimCode(params.code) : '';
    if (!DEVICE_ID_RE.test(deviceId) || !CLAIM_CODE_RE.test(code)) return null;
    return { deviceId, code };
  }, [params.id, params.code]);

  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setPendingJoin(null);
  }, [setPendingJoin]);

  const deviceId = parsed?.deviceId ?? null;
  const inviteCode = parsed?.code ?? null;

  useEffect(() => {
    if (!deviceId || !inviteCode) return;

    let cancelled = false;
    void (async () => {
      try {
        await joinSharedDevice(deviceId, inviteCode);
        if (cancelled) return;
        selectDevice(deviceId);
        showToast(i18n.t('share.joined', { id: deviceId }), 'success');
        router.replace('/');
      } catch (e) {
        if (cancelled) return;
        const code = errorCode(e);
        if (code === 'already_owned') {
          selectDevice(deviceId);
          router.replace('/');
          return;
        }
        setError(i18n.t(code === 'invalid_code' ? 'share.invalidShareCode' : `errors.${code}`));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [attempt, deviceId, inviteCode, joinSharedDevice, selectDevice]);

  return (
    <Screen header={<SubHeader title={t('share.joinTitle')} />} offlineBanner={false}>
      <GlassCard style={styles.card}>
        {!parsed ? (
          <>
            <View style={[styles.iconWrap, { backgroundColor: colors.dangerSoft }]}>
              <MaterialCommunityIcons name="link-off" size={32} color={colors.danger} />
            </View>
            <Text style={[typography.heading, { color: colors.text, textAlign: 'center' }]}>
              {t('share.joinFailed')}
            </Text>
            <AppButton
              label={t('share.backHome')}
              onPress={() => router.replace('/')}
              style={styles.stretch}
            />
          </>
        ) : error ? (
          <>
            <View style={[styles.iconWrap, { backgroundColor: colors.dangerSoft }]}>
              <MaterialCommunityIcons name="alert-circle-outline" size={32} color={colors.danger} />
            </View>
            <Text style={[typography.heading, { color: colors.text, textAlign: 'center' }]}>
              {error}
            </Text>
            <Muted style={{ textAlign: 'center' }}>{t('share.joinFailed')}</Muted>
            <View style={styles.btns}>
              <AppButton
                label={t('share.retryJoin')}
                onPress={() => {
                  setError(null);
                  setAttempt((a) => a + 1);
                }}
              />
              <AppButton
                variant="outline"
                label={t('share.backHome')}
                onPress={() => router.replace('/')}
              />
            </View>
          </>
        ) : (
          <>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[typography.heading, { color: colors.text, textAlign: 'center' }]}>
              {t('share.joiningTank', { id: parsed.deviceId })}
            </Text>
          </>
        )}
      </GlassCard>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { alignItems: 'center', gap: 14, paddingVertical: 28 },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btns: { width: '100%', gap: 8, marginTop: 4 },
  stretch: { alignSelf: 'stretch' },
});
