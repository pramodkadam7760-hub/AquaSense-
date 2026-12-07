// Add device — spec 7.2 (A1 scan/manual, A2 details, A3 claim, A4 Wi-Fi guide + wait).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { useLoop } from '@/hooks/useLoop';
import { AppButton, FieldMessage, IconTile, Muted, Segmented, TextField } from '@/components/ui';
import { useDeviceConfig } from '@/hooks/useDeviceConfig';
import { useDeviceActions } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import {
  CLAIM_CODE_RE,
  DEVICE_ID_RE,
  claimQrSchema,
  normalizeClaimCode,
  validateTankLitres,
} from '@/lib/validation';
import { parseJoinInviteInput } from '@/lib/joinLink';
import { USE_MOCK, errorCode } from '@/services';
import { enterSetupFlow, leaveSetupFlow } from '@/services/appUpdates';
import { rememberHotspotKey } from '@/services/controllerWifi';
import { useAppStore } from '@/store/appStore';
import { showToast } from '@/store/toastStore';
import { font, useTheme } from '@/theme';

type Step = 'scan' | 'manual' | 'join' | 'details' | 'wifi';
const PRESETS = ['500', '1000', '1500', '2000'] as const;
const WAIT_TIMEOUT_MS = 5 * 60 * 1000;
const FRAME = 230;

function Steps({ active }: { active: 0 | 1 | 2 }) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const labels = [t('addDevice.stepScan'), t('addDevice.stepName'), t('addDevice.stepWifi')];
  return (
    <GlassCard style={styles.steps}>
      {labels.map((l, i) => {
        const on = i <= active;
        return (
          <View key={l} style={styles.stepWrap}>
            {i > 0 && (
              <View
                style={[styles.stepLine, { backgroundColor: on ? colors.primary : colors.border }]}
              />
            )}
            <View
              style={[styles.stepNum, { backgroundColor: on ? colors.primary : colors.surfaceAlt }]}
            >
              {i < active ? (
                <MaterialCommunityIcons name="check" size={14} color="#FFFFFF" />
              ) : (
                <Text style={[styles.stepNumText, { color: on ? '#FFFFFF' : colors.textMuted }]}>
                  {i + 1}
                </Text>
              )}
            </View>
            <Text
              style={[
                typography.caption,
                styles.bold,
                { color: on ? colors.primary : colors.textMuted },
              ]}
            >
              {l}
            </Text>
          </View>
        );
      })}
    </GlassCard>
  );
}

function ScanLine() {
  const p = useLoop(1300, { reverse: true });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: (FRAME - 4) * p.value }] }));
  return <Animated.View style={[styles.scanLine, style]} />;
}

