// Usage: water used in litres and what the pump's electricity costs, for the last 7 or 30 days,
// compared with the period before. Worked out from the pump runs (src/lib/usage.ts).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ElectricityForm } from '@/components/ElectricityForm';
import { Screen, SubHeader } from '@/components/Screen';
import { UsageBars } from '@/components/UsageBars';
import { GlassCard } from '@/components/liquid/GlassCard';
import { IconTile, Muted, Pill, Segmented } from '@/components/ui';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useEventsSince } from '@/hooks/useEventsSince';
import { useNow } from '@/hooks/useNow';
import { dayCompact, dayShort } from '@/lib/scheduleText';
import { addDays, formatDayIst, istParts, istStartOfDay } from '@/lib/time';
import {
  PUMP_PRESETS,
  costRupees,
  formatLitres,
  formatPrice,
  formatRupees,
  formatUnits,
  usagePeriod,
} from '@/lib/usage';
import { useTheme } from '@/theme';

type Period = 'week' | 'month';
type Metric = 'water' | 'cost';
const DAYS: Record<Period, number> = { week: 7, month: 30 };
/** Two months: this month and the one before, for the comparison. */
const LOAD_DAYS = 61;

export default function UsageScreen() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const { colors, typography } = useTheme();
  const now = useNow(60_000);
  const { deviceId, info, role } = useSelectedDevice();
  const isOwner = role === 'owner';
  const since = addDays(istStartOfDay(now), -LOAD_DAYS);
  const { events, loading } = useEventsSince(deviceId, since);
  const [period, setPeriod] = useState<Period>('week');
  const [metric, setMetric] = useState<Metric>('water');
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const pump = useMemo(
    () => ({ pumpWatts: info?.pumpWatts ?? null, pricePaise: info?.pricePaise ?? null }),
    [info?.pumpWatts, info?.pricePaise],
  );
  const hasCost = !!pump.pumpWatts && pump.pricePaise != null;
  const { days, summary } = useMemo(
    () =>
      usagePeriod(events, now, DAYS[period], info?.tankLitres ?? 0, {
        pumpWatts: info?.pumpWatts ?? null,
        pricePaise: info?.pricePaise ?? null,
      }),
    [events, now, period, info?.tankLitres, info?.pumpWatts, info?.pricePaise],
  );
  const showCost = hasCost && metric === 'cost';
  const todayKey = istParts(now).dateKey;
  // the day picked on the chart; at first the latest day the pump ran (today is often empty)
  const latestRun = [...days].reverse().find((d) => d.fills > 0);
  const selected =
    days.find((d) => d.dateKey === picked) ?? latestRun ?? days[days.length - 1] ?? null;

  const runTime = (sec: number) => {
    const minutes = Math.round(sec / 60);
    return minutes >= 60
      ? t('time.durHourMin', { h: Math.floor(minutes / 60), m: minutes % 60 })
      : t('time.durMin', { n: minutes });
  };
  const dayCost = (runSec: number) => formatRupees(costRupees(runSec, pump) ?? 0);
  const bars = useMemo(() => {
    const weekday = (dayStart: number) =>
      (language === 'en' ? dayShort : dayCompact)(t, istParts(dayStart).day);
    return days.map((d, i) => {
      const value = showCost ? (costRupees(d.runSec, pump) ?? 0) : d.litres;
      const label =
        period === 'week'
          ? d.dateKey === todayKey
            ? t('history.todayShort')
            : weekday(d.dayStart)
          : (days.length - 1 - i) % 5 === 0
            ? String(Number(d.dateKey.slice(-2)))
            : '';
      return {
        key: d.dateKey,
        label,
        value,
        a11y: t('usage.a11yBar', {
          day: formatDayIst(d.dayStart, language),
          value: showCost ? formatRupees(value) : formatLitres(value),
        }),
      };
    });
  }, [days, showCost, pump, period, todayKey, t, language]);

  const change = summary.changePct;
  const changeKey = period === 'week' ? 'Week' : 'Month';
  const changeText =
    change == null
      ? null
      : change === 0
        ? t(`usage.same${changeKey}`)
        : t(`usage.${change < 0 ? 'less' : 'more'}${changeKey}`, { n: Math.abs(change) });

  const preset = PUMP_PRESETS.find((p) => p.watts === pump.pumpWatts);
  const pumpName = pump.pumpWatts
    ? preset
      ? `${preset.hp} HP (${pump.pumpWatts} W)`
      : `${pump.pumpWatts} W`
    : '';

  return (
    <Screen header={<SubHeader title={t('usage.title')} />}>
      <Segmented<Period>
        label={t('usage.period')}
        value={period}
        onChange={(p) => {
          setPeriod(p);
          setPicked(null);
        }}
        options={[
          { value: 'week', label: t('usage.week') },
          { value: 'month', label: t('usage.month') },
        ]}
      />

      <GlassCard enter={0} style={styles.gap}>
        <Text style={[typography.caption, { color: colors.textMuted }]}>
          {t(period === 'week' ? 'usage.waterWeek' : 'usage.waterMonth')}
        </Text>
        <View style={styles.heroRow}>
          <MaterialCommunityIcons name="water" size={34} color={colors.primary} />
          <Text
            style={[typography.number, { color: colors.text }]}
            accessibilityLabel={`${t('usage.title')}: ${formatLitres(summary.litres)}`}
          >
            {loading ? t('common.dash') : formatLitres(summary.litres)}
          </Text>
        </View>
        {changeText && (
          <View style={styles.pillRow}>
            <Pill
              icon={change! <= 0 ? 'trending-down' : 'trending-up'}
              label={changeText}
              color={change! <= 0 ? colors.success : colors.warning}
              bg={change! <= 0 ? colors.successSoft : colors.warningSoft}
            />
          </View>
        )}
        <View style={styles.stats}>
          <Stat label={t('usage.perDay')} value={formatLitres(summary.avgLitresPerDay)} />
          <Stat label={t('usage.fills')} value={String(summary.fills)} />
          <Stat label={t('usage.pumpTime')} value={runTime(summary.runSec)} />
        </View>
      </GlassCard>

      <GlassCard enter={1} style={styles.gap}>
        {hasCost && (
          <Segmented<Metric>
            label={t('usage.chart')}
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'water', label: t('usage.water'), icon: 'water-outline' },
              { value: 'cost', label: t('usage.cost'), icon: 'lightning-bolt-outline' },
            ]}
          />
        )}
        <UsageBars
          bars={bars}
          selected={selected?.dateKey ?? null}
          onSelect={setPicked}
          color={showCost ? colors.warning : colors.primary}
        />
        {selected && (
          <Text style={[typography.caption, styles.center, { color: colors.text }]}>
            {[
              formatDayIst(selected.dayStart, language),
              formatLitres(selected.litres),
              t('usage.pumpFor', { time: runTime(selected.runSec) }),
              hasCost ? dayCost(selected.runSec) : null,
            ]
              .filter(Boolean)
              .join('  ·  ')}
          </Text>
        )}
        {!loading && summary.fills === 0 && (
          <Muted style={styles.center}>{t('usage.noData')}</Muted>
        )}
      </GlassCard>

      {deviceId && info && (hasCost || isOwner) && (
        <GlassCard enter={2} style={styles.gap}>
          <View style={styles.elecHead}>
            <IconTile
              name="lightning-bolt"
              color={colors.warning}
              bg={colors.warningSoft}
              size={40}
            />
            <View style={styles.flex}>
              <Text style={[typography.bodyStrong, { color: colors.text }]}>
                {hasCost && summary.kwh != null && summary.rupees != null
                  ? t('usage.costLine', {
                      units: formatUnits(summary.kwh),
                      cost: formatRupees(summary.rupees),
                    })
                  : t('usage.setupTitle')}
              </Text>
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {hasCost
                  ? t('usage.pumpLine', {
                      pump: pumpName,
                      price: formatPrice(pump.pricePaise ?? 0),
                    })
                  : t('usage.setupBody')}
              </Text>
            </View>
            {hasCost && isOwner && (
              <Pressable
                onPress={() => setEditing((e) => !e)}
                accessibilityRole="button"
                accessibilityLabel={t('usage.change')}
                hitSlop={10}
              >
                <Text style={[typography.bodyStrong, { color: colors.primary }]}>
                  {editing ? t('common.close') : t('usage.change')}
                </Text>
              </Pressable>
            )}
          </View>
          {isOwner && (!hasCost || editing) && (
            <ElectricityForm deviceId={deviceId} info={info} onSaved={() => setEditing(false)} />
          )}
        </GlassCard>
      )}

      <Muted style={styles.center}>{t('usage.note')}</Muted>
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const { colors, typography } = useTheme();
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={[typography.small, { color: colors.textMuted }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[typography.bodyStrong, { color: colors.text }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pillRow: { flexDirection: 'row' },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, gap: 2 },
  center: { textAlign: 'center' },
  elecHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
