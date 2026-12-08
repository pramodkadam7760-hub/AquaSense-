// Tank setup — first-time setup in the app, after the controller is on home Wi-Fi. Every step is a
// picture of the customer's tank that reacts as they set it (src/components/setup/):
// sensor check → empty mark → full mark → fill time → start/stop lines → review → Activate.
// The controller checks everything again on `activate` (firmware phone_setup.h commissionTank);
// until that succeeds the pump never runs. Its hotspot page keeps the same setup as a backup.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { FlatTank } from '@/components/FlatTank';
import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { FillTimePicker } from '@/components/setup/FillTimePicker';
import { LevelsPicker } from '@/components/setup/LevelsPicker';
import { SetupTankDiagram, type SetupMark } from '@/components/setup/SetupTankDiagram';
import { AppButton, FieldMessage, Muted, Stepper, SwitchRow, TextField } from '@/components/ui';
import { useDeviceActions, useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useTimestampExpired } from '@/hooks/useNow';
import { DEFAULT_CONFIG } from '@/lib/defaults';
import { OFFLINE_AFTER_MS, levelFromDistance } from '@/lib/level';
import {
  clampEmptyCm,
  clampFullCm,
  cmForPct,
  diagramScaleCm,
  SETUP_LIMITS,
} from '@/lib/setupGeometry';
import { DEVICE_ID_RE, maxRunForFill, validateTankSetup } from '@/lib/validation';
import { ServiceError, errorCode } from '@/services';
import { enterSetupFlow, leaveSetupFlow } from '@/services/appUpdates';
import { useTheme } from '@/theme';
import type { TankSetup } from '@/types/aquasense';

const STEPS = ['sensor', 'empty', 'full', 'fill', 'levels', 'review'] as const;
type Step = (typeof STEPS)[number] | 'done';
/** A reading older than this is not "live" any more (the controller sends changes within ~3 s). */
const READING_FRESH_MS = 120_000;
/** The controller refuses a setup when the live reading is this far beyond the empty distance. */
const BEYOND_EMPTY_CM = 30;
const DEFAULT_FILL_MIN = 20;

/** Type a distance; it is applied when typing ends (each keystroke would snap to the limits). */
function CmInput({
  value,
  onCommit,
  label,
  flushRef,
}: {
  value: number;
  onCommit: (cm: number) => void;
  label: string;
  flushRef?: MutableRefObject<(() => number | null) | null>;
}) {
  const [text, setText] = useState<string | null>(null); // null = show the current value
  const commit = (): number | null => {
    const n = Number((text ?? '').replace(',', '.'));
    if (text != null && Number.isFinite(n) && n > 0) {
      const rounded = Math.round(n);
      onCommit(rounded);
      setText(null);
      return rounded;
    }
    setText(null);
    return null;
  };
  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = commit;
    return () => {
      flushRef.current = null;
    };
  });
  return (
    <TextField
      value={text ?? String(value)}
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
      keyboardType="number-pad"
      returnKeyType="done"
      suffix="cm"
      accessibilityLabel={label}
      style={styles.typeBox}
    />
  );
}