export default function AddDeviceScreen() {
  const { t } = useTranslation();
  const { colors, typography, radius } = useTheme();
  const { setupDeviceId } = useLocalSearchParams<{ setupDeviceId?: string }>();
  const existingId =
    typeof setupDeviceId === 'string' && DEVICE_ID_RE.test(setupDeviceId) ? setupDeviceId : '';
  const { claimDevice, joinSharedDevice } = useDeviceActions();
  const selectDevice = useAppStore((s) => s.setSelectedDevice);
  const [permission, requestPermission] = useCameraPermissions();

  const [step, setStep] = useState<Step>(existingId ? 'wifi' : 'scan');
  const [deviceId, setDeviceId] = useState(existingId);
  const [claim, setClaim] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const scanLock = useRef(false);

  const [name, setName] = useState(t('addDevice.tankNameDefault'));
  const [preset, setPreset] = useState<(typeof PRESETS)[number] | 'custom'>('1000');
  const [custom, setCustom] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [waitStart, setWaitStart] = useState(() => Date.now());
  const [baselineUpdatedAt, setBaselineUpdatedAt] = useState<number | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    deviceId?: string;
    claim?: string;
    litres?: string;
  }>({});

  // ---- A1 scan
  const onScan = ({ data }: BarcodeScanningResult) => {
    if (scanLock.current) return;
    scanLock.current = true;
    const shareQr = parseJoinInviteInput(data);
    if (shareQr) {
      setScanError(null);
      router.replace({
        pathname: '/join',
        params: { id: shareQr.deviceId, code: shareQr.code },
      });
      return;
    }
    try {
      const parsed = claimQrSchema.safeParse(JSON.parse(data));
      if (!parsed.success) throw new Error('bad');
      setDeviceId(parsed.data.deviceId);
      setClaim(normalizeClaimCode(parsed.data.claim));
      // The QR also carries the setup hotspot password: Wi-Fi setup needs no typing
      if (parsed.data.hotspot) void rememberHotspotKey(parsed.data.deviceId, parsed.data.hotspot);
      setScanError(null);
      setStep('details');
    } catch {
      setScanError(t('addDevice.invalidQr'));
      setTimeout(() => {
        scanLock.current = false;
      }, 1500);
    }
  };

  const submitManual = () => {
    const id = deviceId.trim().toUpperCase();
    const errs: typeof fieldErrors = {};
    if (!DEVICE_ID_RE.test(id)) errs.deviceId = t('validation.deviceIdFormat');
    const code = normalizeClaimCode(claim);
    if (!CLAIM_CODE_RE.test(code)) errs.claim = t('validation.claimCodeFormat');
    setFieldErrors(errs);
    if (errs.deviceId || errs.claim) return;
    setDeviceId(id);
    setClaim(code);
    setStep('details');
  };

  const doJoinShared = async () => {
    const id = deviceId.trim().toUpperCase();
    const errs: typeof fieldErrors = {};
    if (!DEVICE_ID_RE.test(id)) errs.deviceId = t('validation.deviceIdFormat');
    const code = normalizeClaimCode(claim);
    if (!CLAIM_CODE_RE.test(code)) errs.claim = t('validation.claimCodeFormat');
    setFieldErrors(errs);
    if (errs.deviceId || errs.claim) return;
    setClaimError(null);
    setClaiming(true);
    try {
      await joinSharedDevice(id, code);
      selectDevice(id);
      router.dismissTo('/');
    } catch (e) {
      const errCode = errorCode(e);
      setClaimError(
        t(errCode === 'invalid_code' ? 'share.invalidShareCode' : `errors.${errCode}`),
      );
    } finally {
      setClaiming(false);
    }
  };

  // ---- A2 / A3 claim
  const litres = preset === 'custom' ? Number(custom) : Number(preset);
  const doClaim = async () => {
    const le =
      preset === 'custom' && !custom ? 'validation.numberRequired' : validateTankLitres(litres);
    if (le) {
      setFieldErrors({ litres: t(le) });
      return;
    }
    setFieldErrors({});
    setClaimError(null);
    setClaiming(true);
    try {
      await claimDevice(deviceId, claim, name.trim() || t('addDevice.tankNameDefault'), litres);
      selectDevice(deviceId);
      setTimedOut(false);
      setBaselineUpdatedAt(null);
      setWaitStart(Date.now());
      setStep('wifi');
    } catch (e) {
      if (errorCode(e) === 'already_owned') {
        try {
          await joinSharedDevice(deviceId, claim);
          selectDevice(deviceId);
          showToast(t('share.joined', { id: deviceId }), 'success');
          router.dismissTo('/');
          return;
        } catch (joinErr) {
          const jc = errorCode(joinErr);
          setClaimError(t(`errors.${jc === 'invalid_code' ? 'already_owned' : jc}`));
          return;
        }
      }
      setClaimError(t(`errors.${errorCode(e)}`));
    } finally {
      setClaiming(false);
    }
  };

  // ---- A4 wait for the controller's first report
  useEffect(() => {
    enterSetupFlow();
    return () => leaveSetupFlow();
  }, []);
  const { state } = useDeviceState(step === 'wifi' ? deviceId : null);
  useEffect(() => {
    if (step !== 'wifi' || baselineUpdatedAt !== null) return;
    const delay = state != null ? 0 : 1000;
    const snapshotAt = state?.updatedAt ?? 0;
    const id = setTimeout(() => setBaselineUpdatedAt((cur) => cur ?? snapshotAt), delay);
    return () => clearTimeout(id);
  }, [step, state, baselineUpdatedAt]);
  const freshByClock =
    state != null && state.updatedAt >= waitStart - 5_000;
  const freshByBaseline =
    state != null && baselineUpdatedAt !== null && state.updatedAt > baselineUpdatedAt;
  const online = state != null && (USE_MOCK || freshByClock || freshByBaseline);
  // The settings saved on the controller (its setup page), shown as soon as it connects
  const { config } = useDeviceConfig(step === 'wifi' ? deviceId : null);
  useEffect(() => {
    if (step !== 'wifi' || online) return;
    const id = setTimeout(
      () => setTimedOut(true),
      Math.max(0, waitStart + WAIT_TIMEOUT_MS - Date.now()),
    );
    return () => clearTimeout(id);
  }, [step, online, waitStart]);

  const stepIndex = step === 'wifi' ? 2 : step === 'details' ? 1 : 0;
  const title =
    step === 'wifi'
      ? t('addDevice.wifiTitle')
      : step === 'details'
        ? t('addDevice.detailsTitle')
        : step === 'join'
          ? t('share.joinTitle')
          : t('addDevice.scanTitle');

  return (
    <Screen header={<SubHeader title={title} />}>
      {step !== 'join' && <Steps active={stepIndex} />}

      {step === 'scan' &&
        (permission?.granted ? (
          <View style={[styles.camera, { borderRadius: radius.xl }]}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={onScan}
            />
            <View style={styles.frame}>
              {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
                <View key={c} style={[styles.corner, styles[c]]} />
              ))}
              <ScanLine />
            </View>
          </View>
        ) : (
          <GlassCard style={styles.center}>
            <IconTile name="camera-outline" size={64} />
            <Muted>{t('addDevice.cameraNeeded')}</Muted>
            <AppButton
              icon="camera"
              label={t('addDevice.allowCamera')}
              onPress={() => void requestPermission()}
              style={styles.stretch}
            />
          </GlassCard>
        ))}
      {step === 'scan' && (
        <>
          <FieldMessage text={scanError} />
          <AppButton
            variant="outline"
            icon="keyboard-outline"
            label={t('addDevice.manualEntry')}
            onPress={() => setStep('manual')}
          />
          <AppButton
            variant="ghost"
            icon="account-multiple-plus-outline"
            label={t('share.joinTank')}
            onPress={() => {
              setFieldErrors({});
              setClaimError(null);
              setStep('join');
            }}
          />
        </>
      )}

      {step === 'join' && (
        <GlassCard style={styles.gap}>
          <Muted>{t('share.joinBody')}</Muted>
          <TextField
            label={t('addDevice.deviceIdLabel')}
            placeholder={t('addDevice.deviceIdPlaceholder')}
            value={deviceId}
            onChangeText={setDeviceId}
            autoCapitalize="characters"
            autoCorrect={false}
            error={fieldErrors.deviceId}
          />
          <TextField
            label={t('share.codeLabel')}
            placeholder={t('addDevice.claimCodePlaceholder')}
            value={claim}
            onChangeText={(v) => setClaim(normalizeClaimCode(v).slice(0, 8))}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={8}
            error={fieldErrors.claim}
          />
          <FieldMessage text={claimError} />
          <AppButton
            label={claiming ? t('share.joining') : t('share.joinButton')}
            loading={claiming}
            onPress={() => void doJoinShared()}
          />
          <AppButton
            variant="ghost"
            icon="qrcode-scan"
            label={t('addDevice.scanInstead')}
            onPress={() => {
              scanLock.current = false;
              setFieldErrors({});
              setClaimError(null);
              setStep('scan');
            }}
          />
        </GlassCard>
      )}

      {step === 'manual' && (
        <GlassCard style={styles.gap}>
          <TextField
            label={t('addDevice.deviceIdLabel')}
            placeholder={t('addDevice.deviceIdPlaceholder')}
            value={deviceId}
            onChangeText={setDeviceId}
            autoCapitalize="characters"
            autoCorrect={false}
            error={fieldErrors.deviceId}
          />
          <TextField
            label={t('addDevice.claimCodeLabel')}
            placeholder={t('addDevice.claimCodePlaceholder')}
            value={claim}
            // capitals as you type, whatever the keyboard sends (Android may send small letters)
            onChangeText={(v) => setClaim(normalizeClaimCode(v).slice(0, 8))}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={8}
            error={fieldErrors.claim}
          />
          <AppButton label={t('common.continue')} onPress={submitManual} />
          <AppButton
            variant="ghost"
            icon="qrcode-scan"
            label={t('addDevice.scanInstead')}
            onPress={() => {
              scanLock.current = false;
              setStep('scan');
            }}
          />
        </GlassCard>
      )}

      {step === 'details' && (
        <GlassCard style={styles.gap}>
          <Muted>{deviceId}</Muted>
          <TextField
            label={t('addDevice.tankName')}
            value={name}
            onChangeText={setName}
            maxLength={40}
          />
          <Text style={[typography.caption, { color: colors.textMuted }]}>
            {t('addDevice.capacity')}
          </Text>
          <Segmented
            label={t('addDevice.capacity')}
            value={preset}
            onChange={setPreset}
            options={[
              ...PRESETS.map((p) => ({ value: p, label: p })),
              { value: 'custom' as const, label: t('addDevice.custom') },
            ]}
          />
          {preset === 'custom' && (
            <TextField
              label={t('addDevice.customLitres')}
              value={custom}
              onChangeText={(v) => setCustom(v.replace(/\D/g, ''))}
              keyboardType="number-pad"
              suffix="L"
              error={fieldErrors.litres}
            />
          )}
          {preset !== 'custom' && <FieldMessage text={fieldErrors.litres} />}
          <FieldMessage text={claimError} />
          <AppButton
            label={claiming ? t('addDevice.claiming') : t('addDevice.claim')}
            loading={claiming}
            onPress={() => void doClaim()}
          />
        </GlassCard>
      )}

      {step === 'wifi' && (
        <>
          {!USE_MOCK && (
            <GlassCard style={styles.gap}>
              <View style={styles.wifiRow}>
                <IconTile name="wifi" />
                <Text style={[typography.body, styles.flex, { color: colors.text }]}>
                  {t('ctrlWifi.addIntro')}
                </Text>
              </View>
              <AppButton
                label={t('ctrlWifi.connectController')}
                icon="wifi"
                onPress={() => router.push({ pathname: '/controller-wifi', params: { deviceId } })}
              />
              <AppButton
                label={t('addDevice.goHome')}
                variant="outline"
                onPress={() => router.dismissTo('/')}
              />
            </GlassCard>
          )}

          {(USE_MOCK || online || timedOut) && (
            <GlassCard style={styles.center}>
              {online ? (
                <>
                  <MaterialCommunityIcons name="check-circle" size={48} color={colors.primary} />
                  <Text style={[typography.heading, { color: colors.text }]}>
                    {t('addDevice.connected')}
                  </Text>
                  {state?.setupDone === false ? (
                    <>
                      <View style={[styles.summary, { borderColor: colors.border }]}>
                        <Text style={[typography.bodyStrong, { color: colors.text }]}>
                          {t('setup.nextTitle')}
                        </Text>
                        <Muted>{t('setup.nextBody')}</Muted>
                      </View>
                      <AppButton
                        icon="tune-vertical"
                        label={t('setup.start')}
                        onPress={() =>
                          router.replace({ pathname: '/tank-setup', params: { deviceId } })
                        }
                        style={styles.stretch}
                      />
                    </>
                  ) : (
                    <View style={[styles.summary, { borderColor: colors.border }]}>
                      <Text style={[typography.bodyStrong, { color: colors.text }]}>
                        {config ? t('addDevice.settingsTitle') : t('settings.waitingTitle')}
                      </Text>
                      {config ? (
                        <>
                          <Muted>
                            {t('addDevice.settingsLevels', {
                              start: config.startPct,
                              stop: config.stopPct,
                            })}
                          </Muted>
                          <Muted>
                            {config.autoRefill
                              ? t('addDevice.settingsAutoOn')
                              : t('addDevice.settingsAutoOff')}
                          </Muted>
                          <Muted>
                            {t('addDevice.settingsTimes', {
                              rest: Math.round(config.minOffSec / 60),
                              maxRun: config.maxRunMin,
                            })}
                          </Muted>
                          <Muted>{t('addDevice.settingsChange')}</Muted>
                        </>
                      ) : (
                        <Muted>{t('settings.waitingBody')}</Muted>
                      )}
                    </View>
                  )}
                  <AppButton
                    variant={state?.setupDone === false ? 'ghost' : undefined}
                    label={t('addDevice.goHome')}
                    onPress={() => router.dismissTo('/')}
                    style={styles.stretch}
                  />
                </>
              ) : timedOut ? (
                <>
                  <MaterialCommunityIcons name="wifi-alert" size={44} color={colors.warning} />
                  <Text style={[typography.heading, { color: colors.text }]}>
                    {t('addDevice.timeoutTitle')}
                  </Text>
                  <Muted>{t('addDevice.timeoutTips')}</Muted>
                  <AppButton
                    label={t('addDevice.waitAgain')}
                    onPress={() => {
                      setTimedOut(false);
                      setBaselineUpdatedAt(state?.updatedAt ?? 0);
                      setWaitStart(Date.now());
                    }}
                    style={styles.stretch}
                  />
                </>
              ) : (
                <>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text
                    accessibilityLiveRegion="polite"
                    style={[typography.bodyStrong, { color: colors.text }]}
                  >
                    {t('addDevice.waiting')}
                  </Text>
                </>
              )}
            </GlassCard>
          )}
        </>
      )}

      {USE_MOCK && step !== 'wifi' && (
        <Text style={[typography.caption, styles.hint]}>{t('addDevice.mockHint')}</Text>
      )}
    </Screen>
  );
}

