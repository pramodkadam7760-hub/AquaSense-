// History — spec 7.5 (Y1 chart, Y2 event list, Y3 summary), "1 + 2 Mix" (Blom "Water Analytics"):
// the level now, round date bubbles for the last 7 days, that day's level chart, then its fills and
// alerts. The page fades from grey into water blue.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { DateBubbles } from '@/components/DateBubbles';
import { EventRow, FillRow } from '@/components/EventRow';
import { LevelChart } from '@/components/LevelChart';
import { Screen, TabHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { IconTile, Muted, Pill, Segmented } from '@/components/ui';
import { useDeviceConfig } from '@/hooks/useDeviceConfig';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useEventsSince } from '@/hooks/useEventsSince';
import { useLevelLog } from '@/hooks/useLevelLog';
import { useNow } from '@/hooks/useNow';
import { useSceneActive } from '@/hooks/useSceneActive';
import { DEFAULT_CONFIG } from '@/lib/defaults';
import {
  groupItemsByDay,
  historyItems,
  levelPointsForDay,
  runMinutesByDay,
  weekSummary,
} from '@/lib/history';
import { levelBand } from '@/lib/level';
import { dayCompact, dayShort } from '@/lib/scheduleText';
import { addDays, formatDateTimeIst, formatDayIst, istParts, istStartOfDay } from '@/lib/time';
import { formatLitres, formatRupees, usagePeriod } from '@/lib/usage';
import { deviceService, errorCode } from '@/services';
import { showToast } from '@/store/toastStore';
import { font, useTheme } from '@/theme';

type Filter = 'all' | 'fills' | 'alerts';