export default function TankSetupScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const params = useLocalSearchParams<{ deviceId?: string }>();
  const selected = useSelectedDevice();
  const deviceId =
    typeof params.deviceId === 'string' && DEVICE_ID_RE.test(params.deviceId)
      ? params.deviceId
      : selected.deviceId;
  const { state } = useDeviceState(deviceId);
  const { activateSetup } = useDeviceActions();
  const offlineExpired = useTimestampExpired(state?.updatedAt ?? null, OFFLINE_AFTER_MS);
  const readingStale = useTimestampExpired(state?.updatedAt ?? null, READING_FRESH_MS);

  const [step, setStep] = useState<Step>('sensor');
  const [emptyCm, setEmptyCm] = useState<number | null>(null);
  const [fullCm, setFullCm] = useState<number | null>(null);
  const [fillMin, setFillMin] = useState(DEFAULT_FILL_MIN);
  const [levels, setLevels] = useState({
    startPct: DEFAULT_CONFIG.startPct,
    stopPct: DEFAULT_CONFIG.stopPct,
  });
  const [autoRefill, setAutoRefill] = useState(false); // opt-in, same as the controller page
  const [scaleCm, setScaleCm] = useState(150);
  const [dragging, setDragging] = useState(false);
  // The "how to" demo on each picture plays until the customer first touches that step
  const [touched, setTouched] = useState<Partial<Record<Step, boolean>>>({});
  const onDragging = (d: boolean) => {
    setDragging(d);
    if (d) setTouched((cur) => ({ ...cur, [step]: true }));
  };
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const flushCmRef = useRef<(() => number | null) | null>(null);

  const offline = !state || offlineExpired;
  const reading =
    state && !offline && state.nodeOnline && state.distanceCm != null && !readingStale
      ? Math.round(state.distanceCm)
      : null;

  const empty = emptyCm ?? 150;
  const full = fullCm ?? clampFullCm(Math.round(empty * 0.2), empty);
  const setup: TankSetup = {
    emptyCm: empty,
    fullCm: full,
    fillMin,
    startPct: levels.startPct,
    stopPct: levels.stopPct,
    autoRefill,
  };
  const estimate = reading != null ? Math.round(levelFromDistance(reading, full, empty)) : null;

  // ---- navigation ------------------------------------------------------------------------
  useEffect(() => {
    enterSetupFlow();
    return () => leaveSetupFlow();
  }, []);
  const index = step === 'done' ? STEPS.length : STEPS.indexOf(step);
  const go = (s: Step, nextEmptyCm?: number) => {
    setError(null);
    setFailure(null);
    let effEmpty = nextEmptyCm ?? empty;
    // First time on the empty step: start the mark at the live water (or 150 cm)
    if (s === 'empty' && emptyCm == null) {
      // Outlet pipes sit near the bottom: start deep (150 cm, or below the water if it is lower)
      const start = clampEmptyCm(Math.max(150, reading != null ? reading + 20 : 0));
      setEmptyCm(start);
      effEmpty = start;
      setScaleCm(diagramScaleCm(start, reading));
    }
    if (s === 'full' && fullCm == null) setFullCm(clampFullCm(Math.round(effEmpty * 0.2), effEmpty));
    if (s === 'full' || s === 'review') setScaleCm(diagramScaleCm(effEmpty, reading));
    setStep(s);
  };
  const back = () => {
    const flushed = flushCmRef.current?.();
    const effEmpty = step === 'empty' && flushed != null ? clampEmptyCm(flushed) : empty;
    go(STEPS[Math.max(0, index - 1)] ?? 'sensor', effEmpty);
  };
  const next = () => {
    const flushed = flushCmRef.current?.();
    const effectiveEmpty = step === 'empty' && flushed != null ? clampEmptyCm(flushed) : empty;
    if (step === 'empty' && reading != null && reading > effectiveEmpty + BEYOND_EMPTY_CM) {
      setError(t('setup.readingBeyondEmpty'));
      return;
    }
    go(STEPS[Math.min(STEPS.length - 1, index + 1)] ?? 'review', effectiveEmpty);
  };

  // Dragging to the bottom of the picture makes it deeper
  const growScale = (cm: number) => {
    if (cm >= scaleCm - 2 && scaleCm < SETUP_LIMITS.maxEmptyCm) setScaleCm(diagramScaleCm(cm + 50));
  };
  const moveEmpty = (cm: number) => {
    setTouched((cur) => ({ ...cur, [step]: true }));
    const v = clampEmptyCm(cm);
    setEmptyCm(v);
    if (fullCm != null) setFullCm(clampFullCm(fullCm, v));
    setError(null);
    growScale(v);
  };
  const moveFull = (cm: number) => {
    setTouched((cur) => ({ ...cur, [step]: true }));
    setFullCm(clampFullCm(cm, empty));
    setError(null);
  };

  const activate = async () => {
    if (!deviceId) return;
    const v = validateTankSetup(setup);
    if (!v.ok) {
      setFailure(t(Object.values(v.errors)[0] ?? 'errors.validation'));
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const r = await activateSetup(deviceId, v.value);
      if (r.status === 'done') go('done');
      else if (r.status === 'timeout') setFailure(t('setup.timeout'));
      else {
        const reason = r.reason ?? 'invalid_settings';
        setFailure(t(`setup.rejected.${reason}`, { defaultValue: t(`reason.${reason}`) }));
      }
    } catch (e) {
      const msg = e instanceof ServiceError && e.fields ? Object.values(e.fields)[0] : undefined;
      setFailure(msg ? t(msg) : t(`errors.${errorCode(e)}`));
    } finally {
      setBusy(false);
    }
  };

  // ---- pieces ------------------------------------------------------------------------------
  const diagramLabels = {
    overflowLabel: t('setup.overflow'),
    outletLabel: t('setup.outlet'),
  };
  const waterMark = (): SetupMark[] =>
    reading != null
      ? [
          {
            key: 'water',
            cm: reading,
            color: colors.primary,
            label: t('setup.markWater', { cm: reading }),
            dashed: true,
          },
        ]
      : [];
  const emptyMark: SetupMark = {
    key: 'empty',
    cm: empty,
    color: colors.text,
    label: t('setup.markEmpty', { cm: empty }),
    dashed: true,
  };
  const fullMark: SetupMark = {
    key: 'full',
    cm: full,
    color: colors.stopLine,
    label: t('setup.markFull', { cm: full }),
  };

  /** − value + buttons, "use current reading" and a typing box for the mark being set. */
  const fineTune = (value: number, onSet: (cm: number) => void, label: string) => (
    <View style={styles.gap}>
      <Stepper
        label={label}
        value={`${value} cm`}
        onMinus={() => onSet(value - 1)}
        onPlus={() => onSet(value + 1)}
      />
      <View style={styles.row}>
        <Muted style={styles.flex}>{t('setup.orType')}</Muted>
        <View style={styles.typeWrap}>
          <CmInput value={value} onCommit={onSet} label={label} flushRef={flushCmRef} />
        </View>
      </View>
      {reading != null && (
        <AppButton
          variant="outline"
          icon="target"
          label={t('setup.useReading', { cm: reading })}
          onPress={() => onSet(reading)}
        />
      )}
    </View>
  );

  const nav = (nextLabel = t('common.continue'), disabled = false) => (
    <View style={styles.navRow}>
      {index > 0 && (
        <AppButton variant="outline" label={t('setup.back')} onPress={back} style={styles.flex} />
      )}
      <AppButton label={nextLabel} onPress={next} disabled={disabled} style={styles.flex} />
    </View>
  );

  const heading = (title: string) => (
    <Text style={[typography.heading, { color: colors.text }]}>{title}</Text>
  );

  // ---- things that stop the setup ----------------------------------------------------------
  if (!deviceId) {
    return (
      <Screen header={<SubHeader title={t('setup.title')} />}>
        <GlassCard>
          <Muted>{t('setup.noTank')}</Muted>
        </GlassCard>
      </Screen>
    );
  }
  if (step !== 'done' && state?.setupDone) {
    return (
      <Screen header={<SubHeader title={t('setup.title')} />}>
        <GlassCard style={styles.center}>
          <MaterialCommunityIcons name="check-circle" size={44} color={colors.primary} />
          <Text style={[typography.heading, { color: colors.text }]}>
            {t('setup.alreadyTitle')}
          </Text>
          <Muted>{t('setup.alreadyBody')}</Muted>
          <AppButton
            label={t('addDevice.goHome')}
            onPress={() => router.dismissTo('/')}
            style={styles.stretch}
          />
        </GlassCard>
      </Screen>
    );
  }

  return (
    <Screen header={<SubHeader title={t('setup.title')} />} scrollEnabled={!dragging}>
      {step !== 'done' && (
        <View
          style={styles.progressRow}
          accessibilityLabel={t('setup.stepOf', { n: index + 1, total: STEPS.length })}
        >
          {STEPS.map((s, i) => (
            <View
              key={s}
              style={[
                styles.progressDot,
                {
                  backgroundColor: i <= index ? colors.primary : colors.border,
                  flex: i === index ? 2 : 1,
                },
              ]}
            />
          ))}
        </View>
      )}

      {offline && step !== 'done' && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.bodyStrong, { color: colors.text }]}>
            {t('setup.offlineTitle')}
          </Text>
          <Muted>{t('setup.offlineBody')}</Muted>
          <AppButton
            variant="outline"
            icon="wifi"
            label={t('addDevice.wifiTitle')}
            onPress={() => router.push({ pathname: '/controller-wifi', params: { deviceId } })}
          />
        </GlassCard>
      )}

      {step === 'sensor' && (
        <GlassCard style={styles.gap}>
          {heading(t('setup.sensorTitle'))}
          <Muted>{t('setup.line.sensor')}</Muted>
          <SetupTankDiagram
            scaleCm={diagramScaleCm(reading)}
            readingCm={reading}
            marks={waterMark()}
            pulses={reading != null}
            {...diagramLabels}
            a11yLabel={
              reading != null ? t('setup.liveReading', { cm: reading }) : t('setup.noReading')
            }
          />
          <View
            accessibilityLiveRegion="polite"
            style={[
              styles.statusChip,
              { backgroundColor: reading != null ? colors.success : colors.surfaceAlt },
            ]}
          >
            <MaterialCommunityIcons
              name={reading != null ? 'check-circle' : 'timer-sand'}
              size={22}
              color={reading != null ? '#FFFFFF' : colors.textMuted}
            />
            <Text
              style={[
                typography.bodyStrong,
                styles.flexShrink,
                { color: reading != null ? '#FFFFFF' : colors.text },
              ]}
            >
              {reading != null ? t('setup.sensorOk', { cm: reading }) : t('setup.noReading')}
            </Text>
          </View>
          {reading == null && !offline && <Muted>{t('setup.sensorTips')}</Muted>}
          {nav(t('common.continue'), reading == null)}
        </GlassCard>
      )}

      {step === 'empty' && (
        <GlassCard style={styles.gap}>
          {heading(t('setup.emptyTitle'))}
          <Muted>{t('setup.line.empty')}</Muted>
          <SetupTankDiagram
            scaleCm={scaleCm}
            readingCm={reading}
            marks={[emptyMark]}
            active="empty"
            showOutletAtCm={empty}
            demoToCm={touched.empty ? undefined : empty}
            pulses={false}
            onDrag={moveEmpty}
            onDragging={onDragging}
            {...diagramLabels}
            a11yLabel={t('setup.emptyLabel')}
          />
          {fineTune(empty, moveEmpty, t('setup.emptyLabel'))}
          <FieldMessage text={error} />
          {nav()}
        </GlassCard>
      )}

      {step === 'full' && (
        <GlassCard style={styles.gap}>
          {heading(t('setup.fullTitle'))}
          <Muted>{t('setup.line.full')}</Muted>
          <SetupTankDiagram
            scaleCm={scaleCm}
            readingCm={reading}
            marks={[emptyMark, fullMark]}
            active="full"
            showOutletAtCm={empty}
            showBlindZone
            demoToCm={touched.full ? undefined : full}
            pulses={false}
            onDrag={moveFull}
            onDragging={onDragging}
            {...diagramLabels}
            a11yLabel={t('setup.fullLabel')}
          />
          {fineTune(full, moveFull, t('setup.fullLabel'))}
          {nav()}
        </GlassCard>
      )}

      {step === 'fill' && (
        <GlassCard style={styles.gap}>
          {heading(t('setup.fillTitle'))}
          <Muted>{t('setup.line.fill')}</Muted>
          <FillTimePicker minutes={fillMin} onChange={setFillMin} />
          {nav()}
        </GlassCard>
      )}

      {step === 'levels' && (
        <GlassCard style={styles.gap}>
          {heading(t('setup.levelsTitle'))}
          <Muted>{t('setup.line.levels')}</Muted>
          <LevelsPicker
            startPct={levels.startPct}
            stopPct={levels.stopPct}
            levelPct={estimate}
            onChange={setLevels}
            onDragging={onDragging}
          />
          <SwitchRow
            icon="autorenew"
            label={t('settings.autoRefill')}
            value={autoRefill}
            onValueChange={setAutoRefill}
            divider={false}
          />
          <Muted>
            {autoRefill
              ? t('setup.autoOnHint', { start: levels.startPct })
              : t('setup.autoOffHint')}
          </Muted>
          {nav()}
        </GlassCard>
      )}

      {step === 'review' && (
        <GlassCard style={styles.gap}>
          {heading(t('setup.reviewTitle'))}
          <Muted>{t('setup.line.review')}</Muted>
          <SetupTankDiagram
            scaleCm={scaleCm}
            readingCm={reading}
            pulses={false}
            showOutletAtCm={empty}
            marks={[
              emptyMark,
              fullMark,
              {
                key: 'stop',
                cm: cmForPct(levels.stopPct, empty, full),
                color: colors.stopLine,
                label: `${t('settings.stopLevel')} ${levels.stopPct} %`,
                dashed: true,
              },
              {
                key: 'start',
                cm: cmForPct(levels.startPct, empty, full),
                color: colors.refillLine,
                label: `${t('settings.startLevel')} ${levels.startPct} %`,
                dashed: true,
              },
            ]}
            {...diagramLabels}
            a11yLabel={t('setup.reviewTitle')}
          />
          <View style={styles.chips}>
            {[
              {
                icon: 'water-percent' as const,
                text: estimate != null ? t('setup.chipNow', { pct: estimate }) : t('common.dash'),
              },
              { icon: 'timer-outline' as const, text: t('setup.chipFill', { min: fillMin }) },
              {
                icon: 'shield-check-outline' as const,
                text: t('setup.chipCutoff', { min: maxRunForFill(fillMin) }),
              },
              { icon: 'autorenew' as const, text: autoRefill ? t('setup.on') : t('setup.off') },
            ].map((c) => (
              <View key={c.icon} style={[styles.chip, { backgroundColor: colors.surfaceAlt }]}>
                <MaterialCommunityIcons name={c.icon} size={18} color={colors.primary} />
                <Text style={[typography.caption, { color: colors.text }]}>{c.text}</Text>
              </View>
            ))}
          </View>
          <FieldMessage text={failure} />
          <View style={styles.navRow}>
            <AppButton
              variant="outline"
              label={t('setup.back')}
              onPress={back}
              style={styles.flex}
            />
            <AppButton
              label={t('setup.activate')}
              icon="check"
              onPress={() => void activate()}
              loading={busy}
              disabled={busy || offline}
              style={styles.flex}
            />
          </View>
        </GlassCard>
      )}

      {step === 'done' && (
        <GlassCard style={styles.center}>
          <FlatTank
            level={estimate}
            width={150}
            startPct={levels.startPct}
            stopPct={levels.stopPct}
            pumping={autoRefill && estimate != null && estimate <= levels.startPct}
          />
          <View style={styles.doneTitle}>
            <MaterialCommunityIcons name="check-circle" size={28} color={colors.success} />
            <Text style={[typography.heading, { color: colors.text }]}>{t('setup.doneTitle')}</Text>
          </View>
          <Muted>
            {autoRefill
              ? t('setup.doneAuto', { start: levels.startPct, stop: levels.stopPct })
              : t('setup.doneManual')}
          </Muted>
          <AppButton
            label={t('addDevice.goHome')}
            onPress={() => router.dismissTo('/')}
            style={styles.stretch}
          />
        </GlassCard>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  gap: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  center: { alignItems: 'center', gap: 12 },
  stretch: { alignSelf: 'stretch' },
  navRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  progressRow: { flexDirection: 'row', gap: 6 },
  progressDot: { height: 6, borderRadius: 3 },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
  },
  typeBox: { minWidth: 70 },
  typeWrap: { width: 130 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  doneTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
