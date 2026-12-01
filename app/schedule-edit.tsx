// Add / edit a fill time — spec 7.4 (S2, S3). In-page time wheels, days, Save.
// Quiet hours (pause schedules) are not offered in the app (design update 2026-11-28).
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { DayChips } from '@/components/DayChips';
import { Screen, SubHeader } from '@/components/Screen';
import { TimeWheel } from '@/components/TimeWheel';
import { GlassCard } from '@/components/liquid/GlassCard';
import { AppButton, FieldMessage, LinkButton } from '@/components/ui';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useSchedules } from '@/hooks/useSchedules';
import { scheduleSummary } from '@/lib/scheduleText';
import { validateScheduleSet, type FieldErrors } from '@/lib/validation';
import { ServiceError } from '@/services';
import { showToast } from '@/store/toastStore';
import { useTheme } from '@/theme';
import type { Schedule, ScheduleInput } from '@/types/aquasense';

export default function ScheduleEditScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { deviceId } = useSelectedDevice();
  const { schedules, save, remove } = useSchedules(deviceId);
  const existing: Schedule | undefined = id ? schedules.find((s) => s.id === id) : undefined;

  const [time, setTime] = useState(existing?.time ?? '06:00');
  const [days, setDays] = useState<number[]>(existing?.days ?? [1, 2, 3, 4, 5, 6, 7]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Load the schedule once it arrives (deep link / slow subscription).
  const [loadedId, setLoadedId] = useState<string | undefined>(existing?.id);
  if (existing && loadedId !== existing.id) {
    setLoadedId(existing.id);
    setTime(existing.time ?? '06:00');
    setDays(existing.days);
  }

  // There is no label field; an existing label is kept as it was.
  const input: ScheduleInput = {
    type: 'fill',
    enabled: existing?.enabled ?? true,
    days,
    time,
    ...(existing?.label ? { label: existing.label } : {}),
  };

  const onSave = async () => {
    const v = validateScheduleSet(input, schedules, id);
    if (!v.ok) {
      setErrors(v.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await save(v.value, id);
      router.back();
    } catch (e) {
      if (e instanceof ServiceError && e.fields) setErrors(e.fields);
      else showToast(t('errors.unknown'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async () => {
    setConfirmDelete(false);
    if (!id) return;
    try {
      await remove(id);
      router.back();
    } catch {
      showToast(t('errors.unknown'), 'error');
    }
  };

  const err = (k: string) => (errors[k] ? t(errors[k]) : null);
  return (
    <Screen
      header={<SubHeader title={id ? t('schedule.editTitle') : t('schedule.newTitle')} />}
    >
      <GlassCard style={styles.gap}>
        <Text
          accessibilityRole="summary"
          style={[typography.bodyStrong, styles.summary, { color: colors.text }]}
          numberOfLines={2}
        >
          {days.length ? scheduleSummary(t, input) : t('schedule.pickDay')}
        </Text>
        <TimeWheel
          label={t('schedule.time')}
          value={time}
          onChange={(v) => {
            setTime(v);
            setErrors(({ time: _t, ...rest }) => rest);
          }}
        />
        <FieldMessage text={err('time')} />
      </GlassCard>

      <GlassCard style={styles.gap}>
        <DayChips value={days} onChange={setDays} />
        <FieldMessage text={err('days')} />
      </GlassCard>

      <FieldMessage text={err('_') ?? err('label')} />

      <AppButton
        icon="check"
        label={t('common.save')}
        onPress={() => void onSave()}
        loading={saving}
        disabled={days.length === 0}
      />
      {id && (
        <LinkButton
          danger
          icon="trash-can-outline"
          label={t('common.delete')}
          onPress={() => setConfirmDelete(true)}
          style={styles.center}
        />
      )}

      <ConfirmSheet
        visible={confirmDelete}
        title={t('schedule.deleteTitle')}
        message={t('schedule.deleteConfirm', { summary: scheduleSummary(t, input) })}
        confirmLabel={t('common.delete')}
        variant="danger"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void onDelete()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  summary: { textAlign: 'center' },
  center: { alignSelf: 'center' },
});
