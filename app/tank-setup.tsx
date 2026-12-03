// Tank setup — first-time setup in the app, after the controller is on home Wi-Fi.
// Sensor check → empty → full → fill time → levels → review → Activate. The controller checks
// everything again on `activate` (firmware phone_setup.h commissionTank); until that succeeds the
// pump never runs. The controller's hotspot page keeps the same setup as a backup without internet.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { FlatTank } from '@/components/FlatTank';
import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { AppButton, FieldMessage, Muted, Stepper, SwitchRow, TextField } from '@/components/ui';
import { useDeviceActions, useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useNow } from '@/hooks/useNow';
import { DEFAULT_CONFIG } from '@/lib/defaults';
import { isOffline, levelFromDistance } from '@/lib/level';
import {
  DEVICE_ID_RE,
  LIMITS,
  maxRunForFill,
  validateTankSetup,
  type FieldErrors,
} from '@/lib/validation';
import { ServiceError, errorCode } from '@/services';
import { useTheme } from '@/theme';
import type { TankSetup } from '@/types/aquasense';

const STEPS = ['sensor', 'empty', 'full', 'fill', 'levels', 'review'] as const;
type Step = (typeof STEPS)[number] | 'done';
const LEVEL_STEP = 5;
/** A reading older than this is not "live" any more (the controller sends changes within ~3 s). */
const READING_FRESH_MS = 120_000;
/** The controller refuses a setup when the live reading is this far beyond the empty distance. */
const BEYOND_EMPTY_CM = 30;

