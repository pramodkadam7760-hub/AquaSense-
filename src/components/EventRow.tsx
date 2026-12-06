// Y2: history rows — one row per fill (start → stop, level rise, run time) and one per alert.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { TFunction } from 'i18next';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { formatDuration } from '@/lib/format';
import type { FillItem } from '@/lib/history';
import { formatTimeIst } from '@/lib/time';
import { font, useTheme, type Palette } from '@/theme';
import type { DeviceEvent, StartReason, StopReason } from '@/types/aquasense';
import type { IconName } from './ui';

export function eventText(t: TFunction, e: DeviceEvent): string {
  const time = formatTimeIst(e.at);
  const hasLevel = e.levelPct != null;
  switch (e.type) {
    case 'motor_on':
      return t(hasLevel ? 'history.event.motor_on' : 'history.event.motor_on_noLevel', {
        time,
        reason: t(`startReason.${e.startReason ?? 'manual_app'}`),
        level: e.levelPct,
      });
    case 'motor_off':
      return t(hasLevel ? 'history.event.motor_off' : 'history.event.motor_off_noLevel', {
        time,
        reason: t(`stopReason.${e.stopReason ?? 'none'}`),
        level: e.levelPct,
        ran: formatDuration(t, e.ranSec ?? 0),
      });
    case 'fault_raised':
    case 'fault_cleared':
      return t(`history.event.${e.type}`, { time, fault: t(`fault.short.${e.fault ?? 'none'}`) });
    case 'schedule_skipped':
      return t('history.event.schedule_skipped', {
        time,
        reason: t(`reason.${e.skipReason ?? 'fault'}`),
      });
    case 'node_battery_low':
      return t('history.event.node_battery_low', {
        time,
        volts: ((e.battMv ?? 0) / 1000).toFixed(2),
      });
    case 'firmware_updated':
      return t('history.event.firmware_updated', { time, fw: e.fw ?? '' });
    case 'firmware_rollback':
      return t('history.event.firmware_rollback', { time, fw: e.fw ?? '' });
    case 'leak_suspected':
      return t('history.event.leak_suspected', { time, n: e.dropPct ?? 0 });
    case 'pump_slow':
      return t('history.event.pump_slow', { time, n: e.slowerPct ?? 0 });
    default:
      return t(`history.event.${e.type}`, { time });
  }
}

/** Short one-line title for the list ("Tank full", "Scheduled fill"). */
export function eventTitle(t: TFunction, e: DeviceEvent): string {
  switch (e.type) {
    case 'motor_on':
      return t(`history.short.motor_on.${e.startReason ?? 'manual_app'}`);
    case 'motor_off':
      return t(`history.short.motor_off.${e.stopReason ?? 'none'}`);
    default:
      return t(`history.short.${e.type}`, { n: e.dropPct ?? e.slowerPct ?? 0 });
  }
}

function eventIcon(e: DeviceEvent, c: Palette): { icon: IconName; bg: string } {
  switch (e.type) {
    case 'motor_on':
      return {
        icon: e.startReason === 'schedule' ? 'calendar-clock' : 'water-pump',
        bg: c.primary,
      };
    case 'motor_off':
      return e.stopReason === 'tank_full'
        ? { icon: 'check', bg: c.success }
        : { icon: 'pump-off', bg: c.offline };
    case 'fault_raised':
      return { icon: 'alert-octagon', bg: c.danger };
    case 'fault_cleared':
      return { icon: 'check-circle-outline', bg: c.success };
    case 'schedule_skipped':
      return { icon: 'calendar-remove', bg: c.warning };
    case 'node_battery_low':
      return { icon: 'battery-alert-variant-outline', bg: c.warning };
    case 'node_offline':
      return { icon: 'access-point-off', bg: c.offline };
    case 'node_online':
      return { icon: 'access-point', bg: c.success };
    case 'device_boot':
      return { icon: 'power', bg: c.primary };
    case 'firmware_updated':
      return { icon: 'update', bg: c.primary };
    case 'firmware_rollback':
      return { icon: 'backup-restore', bg: c.danger };
    case 'leak_suspected':
      return { icon: 'water-alert', bg: c.danger };
    case 'pump_slow':
      return { icon: 'speedometer-slow', bg: c.warning };
  }
}

