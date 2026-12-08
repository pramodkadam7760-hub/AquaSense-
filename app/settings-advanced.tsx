// Advanced (installer) settings — spec 7.6 T4: calibration, pump protection, diagnostics.
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { ClipPath, Defs, G, Line, Rect } from 'react-native-svg';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { SaveStatus } from '@/components/SaveStatus';
import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { useLoop } from '@/hooks/useLoop';
import { AppButton, LinkButton, Pill, Row, TextField } from '@/components/ui';
import { useCommand } from '@/hooks/useCommand';
import { applyStatus, useDeviceConfig } from '@/hooks/useDeviceConfig';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useNow } from '@/hooks/useNow';
import { useSceneActive } from '@/hooks/useSceneActive';
import { levelFromDistance } from '@/lib/level';
import { serverNow } from '@/lib/serverTime';
import { formatDateTimeIst } from '@/lib/time';
import { validateConfigPatch, type FieldErrors } from '@/lib/validation';
import { ServiceError, errorCode } from '@/services';
import { showToast } from '@/store/toastStore';
import { font, useTheme } from '@/theme';
import type { DeviceConfig } from '@/types/aquasense';

type Draft = { fullCm: string; emptyCm: string; restMin: string; maxRunMin: string };

const TANK_TOP = 34;
const TANK_H = 150;

/** Sound pulses travelling from the sensor down to the water and back. */
function Pulse({ delay, toY, echo }: { delay: number; toY: number; echo?: boolean }) {
  const { colors } = useTheme();
  const p = useLoop(1400, { delayMs: delay });
  const style = useAnimatedStyle(() => {
    const t = echo ? 1 - p.value : p.value;
    return {
      opacity: echo ? 0.6 * (1 - p.value) : p.value < 0.1 ? p.value * 9 : 1 - p.value,
      transform: [{ translateY: (toY - 46) * t }, { scaleX: 0.5 + 0.7 * t }],
    };
  });
  return (
    <Animated.View
      style={[
        styles.pulse,
        { borderColor: echo ? '#5DB2F5' : colors.primary, borderBottomWidth: echo ? 1.5 : 2.2 },
        style,
      ]}
    />
  );
}

function SensorDiagram({
  levelPct,
  fullCm,
  emptyCm,
}: {
  levelPct: number | null;
  fullCm: number;
  emptyCm: number;
}) {
  const { colors } = useTheme();
  const waterY = TANK_TOP + TANK_H - ((levelPct ?? 0) / 100) * (TANK_H - 24);
  const fullY = TANK_TOP + 24;
  return (
    <View
      style={styles.diagram}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={160} height={200}>
        <Defs>
          <ClipPath id="tk">
            <Rect x={20} y={TANK_TOP} width={120} height={TANK_H} rx={10} />
          </ClipPath>
        </Defs>
        <Rect
          x={20}
          y={TANK_TOP}
          width={120}
          height={TANK_H}
          rx={10}
          fill={colors.surfaceAlt}
          stroke={colors.border}
          strokeWidth={1.5}
        />
        <G clipPath="url(#tk)">
          <Rect x={20} y={waterY} width={120} height={TANK_H + 20} fill="#3D97E6" />
          <Rect x={20} y={waterY} width={120} height={3} fill="#BFE3FF" />
        </G>
        <Rect x={62} y={18} width={36} height={18} rx={5} fill={colors.text} />
        <Line x1={20} x2={140} y1={fullY} y2={fullY} stroke={colors.text} strokeDasharray="3 3" />
        <Line
          x1={20}
          x2={140}
          y1={TANK_TOP + TANK_H - 2}
          y2={TANK_TOP + TANK_H - 2}
          stroke={colors.text}
          strokeDasharray="3 3"
        />
      </Svg>
      {levelPct != null && (
        <>
          <Pulse delay={0} toY={waterY} />
          <Pulse delay={470} toY={waterY} />
          <Pulse delay={940} toY={waterY} />
          <Pulse delay={700} toY={waterY} echo />
        </>
      )}
      <Text style={[styles.tag, { top: fullY - 16, color: colors.textMuted }]}>{fullCm}</Text>
      <Text style={[styles.tag, { top: TANK_TOP + TANK_H - 18, color: colors.textMuted }]}>
        {emptyCm}
      </Text>
    </View>
  );
}

export default function AdvancedSettingsScreen() {
  const { deviceId } = useSelectedDevice();
  return <AdvancedSettingsInner key={deviceId ?? 'none'} />;
}