/** Whole centimetres / minutes from what was typed; NaN when it is not a number. */
function wholeNumber(text: string): number {
  const n = Number(text.trim().replace(',', '.'));
  return text.trim() && Number.isFinite(n) ? Math.round(n) : NaN;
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
  const now = useNow(1000);

  const [step, setStep] = useState<Step>('sensor');
  const [emptyText, setEmptyText] = useState('');
  const [fullText, setFullText] = useState('');
  const [fillText, setFillText] = useState('');
  const [startPct, setStartPct] = useState(DEFAULT_CONFIG.startPct);
  const [stopPct, setStopPct] = useState(DEFAULT_CONFIG.stopPct);
  const [autoRefill, setAutoRefill] = useState(false); // opt-in, same as the controller page
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const offline = !state || isOffline(state, now);
  const reading =
    state &&
    !offline &&
    state.nodeOnline &&
    state.distanceCm != null &&
    now - state.updatedAt < READING_FRESH_MS
      ? Math.round(state.distanceCm)
      : null;

  const setup: TankSetup = {
    emptyCm: wholeNumber(emptyText),
    fullCm: wholeNumber(fullText),
    fillMin: wholeNumber(fillText),
    startPct,
    stopPct,
    autoRefill,
  };
  const estimate =
    reading != null && setup.emptyCm - setup.fullCm >= LIMITS.emptyCmGapMin
      ? Math.round(levelFromDistance(reading, setup.fullCm, setup.emptyCm))
      : null;

  const go = (s: Step) => {
    setErrors({});
    setFailure(null);
    setStep(s);
  };
  const index = step === 'done' ? STEPS.length : STEPS.indexOf(step);
  const back = () => go(STEPS[Math.max(0, index - 1)] ?? 'sensor');

  /** Checks only what the current step asks for; Next moves on when it is fine. */
  const next = () => {
    const e: FieldErrors = {};
    if (step === 'empty') {
      if (Number.isNaN(setup.emptyCm)) e.emptyCm = 'setup.enterNumber';
      else if (setup.emptyCm > LIMITS.emptyCmMax) e.emptyCm = 'validation.emptyCmMax';
      else if (setup.emptyCm < LIMITS.fullCmMin + LIMITS.emptyCmGapMin)
        e.emptyCm = 'setup.emptyTooSmall';
      else if (reading != null && reading > setup.emptyCm + BEYOND_EMPTY_CM)
        e.emptyCm = 'setup.readingBeyondEmpty';
    } else if (step === 'full') {
      if (Number.isNaN(setup.fullCm)) e.fullCm = 'setup.enterNumber';
      else if (setup.fullCm < LIMITS.fullCmMin) e.fullCm = 'validation.fullCmMin';
      else if (setup.emptyCm < setup.fullCm + LIMITS.emptyCmGapMin)
        e.fullCm = 'validation.emptyCmGap';
    } else if (step === 'fill') {
      if (
        Number.isNaN(setup.fillMin) ||
        setup.fillMin < LIMITS.fillMinMin ||
        setup.fillMin > LIMITS.fillMinMax
      ) {
        e.fillMin = 'validation.fillMinRange';
      }
    } else if (step === 'levels') {
      if (stopPct < startPct + LIMITS.stopStartGapMin) e.stopPct = 'validation.stopStartGap';
    }
    if (Object.keys(e).length) {
      setErrors(e);
      return;
    }
    go(STEPS[Math.min(STEPS.length - 1, index + 1)] ?? 'review');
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

  const levelsShown = (s: number, p: number) => {
    setStartPct(Math.min(LIMITS.startPctMax, Math.max(LIMITS.startPctMin, s)));
    setStopPct(Math.min(LIMITS.stopPctMax, Math.max(LIMITS.stopPctMin, p)));
    setErrors({});
  };

  const readingLine = (
    <View style={styles.readingRow}>
      <MaterialCommunityIcons
        name={reading != null ? 'access-point' : 'access-point-off'}
        size={22}
        color={reading != null ? colors.primary : colors.textMuted}
      />
      <Text
        accessibilityLiveRegion="polite"
        style={[typography.bodyStrong, styles.flex, { color: colors.text }]}
      >
        {reading != null ? t('setup.liveReading', { cm: reading }) : t('setup.noReading')}
      </Text>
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

  // ---- things that stop the setup ------------------------------------------------------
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
    <Screen header={<SubHeader title={t('setup.title')} />}>
      {step !== 'done' && (
        <View style={styles.progressWrap}>
          <Muted>{t('setup.stepOf', { n: index + 1, total: STEPS.length })}</Muted>
          <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
            <View
              style={[
                styles.progressFill,
                {
                  backgroundColor: colors.primary,
                  width: `${((index + 1) / STEPS.length) * 100}%`,
                },
              ]}
            />
          </View>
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
          <Text style={[typography.heading, { color: colors.text }]}>{t('setup.sensorTitle')}</Text>
          <Muted>{t('setup.sensorBody')}</Muted>
          {readingLine}
          {reading == null && !offline && <Muted>{t('setup.sensorTips')}</Muted>}
          {nav(t('common.continue'), reading == null)}
        </GlassCard>
      )}

      {step === 'empty' && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>{t('setup.emptyTitle')}</Text>
          <Muted>{t('setup.emptyBody')}</Muted>
          {readingLine}
          <TextField
            label={t('setup.emptyLabel')}
            value={emptyText}
            onChangeText={setEmptyText}
            keyboardType="number-pad"
            suffix="cm"
            error={errors.emptyCm ? t(errors.emptyCm) : null}
          />
          {reading != null && (
            <AppButton
              variant="ghost"
              icon="target"
              label={t('setup.useReading', { cm: reading })}
              onPress={() => setEmptyText(String(reading))}
            />
          )}
          <Muted>{t('setup.useReadingEmptyHint')}</Muted>
          {nav()}
        </GlassCard>
      )}

      {step === 'full' && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>{t('setup.fullTitle')}</Text>
          <Muted>{t('setup.fullBody')}</Muted>
          {readingLine}
          <TextField
            label={t('setup.fullLabel')}
            value={fullText}
            onChangeText={setFullText}
            keyboardType="number-pad"
            suffix="cm"
            error={errors.fullCm ? t(errors.fullCm) : null}
          />
          {reading != null && (
            <AppButton
              variant="ghost"
              icon="target"
              label={t('setup.useReading', { cm: reading })}
              onPress={() => setFullText(String(reading))}
            />
          )}
          <Muted>{t('setup.useReadingFullHint')}</Muted>
          {nav()}
        </GlassCard>
      )}

      {step === 'fill' && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>{t('setup.fillTitle')}</Text>
          <Muted>{t('setup.fillBody')}</Muted>
          <TextField
            label={t('setup.fillLabel')}
            value={fillText}
            onChangeText={setFillText}
            keyboardType="number-pad"
            suffix={t('setup.minutes')}
            error={errors.fillMin ? t(errors.fillMin) : null}
          />
          {!Number.isNaN(setup.fillMin) &&
            setup.fillMin >= LIMITS.fillMinMin &&
            setup.fillMin <= LIMITS.fillMinMax && (
              <Muted>{t('setup.cutoff', { min: maxRunForFill(setup.fillMin) })}</Muted>
            )}
          {nav()}
        </GlassCard>
      )}

      {step === 'levels' && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>{t('setup.levelsTitle')}</Text>
          <View style={styles.levels}>
            <FlatTank level={estimate} width={104} startPct={startPct} stopPct={stopPct} />
            <View style={styles.steppers}>
              <Stepper
                label={t('settings.startLevel')}
                value={`${startPct} %`}
                valueColor={colors.refillLine}
                onMinus={() => levelsShown(startPct - LEVEL_STEP, stopPct)}
                onPlus={() => levelsShown(startPct + LEVEL_STEP, stopPct)}
                minusDisabled={startPct <= LIMITS.startPctMin}
                plusDisabled={startPct >= LIMITS.startPctMax}
              />
              <Stepper
                label={t('settings.stopLevel')}
                value={`${stopPct} %`}
                valueColor={colors.stopLine}
                onMinus={() => levelsShown(startPct, stopPct - LEVEL_STEP)}
                onPlus={() => levelsShown(startPct, stopPct + LEVEL_STEP)}
                minusDisabled={stopPct <= LIMITS.stopPctMin}
                plusDisabled={stopPct >= LIMITS.stopPctMax}
              />
            </View>
          </View>
          <FieldMessage text={errors.stopPct ? t(errors.stopPct) : null} />
          <SwitchRow
            icon="autorenew"
            label={t('settings.autoRefill')}
            value={autoRefill}
            onValueChange={setAutoRefill}
            divider={false}
          />
          <Muted>
            {autoRefill ? t('setup.autoOnHint', { start: startPct }) : t('setup.autoOffHint')}
          </Muted>
          {nav()}
        </GlassCard>
      )}

      {step === 'review' && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>{t('setup.reviewTitle')}</Text>
          {[
            [t('setup.emptyLabel'), `${setup.emptyCm} cm`],
            [t('setup.fullLabel'), `${setup.fullCm} cm`],
            [t('setup.levelNow'), estimate != null ? `${estimate} %` : t('common.dash')],
            [t('setup.fillLabel'), `${setup.fillMin} ${t('setup.minutes')}`],
            [t('setup.cutoffLabel'), `${maxRunForFill(setup.fillMin)} ${t('setup.minutes')}`],
            [
              t('setup.levelsLabel'),
              t('addDevice.settingsLevels', { start: startPct, stop: stopPct }),
            ],
            [t('settings.autoRefill'), autoRefill ? t('setup.on') : t('setup.off')],
          ].map(([label, value]) => (
            <View key={label} style={[styles.reviewRow, { borderColor: colors.border }]}>
              <Text style={[typography.body, styles.flex, { color: colors.textMuted }]}>
                {label}
              </Text>
              <Text style={[typography.bodyStrong, { color: colors.text }]}>{value}</Text>
            </View>
          ))}
          <Muted>{t('setup.activateHint')}</Muted>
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
          <MaterialCommunityIcons name="check-circle" size={48} color={colors.primary} />
          <Text style={[typography.heading, { color: colors.text }]}>{t('setup.doneTitle')}</Text>
          <Muted>
            {autoRefill
              ? t('setup.doneAuto', { start: startPct, stop: stopPct })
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
  gap: { gap: 12 },
  center: { alignItems: 'center', gap: 12 },
  stretch: { alignSelf: 'stretch' },
  navRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  readingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  progressWrap: { gap: 6 },
  progressTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },
  levels: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  steppers: { flex: 1, gap: 10 },
  reviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 40,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