export default function HistoryScreen() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const runTime = (minutes: number) =>
    minutes >= 60
      ? t('time.durHourMin', { h: Math.floor(minutes / 60), m: minutes % 60 })
      : t('time.durMin', { n: minutes });
  const { colors, typography } = useTheme();
  const sceneActive = useSceneActive();
  const now = useNow(60_000, sceneActive);
  const { deviceId, info, role } = useSelectedDevice();
  const { state } = useDeviceState(deviceId);
  const { config } = useDeviceConfig(deviceId);
  // Load 14 days so the 7-day strip and 7-day-vs-previous-7-day usage card never get clipped by
  // a 200-event cap and always agree with UsageScreen.
  const todayStart = istStartOfDay(now);
  const { events } = useEventsSince(deviceId, addDays(todayStart, -14));
  // Share the exact same `/levels` key as HomeScreen (1 listener total).
  const levelLog = useLevelLog(deviceId, istParts(addDays(todayStart, -8)).dateKey);
  const todayKey = istParts(now).dateKey;
  const [selectedDay, setSelectedDay] = useState<string>(todayKey);
  const prevTodayRef = useRef(todayKey);
  useEffect(() => {
    if (prevTodayRef.current !== todayKey) {
      if (selectedDay === prevTodayRef.current) setSelectedDay(todayKey);
      prevTodayRef.current = todayKey;
    }
  }, [todayKey, selectedDay]);
  const [filter, setFilter] = useState<Filter>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const onClear = async () => {
    setConfirmClear(false);
    if (clearing) return;
    setClearing(true);
    try {
      if (deviceId) await deviceService.clearEvents(deviceId);
      showToast(t('history.clearDone'), 'success');
    } catch (e) {
      showToast(t(`errors.${errorCode(e)}`), 'error');
    } finally {
      setClearing(false);
    }
  };

  const days = useMemo(() => runMinutesByDay(events, now), [events, now]);
  const summary = useMemo(() => weekSummary(events, now), [events, now]);
  const items = useMemo(() => historyItems(events), [events]);
  const day = days.find((d) => d.dateKey === selectedDay) ?? days[days.length - 1];
  const level = state?.levelPct ?? null;
  const points = useMemo(
    () => (day ? levelPointsForDay(events, day.dayStart, now, level, levelLog[day.dateKey]) : []),
    [events, day, now, level, levelLog],
  );
  const groups = useMemo(() => {
    const shown = items.filter((i) =>
      filter === 'all' ? true : filter === 'fills' ? i.kind === 'fill' : i.kind === 'alert',
    );
    return groupItemsByDay(shown).filter((g) => g.dateKey === day?.dateKey);
  }, [items, filter, day]);

  // "Water & electricity this week" (the latest events cover a week; Usage loads 60 days)
  const usage = useMemo(
    () =>
      usagePeriod(events, now, 7, info?.tankLitres ?? 0, {
        pumpWatts: info?.pumpWatts ?? null,
        pricePaise: info?.pricePaise ?? null,
      }).summary,
    [events, now, info?.tankLitres, info?.pumpWatts, info?.pricePaise],
  );
  const usageValue = [
    formatLitres(usage.litres),
    usage.rupees != null ? formatRupees(usage.rupees) : null,
  ]
    .filter(Boolean)
    .join('  ·  ');

  const startPct = config?.startPct ?? DEFAULT_CONFIG.startPct;
  const stopPct = config?.stopPct ?? DEFAULT_CONFIG.stopPct;
  const low = level != null && levelBand(level, startPct, stopPct) === 'low';

  return (
    <Screen water header={<TabHeader title={t('history.title')} />}>
      <GlassCard frost radius={30} style={styles.levelCard} enter={0}>
        <View
          style={styles.flex}
          accessible
          accessibilityLabel={`${t('home.waterLevel')}: ${level == null ? t('band.unknown') : `${Math.round(level)}%`}`}
        >
          <View style={styles.bigRow}>
            <Text style={[typography.number, { color: colors.text }]}>
              {level == null ? t('common.dash') : Math.round(level)}
            </Text>
            <Text style={[typography.body, styles.sup, { color: colors.textMuted }]}>%</Text>
          </View>
          <Text style={[typography.caption, { color: colors.textMuted }]}>
            {formatDateTimeIst(now, language)}
          </Text>
        </View>
        {level != null && (
          <Pill
            label={low ? t('band.low') : t('history.normal')}
            color={colors.primaryText}
            bg={low ? colors.refillLine : colors.primary}
          />
        )}
      </GlassCard>

      <DateBubbles
        days={days.map((d) => ({
          key: d.dateKey,
          date: String(Number(d.dateKey.slice(-2))),
          weekday:
            d.dateKey === todayKey
              ? t('history.todayShort')
              : (language === 'en' ? dayShort : dayCompact)(t, istParts(d.dayStart).day),
          a11y: t('history.chartA11y', { day: formatDayIst(d.dayStart, language), min: d.runMin }),
        }))}
        selected={day?.dateKey ?? todayKey}
        onSelect={setSelectedDay}
      />

      {day && (
        <Text style={[typography.caption, styles.dayLine, { color: colors.text }]}>
          {t('history.dayLine', { min: runTime(day.runMin), n: day.fills })}
        </Text>
      )}

      {day && (
        <LevelChart
          points={points}
          dayStart={day.dayStart}
          emptyText={t('history.noLevelData')}
          a11yLabel={t('history.levelChartA11y', {
            day: formatDayIst(day.dayStart, language),
            n: points.length,
          })}
        />
      )}

      <GlassCard frost radius={24} style={styles.week} enter={1}>
        <Text style={[typography.caption, { color: colors.textMuted }]}>
          {t('history.thisWeek')}
        </Text>
        <Text style={[typography.bodyStrong, { color: colors.text }]}>
          {runTime(summary.totalRunMin)}
        </Text>
        <Text style={[typography.caption, { color: colors.textMuted }]}>
          {t('history.weekLine', { n: summary.fills, avg: summary.avgRunMin })}
        </Text>
      </GlassCard>

      {info && (
        <Pressable
          onPress={() => router.push('/usage')}
          accessibilityRole="button"
          accessibilityLabel={`${t('usage.historyCard')}: ${usageValue}`}
        >
          {({ pressed }) => (
            <GlassCard
              frost
              radius={24}
              style={[styles.usage, pressed && styles.pressed]}
              enter={2}
            >
              <IconTile name="water-check-outline" color="#FFFFFF" bg={colors.primary} size={40} />
              <View style={styles.flex}>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {t('usage.historyCard')}
                </Text>
                <Text style={[typography.bodyStrong, { color: colors.text }]} numberOfLines={1}>
                  {usageValue}
                </Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={22} color={colors.textMuted} />
            </GlassCard>
          )}
        </Pressable>
      )}

      <Segmented<Filter>
        label={t('history.filter')}
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: t('history.filterAll') },
          { value: 'fills', label: t('history.filterFills'), icon: 'water' },
          { value: 'alerts', label: t('history.filterAlerts'), icon: 'bell-outline' },
        ]}
      />

      {deviceId && role === 'owner' && events.length > 0 && (
        <View style={styles.clearRow}>
          <Pressable
            onPress={() => !clearing && setConfirmClear(true)}
            disabled={clearing}
            accessibilityRole="button"
            accessibilityLabel={t('history.clear')}
            style={({ pressed }) => [
              styles.clearBtn,
              {
                backgroundColor: colors.dangerSoft,
                opacity: clearing ? 0.5 : pressed ? 0.75 : 1,
              },
            ]}
          >
            <MaterialCommunityIcons name="trash-can-outline" size={18} color={colors.danger} />
            <Text style={[typography.bodyStrong, { color: colors.danger }]}>
              {t('history.clear')}
            </Text>
          </Pressable>
        </View>
      )}

      {groups.length === 0 ? (
        <GlassCard style={styles.emptyCard}>
          <Muted>{filter === 'alerts' ? t('history.noAlerts') : t('history.emptyDay')}</Muted>
        </GlassCard>
      ) : (
        groups.map((g) => (
          <View key={g.dateKey}>
            <GlassCard style={styles.list}>
              {g.items.map((item, i) => {
                const divider = i < g.items.length - 1;
                return item.kind === 'fill' ? (
                  <FillRow key={item.id} item={item} divider={divider} />
                ) : (
                  <EventRow key={item.id} event={item.event} divider={divider} />
                );
              })}
            </GlassCard>
          </View>
        ))
      )}

      <ConfirmSheet
        visible={confirmClear}
        title={t('history.clearTitle')}
        message={t('history.clearBody')}
        confirmLabel={t('history.clearConfirm')}
        variant="danger"
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => void onClear()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  levelCard: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20 },
  bigRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 2 },
  sup: { marginTop: 4, ...font('500') },
  dayLine: { textAlign: 'center', marginTop: -4 },
  week: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  usage: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  pressed: { opacity: 0.7 },
  clearRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 24,
  },
  emptyCard: { alignItems: 'center', paddingVertical: 24 },
  list: { paddingVertical: 4 },
});