function AdvancedSettingsInner() {
  const { t, i18n } = useTranslation();
  const { colors, typography } = useTheme();
  const [showDiag, setShowDiag] = useState(false);
  const sceneActive = useSceneActive();
  const now = useNow(15_000, sceneActive);
  const { deviceId } = useSelectedDevice();
  const { state } = useDeviceState(deviceId);
  const { config, save } = useDeviceConfig(deviceId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // "Reset tank setup": the controller's factory reset (keeps sensor pairing, Wi-Fi and login)
  const { send, pending } = useCommand(deviceId);
  const [confirmReset, setConfirmReset] = useState(false);
  const resetSetup = async () => {
    setConfirmReset(false);
    const r = await send('factory_reset');
    if (r.status === 'done') {
      showToast(t('advanced.resetDone'), 'success');
      router.dismissTo('/');
    } else if (r.status === 'timeout') {
      showToast(t('advanced.resetTimeout'), 'error');
    } else {
      showToast(t('home.toastRejected', { reason: t(`reason.${r.reason ?? 'unknown'}`) }), 'error');
    }
  };

  if (!config) {
    return (
      <Screen header={<SubHeader title={t('advanced.title')} />}>
        <GlassCard style={styles.gap}>
          <Text style={[typography.bodyStrong, { color: colors.text }]}>
            {t('settings.waitingTitle')}
          </Text>
          <Text style={[typography.caption, { color: colors.textMuted }]}>
            {t('settings.waitingBody')}
          </Text>
        </GlassCard>
      </Screen>
    );
  }

  const base: Draft = {
    fullCm: String(config.fullCm),
    emptyCm: String(config.emptyCm),
    restMin: String(Math.round(config.minOffSec / 60)),
    maxRunMin: String(config.maxRunMin),
  };
  const d = draft ?? base;
  const set = (k: keyof Draft, v: string) => setDraft({ ...d, [k]: v.replace(/\D/g, '') });

  const restMin = Number(d.restMin);
  const restErr = !d.restMin || restMin < 1 || restMin > 30 ? 'validation.minOffRange' : undefined;

  const onSave = async () => {
    const patch: Partial<DeviceConfig> = {
      fullCm: Number(d.fullCm),
      emptyCm: Number(d.emptyCm),
      minOffSec: restMin * 60,
      maxRunMin: Number(d.maxRunMin),
    };
    const v = validateConfigPatch(config, patch);
    const errs: FieldErrors = v.ok ? {} : { ...v.errors };
    if (restErr) errs.minOffSec = restErr;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      const at = serverNow();
      await save(patch);
      setSavedAt(at);
      setDraft(null);
    } catch (e) {
      if (e instanceof ServiceError && e.fields) setErrors(e.fields);
      else showToast(t(`errors.${errorCode(e)}`), 'error');
    } finally {
      setSaving(false);
    }
  };

  const err = (k: string) => (errors[k] ? t(errors[k]) : null);
  const cm = state?.distanceCm ?? null;
  const dash = t('common.dash');
  const liveLevel =
    cm != null
      ? Math.round(levelFromDistance(cm, config.fullCm, config.emptyCm))
      : (state?.levelPct ?? null);
  const healthy = !!state && state.fault === 'none' && state.nodeOnline;

  const diag: [string, string][] = state
    ? [
        [t('advanced.firmware'), state.fw],
        [t('advanced.mode'), t(`mode.${state.mode}`)],
        [t('advanced.fault'), t(`fault.short.${state.fault}`)],
        [
          t('advanced.nodeRssi'),
          state.nodeRssi != null ? t('advanced.unitDbm', { n: state.nodeRssi }) : dash,
        ],
        [
          t('advanced.nodeSnr'),
          state.nodeSnr != null ? t('advanced.unitDb', { n: state.nodeSnr }) : dash,
        ],
        [
          t('advanced.nodeBatt'),
          state.nodeBattMv != null ? t('advanced.unitMv', { n: state.nodeBattMv }) : dash,
        ],
        [
          t('advanced.wifiRssi'),
          state.wifiRssi != null ? t('advanced.unitDbm', { n: state.wifiRssi }) : dash,
        ],
        [t('advanced.lastUpdate'), formatDateTimeIst(state.updatedAt, i18n.resolvedLanguage)],
      ]
    : [];

  return (
    <Screen header={<SubHeader title={t('advanced.title')} />}>
      <GlassCard style={styles.gap}>
        <View style={styles.calTop}>
          <SensorDiagram
            levelPct={liveLevel}
            fullCm={Number(d.fullCm) || config.fullCm}
            emptyCm={Number(d.emptyCm) || config.emptyCm}
          />
          <View
            style={styles.reading}
            accessible
            accessibilityLabel={`${t('advanced.sensorReads')} ${cm ?? dash} cm`}
          >
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {t('advanced.sensorReads')}
            </Text>
            <Text style={[typography.number, { color: colors.text }]}>
              {cm ?? dash}
              <Text style={typography.bodyStrong}> cm</Text>
            </Text>
            {liveLevel != null && <Pill label={t('advanced.tankPct', { pct: liveLevel })} />}
          </View>
        </View>
        <View style={styles.pair}>
          <View style={styles.flex}>
            <TextField
              label={t('advanced.fullDistance')}
              value={d.fullCm}
              onChangeText={(v) => set('fullCm', v)}
              keyboardType="number-pad"
              suffix="cm"
              error={err('fullCm')}
            />
            <LinkButton
              icon="ruler"
              label={t('advanced.useNow')}
              onPress={() => cm != null && set('fullCm', String(cm))}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label={t('advanced.emptyDistance')}
              value={d.emptyCm}
              onChangeText={(v) => set('emptyCm', v)}
              keyboardType="number-pad"
              suffix="cm"
              error={err('emptyCm')}
            />
            <LinkButton
              icon="ruler"
              label={t('advanced.useNow')}
              onPress={() => cm != null && set('emptyCm', String(cm))}
            />
          </View>
        </View>
      </GlassCard>

      <GlassCard style={styles.gap}>
        <Text style={[typography.heading, { color: colors.text }]}>{t('advanced.protection')}</Text>
        <View style={styles.pair}>
          <View style={styles.flex}>
            <TextField
              label={t('advanced.restTime')}
              value={d.restMin}
              onChangeText={(v) => set('restMin', v)}
              keyboardType="number-pad"
              suffix="min"
              error={err('minOffSec')}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              label={t('advanced.maxRun')}
              value={d.maxRunMin}
              onChangeText={(v) => set('maxRunMin', v)}
              keyboardType="number-pad"
              suffix="min"
              error={err('maxRunMin')}
            />
          </View>
        </View>
      </GlassCard>

      {draft && (
        <AppButton label={t('common.save')} onPress={() => void onSave()} loading={saving} />
      )}
      <SaveStatus status={applyStatus(savedAt, state, now)} />

      <GlassCard style={styles.list}>
        <Row
          icon="pulse"
          label={t('advanced.diagnostics')}
          value={healthy ? t('advanced.allGood') : t('advanced.hasIssue')}
          onPress={() => setShowDiag((v) => !v)}
          divider={showDiag}
        />
        {showDiag &&
          diag.map(([k, v], i) => (
            <View
              key={k}
              style={[
                styles.diagRow,
                i < diag.length - 1 && {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: colors.border,
                },
              ]}
              accessible
              accessibilityLabel={`${k}: ${v}`}
            >
              <Text style={[typography.body, styles.flex, { color: colors.textMuted }]}>{k}</Text>
              <Text style={[typography.bodyStrong, { color: colors.text }]}>{v}</Text>
            </View>
          ))}
      </GlassCard>

      <GlassCard style={styles.list}>
        <Row
          icon="restore"
          label={t('advanced.resetSetup')}
          value={pending === 'factory_reset' ? t('advanced.resetting') : undefined}
          onPress={() => pending == null && setConfirmReset(true)}
          danger
          divider={false}
        />
      </GlassCard>

      <ConfirmSheet
        visible={confirmReset}
        title={t('advanced.resetTitle')}
        message={t('advanced.resetBody')}
        confirmLabel={t('advanced.resetConfirm')}
        variant="danger"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => void resetSetup()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: 12 },
  list: { paddingVertical: 0 },
  calTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  diagram: { width: 160, height: 200 },
  pulse: {
    position: 'absolute',
    left: 60,
    top: 40,
    width: 40,
    height: 10,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  tag: { position: 'absolute', right: 24, fontSize: 10, ...font('600') },
  reading: { flex: 1, gap: 6, alignItems: 'flex-start' },
  pair: { flexDirection: 'row', gap: 12 },
  diagRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 12 },
});