const C = 30;
const styles = StyleSheet.create({
  flex: { flex: 1 },
  bold: { ...font('700') },
  gap: { gap: 12 },
  stretch: { alignSelf: 'stretch' },
  center: { alignItems: 'center', gap: 12 },
  summary: {
    alignSelf: 'stretch',
    gap: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
  },
  steps: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  stepWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepLine: { flex: 1, height: 2, borderRadius: 1, marginRight: 4 },
  stepNum: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: { fontSize: 12, ...font('700') },
  camera: {
    height: 340,
    overflow: 'hidden',
    backgroundColor: '#0C1116',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: { width: FRAME, height: FRAME },
  corner: { position: 'absolute', width: C, height: C, borderColor: '#FFFFFF' },
  tl: { top: 0, left: 0, borderTopWidth: 5, borderLeftWidth: 5, borderTopLeftRadius: 10 },
  tr: { top: 0, right: 0, borderTopWidth: 5, borderRightWidth: 5, borderTopRightRadius: 10 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 5, borderLeftWidth: 5, borderBottomLeftRadius: 10 },
  br: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 5,
    borderRightWidth: 5,
    borderBottomRightRadius: 10,
  },
  scanLine: {
    position: 'absolute',
    left: 8,
    right: 8,
    top: 0,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#BFE3FF',
    boxShadow: '0px 0px 12px rgba(93,178,245,0.9)',
  },
  wifiRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  hint: { textAlign: 'center', color: '#FFFFFF', opacity: 0.85 },
});
