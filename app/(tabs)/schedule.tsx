// Schedule list — spec 7.4 (S1), "1 + 2 Mix" (Pulse style): the next fill with a 24-hour strip,
// then one card per fill time (time, day letters, switch; swipe to delete).
// Quiet hours (pause schedules) are not shown or offered in the app (design update 2026-11-28).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { DayStrip } from '@/components/DayStrip';
import { HeaderButton, Screen, TabHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { AppButton, AppSwitch, IconTile } from '@/components/ui';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useNow } from '@/hooks/useNow';
import { useSchedules } from '@/hooks/useSchedules';
import { isOffline } from '@/lib/level';
import {
  SCHEDULES_MIN_FW,
  dayCompact,
  daysSummary,
  nextFill,
  scheduleSummary,
  schedulesKey,
} from '@/lib/scheduleText';
import { formatTimeIst, hhmmTo12h, hhmmToMinutes, istParts } from '@/lib/time';
import { LIMITS } from '@/lib/validation';
import { compareVersions } from '@/lib/version';
import { ServiceError } from '@/services';
import { showToast } from '@/store/toastStore';
import { font, useTheme } from '@/theme';
import type { Schedule } from '@/types/aquasense';

const sortKey = (s: Schedule): number => (s.time ? hhmmToMinutes(s.time) : 0);

/** Red delete button behind a schedule card; invisible until the card is swiped. */
function DeleteAction({
  progress,
  label,
  onPress,
}: {
  progress: SharedValue<number>;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => ({ opacity: Math.min(1, progress.value * 1.5) }));
  return (
    <Animated.View style={[styles.deleteAction, { backgroundColor: colors.danger }, style]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.deleteBtn}
      >
        <MaterialCommunityIcons name="trash-can-outline" size={26} color="#FFFFFF" />
      </Pressable>
    </Animated.View>
  );
}