export function EventRow({ event, divider = true }: { event: DeviceEvent; divider?: boolean }) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const { icon, bg } = eventIcon(event, colors);
  const when =
    event.type === 'motor_off' && event.ranSec
      ? `${formatTimeIst(event.at)} · ${formatDuration(t, event.ranSec)}`
      : formatTimeIst(event.at);
  return (
    <View
      style={[
        styles.row,
        divider && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}
      accessible
      accessibilityLabel={eventText(t, event)}
    >
      <View style={[styles.icon, { backgroundColor: bg }]}>
        <MaterialCommunityIcons name={icon} size={18} color="#FFFFFF" />
      </View>
      <Text style={[typography.body, styles.text, { color: colors.text }]} numberOfLines={1}>
        {eventTitle(t, event)}
      </Text>
      <Text style={[typography.caption, { color: colors.textMuted }]}>{when}</Text>
    </View>
  );
}

const FILL_ICON: Record<StartReason | 'unknown', IconName> = {
  schedule: 'calendar-clock',
  level_low: 'autorenew',
  manual_app: 'cellphone',
  manual_local: 'gesture-tap-button',
  unknown: 'water-pump',
};
/** Scheduled fills violet (Schedule's colour), auto refills teal, the rest brand aqua. */
const fillTint = (reason: StartReason | 'unknown', c: Palette) =>
  reason === 'schedule'
    ? c.section.schedule
    : reason === 'level_low'
      ? c.section.history
      : c.primary;

const NORMAL_STOPS: readonly StopReason[] = ['tank_full', 'manual', 'none'];

/** One fill: what started it, the level rise as a little bar, when, and how long. */
export function FillRow({ item, divider = true }: { item: FillItem; divider?: boolean }) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const reason = item.startReason ?? 'unknown';
  const running = item.endAt == null;
  const abnormal = item.stopReason != null && !NORMAL_STOPS.includes(item.stopReason);
  const from = item.fromPct != null ? Math.round(item.fromPct) : null;
  const to = item.toPct != null ? Math.round(item.toPct) : null;
  const levels =
    from != null && to != null
      ? `${from}% → ${to}%`
      : from != null
        ? `${from}% →`
        : to != null
          ? `→ ${to}%`
          : '';
  const title = t(`history.fill.${reason}`);
  const time = formatTimeIst(item.startAt);
  const duration = item.ranSec != null ? formatDuration(t, item.ranSec) : '';
  const stopped = abnormal ? t(`history.short.motor_off.${item.stopReason ?? 'none'}`) : '';

  return (
    <View
      style={[
        styles.row,
        styles.fillRow,
        divider && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}
      accessible
      accessibilityLabel={[title, time, levels, running ? t('history.running') : duration, stopped]
        .filter(Boolean)
        .join(', ')}
    >
      <View style={[styles.icon, { backgroundColor: fillTint(reason, colors) }]}>
        <MaterialCommunityIcons name={FILL_ICON[reason]} size={18} color="#FFFFFF" />
      </View>
      <View style={styles.middle}>
        <Text style={[typography.bodyStrong, { color: colors.text }]} numberOfLines={1}>
          {title}
        </Text>
        {from != null && to != null && (
          <View style={[styles.track, { backgroundColor: colors.surfaceAlt }]}>
            <LinearGradient
              colors={abnormal ? [colors.warning, colors.warning] : colors.primaryGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[
                styles.rise,
                {
                  left: `${Math.min(from, to)}%`,
                  width: `${Math.max(2, Math.abs(to - from))}%`,
                },
              ]}
            />
          </View>
        )}
        <Text
          style={[typography.caption, { color: abnormal ? colors.warning : colors.textMuted }]}
          numberOfLines={1}
        >
          {[levels, stopped].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={styles.right}>
        <Text style={[typography.caption, styles.bold, { color: colors.text }]}>{time}</Text>
        {running ? (
          <Text style={[typography.caption, styles.bold, { color: colors.primary }]}>
            {t('history.running')}
          </Text>
        ) : (
          <Text style={[typography.caption, { color: colors.textMuted }]}>{duration}</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fillRow: { alignItems: 'flex-start', paddingVertical: 10 },
  middle: { flex: 1, minWidth: 0, gap: 6 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  rise: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3 },
  right: { alignItems: 'flex-end', gap: 4 },
  bold: { ...font('700') },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingVertical: 6 },
  icon: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1 },
});
