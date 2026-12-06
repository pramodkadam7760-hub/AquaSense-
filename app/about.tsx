// About — spec 7.6 T7. Long-press the version to open the hidden simulator debug menu (section 13).
import Constants from 'expo-constants';
import { router } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { Logo, Wordmark } from '@/components/Logo';
import { Row } from '@/components/ui';
import { useCommand } from '@/hooks/useCommand';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useFirmwareRelease } from '@/hooks/useFirmwareRelease';
import { PRIVACY_POLICY_URL, SUPPORT_PHONE } from '@/lib/appInfo';
import { formatDateTimeIst } from '@/lib/time';
import { updateAvailable } from '@/lib/version';
import { USE_MOCK } from '@/services';
import { showToast } from '@/store/toastStore';
import { useTheme } from '@/theme';

export default function AboutScreen() {
  const { t, i18n } = useTranslation();
  const { colors, typography } = useTheme();
  const { deviceId, info, role } = useSelectedDevice();
  const version = Constants.expoConfig?.version ?? '0.0.0';
  // Over-the-air updates keep the version number; this shows which update is running.
  const update =
    Updates.isEmbeddedLaunch || !Updates.createdAt || !Updates.updateId
      ? t('about.updateBuiltIn')
      : `${formatDateTimeIst(Updates.createdAt.getTime(), i18n.language)} · ${Updates.updateId.slice(0, 8)}`;

  // "Check for updates": download the newest over-the-air update and restart into it.
  type UpdateStatus = 'idle' | 'checking' | 'downloading' | 'latest' | 'failed' | 'unavailable';
  const [status, setStatus] = useState<UpdateStatus>('idle');
  const busy = status === 'checking' || status === 'downloading';
  const checkForUpdate = async () => {
    if (busy) return;
    if (!Updates.isEnabled || __DEV__) {
      setStatus('unavailable'); // Expo Go and development builds load code from the computer
      return;
    }
    setStatus('checking');
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        setStatus('latest');
        return;
      }
      setStatus('downloading');
      const fetched = await Updates.fetchUpdateAsync();
      if (fetched.isNew || fetched.isRollBackToEmbedded) await Updates.reloadAsync();
      else setStatus('latest');
    } catch {
      setStatus('failed');
    }
  };
  // Controller firmware over the air (firmware/controller/ota_update.h): only the tank's owner sees
  // this tank, and the controller installs only the published file, only with the pump off.
  const { state } = useDeviceState(deviceId);
  const release = useFirmwareRelease();
  const { send, pending } = useCommand(deviceId);
  const [confirmFw, setConfirmFw] = useState(false);
  const fw = state?.fw || info?.fw || null;
  const ota = state?.ota;
  const otaBusy =
    ota?.status === 'downloading' || ota?.status === 'installing' || ota?.status === 'restarting';
  // Older firmware (pre-1.8.5) can start downloading or rebooting before answering `/commands`:
  // treat any live OTA state transition during the command wait as confirmation instead of offline.
  const otaSeenActiveRef = useRef(false);
  const otaLatestRef = useRef(ota);
  const fwAtSendRef = useRef<string | null>(null);
  useEffect(() => {
    otaLatestRef.current = ota;
    if (otaBusy || ota?.status === 'up_to_date' || (fwAtSendRef.current && fw !== fwAtSendRef.current)) {
      otaSeenActiveRef.current = true;
    }
  }, [otaBusy, ota, fw]);

  const canUpdate =
    !USE_MOCK && role === 'owner' && !!deviceId && !!release && updateAvailable(fw, release.version);
  const otaText = !ota
    ? undefined
    : ota.status === 'failed'
      ? t('about.ota.failed', { reason: t(`about.otaErr.${ota.error ?? 'install'}`) })
      : t(`about.ota.${ota.status}`, { progress: ota.progress ?? 0, version: ota.target ?? '' });
  const updateController = async () => {
    setConfirmFw(false);
    otaSeenActiveRef.current = false;
    fwAtSendRef.current = fw;
    const r = await send('update_firmware');
    fwAtSendRef.current = null;
    if (r.status === 'done') showToast(t('about.updateStarted'), 'info');
    else if (r.status === 'timeout') {
      if (otaSeenActiveRef.current || otaLatestRef.current?.status === 'restarting') {
        if (otaLatestRef.current?.status !== 'failed') showToast(t('about.updateStarted'), 'info');
      } else {
        showToast(t('about.updateTimeout'), 'error');
      }
    } else {
      showToast(t('home.toastRejected', { reason: t(`reason.${r.reason ?? 'unknown'}`) }), 'error');
    }
  };

  const statusText: Record<UpdateStatus, string | undefined> = {
    idle: undefined,
    checking: t('about.updChecking'),
    downloading: t('about.updDownloading'),
    latest: t('about.updLatest'),
    failed: t('about.updFailed'),
    unavailable: t('about.updUnavailable'),
  };

  return (
    <Screen blueTop={250} header={<SubHeader title={t('about.title')} light />}>
      <View style={styles.hero}>
        <Logo size={84} style={styles.logo} />
        <Wordmark size={34} onBlue />
      </View>

      <View style={styles.gap} />

      <GlassCard style={styles.list}>
        <Row
          icon="information-outline"
          label={t('about.appVersion')}
          value={version}
          onLongPress={() => USE_MOCK && router.push('/debug')}
        />
        <Row icon="update" label={t('about.appUpdate')} value={update} />
        <Row
          icon="cloud-download-outline"
          label={t('about.checkUpdates')}
          value={statusText[status]}
          right={busy ? <ActivityIndicator color={colors.primary} /> : undefined}
          onPress={() => void checkForUpdate()}
          a11yLabel={t('about.checkUpdates')}
        />
        <Row icon="chip" label={t('about.controllerFw')} value={fw ?? t('common.dash')} />
        {otaBusy ? (
          <Row
            icon="progress-download"
            label={otaText ?? ''}
            right={<ActivityIndicator color={colors.primary} />}
          />
        ) : canUpdate && release ? (
          <Row
            icon="arrow-up-circle-outline"
            label={t('about.updateController', { version: release.version })}
            value={ota?.status === 'failed' ? otaText : undefined}
            right={
              pending === 'update_firmware' ? (
                <ActivityIndicator color={colors.primary} />
              ) : undefined
            }
            onPress={() => pending == null && setConfirmFw(true)}
          />
        ) : ota?.status === 'failed' && ota.error === 'rolled_back' ? (
          <Row icon="alert-circle-outline" label={otaText ?? ''} />
        ) : null}
        <Row
          icon="phone-outline"
          label={t('about.support')}
          onPress={() =>
            void Linking.openURL(`tel:${SUPPORT_PHONE.replace(/\s/g, '')}`).catch(() => undefined)
          }
        />
        <Row
          icon="shield-lock-outline"
          label={t('about.privacy')}
          onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => undefined)}
          divider={false}
        />
      </GlassCard>
      <Text style={[typography.caption, styles.footer, { color: colors.textMuted }]}>
        {t('about.madeBy')}
      </Text>

      <ConfirmSheet
        visible={confirmFw}
        title={t('about.updateTitle')}
        message={t('about.updateBody', { version: release?.version ?? '' })}
        confirmLabel={t('about.updateConfirm')}
        onCancel={() => setConfirmFw(false)}
        onConfirm={() => void updateController()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 12, marginTop: 16 },
  logo: { borderRadius: 24, boxShadow: '0px 12px 28px rgba(0, 90, 160, 0.30)' },
  list: { paddingVertical: 0 },
  gap: { height: 40 },
  footer: { textAlign: 'center' },
});