export default function ScheduleScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const now = useNow(30_000);
  const { deviceId, role } = useSelectedDevice();
  const isOwner = role === 'owner';
  const { schedules, setEnabled, remove } = useSchedules(deviceId);
  const { state } = useDeviceState(deviceId);
  const [toDelete, setToDelete] = useState<Schedule | null>(null);

  const sorted = schedules.filter((s) => s.type === 'fill').sort((a, b) => sortKey(a) - sortKey(b));
  const atLimit = schedules.length >= LIMITS.schedulesMax;
  const next = nextFill(t, schedules, now);
  const { day, minute } = istParts(now);
  const violet = colors.section.schedule;
  const todayTimes = sorted
    .filter((s) => s.enabled && s.time && s.days.includes(day))
    .map((s) => s.time as string);

  const add = () => {
    if (atLimit) showToast(t('schedule.limitReached'), 'error');
    else router.push('/schedule-edit');
  };

  const toggle = async (s: Schedule, v: boolean) => {
    try {
      await setEnabled(s, v);
    } catch (e) {
      // e.g. switching on a fill less than 30 minutes from another one
      const msg = e instanceof ServiceError && e.fields ? Object.values(e.fields)[0] : undefined;
      showToast(msg ? t(msg) : t('errors.unknown'), 'error');
    }
  };

  // Does the controller hold these schedules? (fw 1.7.0+ reports the key of the ones it has)
  type Sync = 'saved' | 'sending' | 'offline' | 'oldFirmware';
  const sync: Sync | null = (() => {
    if (!deviceId || !state) return null;
    const key = schedulesKey(schedules);
    if (schedules.length === 0 && (state.schedulesKey ?? '0:0') === key) return null;
    if (state.fw && compareVersions(state.fw, SCHEDULES_MIN_FW) < 0) return 'oldFirmware';
    if (state.schedulesKey === key) return 'saved';
    return isOffline(state, now) ? 'offline' : 'sending';
  })();
  // A due fill waiting for the rest time, the power-restore delay or the sensor (fw 1.8.0+)
  const waiting = (() => {
    const w = state?.scheduleWait;
    if (!w || !state || isOffline(state, now)) return null;
    const s = schedules.find((x) => x.id === w.scheduleId);
    const until =
      w.reason === 'resting' && state.restEndsAt && state.restEndsAt > now
        ? ` · ${t('schedule.startsAbout', { time: formatTimeIst(state.restEndsAt) })}`
        : '';
    return (
      t('schedule.waiting', {
        time: s?.time ? hhmmTo12h(s.time) : '',
        reason: t(`reason.${w.reason}`),
      }) + until
    );
  })();
  const syncLook = {
    saved: { icon: 'check-circle' as const, color: colors.success },
    sending: { icon: 'progress-upload' as const, color: colors.textMuted },
    offline: { icon: 'wifi-off' as const, color: colors.warning },
    oldFirmware: { icon: 'update' as const, color: colors.warning },
  };

  const confirmDelete = async () => {
    const s = toDelete;
    setToDelete(null);
    if (!s) return;
    try {
      await remove(s.id);
    } catch {
      showToast(t('errors.unknown'), 'error');
    }
  };

  return (
    <Screen
      header={
        <TabHeader
          title={t('schedule.title')}
          sub={next ? t('schedule.nextSub', { time: next.time, when: next.when }) : undefined}
          right={
            deviceId && isOwner ? (
              <HeaderButton icon="plus" label={t('schedule.add')} onPress={add} filled={violet} />
            ) : undefined
          }
        />
      }
    >
      {sorted.length === 0 ? (
        <GlassCard style={styles.emptyCard} enter={0}>
          <View style={styles.centerSelf}>
            <IconTile
              name="calendar-clock"
              size={64}
              color={violet}
              bg={colors.sectionSoft.schedule}
            />
          </View>
          <Text style={[typography.body, styles.centerText, { color: colors.textMuted }]}>
            {t('schedule.empty')}
          </Text>
          {isOwner && (
            <AppButton
              icon="water"
              label={t('schedule.addFill')}
              onPress={add}
              disabled={!deviceId}
              style={styles.stretch}
            />
          )}
        </GlassCard>
      ) : (
        <GlassCard enter={0}>
          <Text style={[typography.heading, { color: colors.text }]}>
            {t('schedule.nextFillLabel')}
          </Text>
          <Text style={[typography.display, { color: colors.text }]} numberOfLines={1}>
            {next ? next.time : t('schedule.noFill')}
          </Text>
          {next && (
            <Text style={[typography.bodyStrong, { color: violet }]}>
              {next.dayOffset === 0
                ? next.when
                : `${next.when} · ${t('schedule.inHours', { h: Math.floor(next.inMin / 60), m: next.inMin % 60 })}`}
            </Text>
          )}
          <DayStrip times={todayTimes} nowMinute={minute} color={violet} />
        </GlassCard>
      )}

      {sync && (
        <View
          style={styles.sync}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={t(`schedule.sync.${sync}`, { fw: SCHEDULES_MIN_FW })}
        >
          <MaterialCommunityIcons
            name={syncLook[sync].icon}
            size={18}
            color={syncLook[sync].color}
          />
          <Text style={[typography.caption, styles.flex, { color: syncLook[sync].color }]}>
            {t(`schedule.sync.${sync}`, { fw: SCHEDULES_MIN_FW })}
          </Text>
        </View>
      )}

      {waiting && (
        <View style={styles.sync} accessible accessibilityLiveRegion="polite">
          <MaterialCommunityIcons name="timer-sand" size={18} color={colors.warning} />
          <Text style={[typography.caption, styles.flex, { color: colors.warning }]}>
            {waiting}
          </Text>
        </View>
      )}

      {sorted.length > 0 && (
        <View style={styles.listHead}>
          <Text style={[typography.heading, styles.flex, { color: colors.text }]}>
            {t('schedule.fillTimes')}
          </Text>
          <Text style={[typography.caption, { color: colors.textMuted }]}>
            {t('schedule.countOf', { n: sorted.length, max: LIMITS.schedulesMax })}
          </Text>
        </View>
      )}

      {sorted.map((s, idx) => {
        const summary = scheduleSummary(t, s);
        const card = (
          <GlassCard style={styles.item} enter={idx + 1}>
            <View style={styles.flex}>
              <Text
                style={[
                  typography.title,
                  { color: s.enabled ? colors.text : colors.textMuted },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {hhmmTo12h(s.time ?? '00:00')}
              </Text>
              <View style={styles.days} accessible accessibilityLabel={daysSummary(t, s.days)}>
                {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                  const on = s.days.includes(d);
                  return (
                    <View
                      key={d}
                      style={[
                        styles.dayDot,
                        {
                          backgroundColor: on ? colors.sectionSoft.schedule : colors.surfaceAlt,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          { color: on && s.enabled ? violet : colors.textMuted },
                        ]}
                      >
                        {dayCompact(t, d)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
            {isOwner ? (
              <AppSwitch
                value={s.enabled}
                onValueChange={(v) => void toggle(s, v)}
                label={t('schedule.toggleA11y', { summary })}
              />
            ) : (
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {s.enabled ? t('common.on') : t('common.off')}
              </Text>
            )}
          </GlassCard>
        );
        if (!isOwner) return <View key={s.id}>{card}</View>;
        return (
          <Swipeable
            key={s.id}
            friction={2}
            rightThreshold={60}
            containerStyle={styles.swipe}
            renderRightActions={(progress, _t, methods) => (
              <DeleteAction
                progress={progress}
                label={t('common.delete')}
                onPress={() => {
                  methods.close();
                  setToDelete(s);
                }}
              />
            )}
          >
            <Pressable
              onPress={() => router.push({ pathname: '/schedule-edit', params: { id: s.id } })}
              accessibilityRole="button"
              accessibilityLabel={summary}
              accessibilityHint={t('schedule.swipeHint')}
            >
              {card}
            </Pressable>
          </Swipeable>
        );
      })}

      <ConfirmSheet
        visible={toDelete != null}
        title={t('schedule.deleteTitle')}
        message={
          toDelete ? t('schedule.deleteConfirm', { summary: scheduleSummary(t, toDelete) }) : ''
        }
        confirmLabel={t('common.delete')}
        variant="danger"
        onCancel={() => setToDelete(null)}
        onConfirm={() => void confirmDelete()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  emptyCard: { gap: 12, alignItems: 'stretch', paddingVertical: 24 },
  centerSelf: { alignSelf: 'center' },
  centerText: { textAlign: 'center' },
  stretch: { alignSelf: 'stretch' },
  sync: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 },
  listHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, marginTop: 4 },
  swipe: { overflow: 'visible' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6 },
  dayDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: { fontSize: 10, ...font('700') },
  deleteBtn: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  deleteAction: {
    width: 84,
    marginLeft: 10,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
