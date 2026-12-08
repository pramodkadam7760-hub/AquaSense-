// Tank screen ("1 + 2 Mix", Blom style) — opened from the Home tank panel: the big flat tank,
// frosted tiles (level, pump, next fill, auto refill, Wi-Fi, stop/refill levels) and the pump button.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FaultBanner } from '@/components/FaultBanner';
import { FlatTank } from '@/components/FlatTank';
import { MotorButton } from '@/components/MotorButton';
import { OfflineBanner, SensorOfflineBanner } from '@/components/OfflineBanner';
import { SkyScene } from '@/components/SkyScene';
import { HeaderButton, Screen } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { AppSwitch, type IconName } from '@/components/ui';
import { useDeviceConfig } from '@/hooks/useDeviceConfig';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useNow, useTimestampExpired } from '@/hooks/useNow';
import { useSceneActive } from '@/hooks/useSceneActive';
import { useSchedules } from '@/hooks/useSchedules';
import { DEFAULT_CONFIG } from '@/lib/defaults';
import { OFFLINE_AFTER_MS, levelBand, litres, wifiBars } from '@/lib/level';
import { nextFill } from '@/lib/scheduleText';
import { showToast } from '@/store/toastStore';
import { font, useTheme } from '@/theme';

/** Sky strip above the big tank where the sun / moon travels (the tank starts below it). */
const SKY_H = 80;
/** Sun radius + its rays. */
const SUN_REACH = 11 + 8;

function Tile({
  label,
  icon,
  children,
  onPress,
  blue,
  style,
  a11y,
  enter,
}: {
  enter?: number;
  label: string;
  icon: IconName;
  children: ReactNode;
  onPress?: () => void;
  /** Blue gradient tile (pump running). */
  blue?: boolean;
  style?: object;
  a11y?: string;
}) {
  const { colors, typography } = useTheme();
  const ink = blue ? colors.textOnBlue : colors.textMuted;
  const body = (
    <GlassCard frost={!blue} radius={28} style={[styles.tile, style]} enter={enter}>
      {blue && (
        <LinearGradient
          colors={colors.primaryGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, styles.tileBg]}
        />
      )}
      <View style={styles.tileHead}>
        <Text style={[typography.body, styles.flex, { color: ink }]} numberOfLines={1}>
          {label}
        </Text>
        <View
          style={[
            styles.tileIcon,
            { backgroundColor: blue ? 'rgba(255,255,255,0.25)' : colors.surface },
          ]}
        >
          <MaterialCommunityIcons
            name={icon}
            size={20}
            color={blue ? colors.textOnBlue : colors.text}
          />
        </View>
      </View>
      {children}
    </GlassCard>
  );
  if (!onPress) {
    return (
      <View style={styles.flex} accessible accessibilityLabel={a11y}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={({ pressed }) => [styles.flex, { opacity: pressed ? 0.85 : 1 }]}
    >
      {body}
    </Pressable>
  );
}

export default function TankScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const sceneActive = useSceneActive();
  const now = useNow(60_000, sceneActive);
  const [skySize, setSkySize] = useState({ w: 0, h: 0 });
  const { deviceId, info, role } = useSelectedDevice();
  const { state } = useDeviceState(deviceId);
  const { config, save } = useDeviceConfig(deviceId);
  const { schedules } = useSchedules(deviceId);

  const offline = useTimestampExpired(state?.updatedAt ?? null, OFFLINE_AFTER_MS);
  const fault = state?.fault ?? 'none';
  const level = state?.levelPct ?? null;
  const motorOn = !!state?.motorOn && !offline;
  const startPct = config?.startPct ?? DEFAULT_CONFIG.startPct;
  const stopPct = config?.stopPct ?? DEFAULT_CONFIG.stopPct;
  const autoRefill = config?.autoRefill ?? DEFAULT_CONFIG.autoRefill;
  const next = nextFill(t, schedules, now);
  const band = level == null ? 'unknown' : motorOn ? 'filling' : levelBand(level, startPct, stopPct);
  const bandColor =
    band === 'low'
      ? colors.refillLine
      : band === 'full'
        ? colors.stopLine
        : band === 'filling'
          ? colors.primary
          : colors.textMuted;
  const wifi = wifiBars(state?.wifiRssi ?? null);
  const [clock, ampm] = (next?.time ?? '').split(' ');

  const header = (
    <View style={styles.header}>
      <HeaderButton
        icon="chevron-left"
        label={t('common.back')}
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      />
      <View
        style={[styles.devicePill, { backgroundColor: colors.frost, borderColor: colors.frostBorder }]}
      >
        <View style={[styles.pillIcon, { backgroundColor: colors.surface }]}>
          <MaterialCommunityIcons name="home-outline" size={18} color={colors.text} />
        </View>
        <View style={styles.flex}>
          <Text style={[typography.caption, { color: colors.text }]} numberOfLines={1}>
            {info?.name ?? ''}
          </Text>
          <Text
            style={[
              typography.small,
              { color: offline ? colors.offline : colors.success },
            ]}
          >
            ● {offline ? t('home.statusOffline') : t('home.statusOnline')}
          </Text>
        </View>
      </View>
      <HeaderButton
        icon="timer-outline"
        label={t('tabs.schedule')}
        onPress={() => router.navigate('/schedule')}
        filled={colors.text}
        color={colors.background}
      />
    </View>
  );

  return (
    <Screen header={header}>
      <View
        style={styles.tankWrap}
        onLayout={(e) => setSkySize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      >
        <SkyScene
          width={skySize.w}
          height={skySize.h}
          radius={28}
          fadeAt={0.55}
          active={sceneActive}
          arc={{
            left: 24 + SUN_REACH,
            right: skySize.w - 24 - SUN_REACH,
            top: SUN_REACH + 6,
            bottom: SKY_H - SUN_REACH - 4,
          }}
        />
        <FlatTank
          level={level}
          width={220}
          stopPct={stopPct}
          startPct={startPct}
          pumping={motorOn}
          muted={offline || level == null}
          interactive
          active={sceneActive}
          accessibilityLabel={
            level == null
              ? t('tank.a11yUnknown')
              : t('tank.a11y', {
                  pct: Math.round(level),
                  litres: litres(level, info?.tankLitres ?? 0),
                })
          }
        />
      </View>

      {offline && <OfflineBanner since={state?.updatedAt ?? null} />}
      {!offline && state?.setupDone && !state.nodeOnline && fault === 'none' && (
        <SensorOfflineBanner />
      )}
      {fault !== 'none' && (
        <FaultBanner fault={fault} maxRunMin={config?.maxRunMin ?? DEFAULT_CONFIG.maxRunMin} />
      )}

      <Tile enter={0}
        label={t('home.waterLevel')}
        icon="water-outline"
        a11y={`${t('home.waterLevel')}: ${level == null ? t('band.unknown') : `${Math.round(level)}%`}`}
      >
        <View style={styles.bigRow}>
          <Text style={[typography.number, { color: colors.text }]}>
            {level == null ? t('common.dash') : Math.round(level)}
          </Text>
          <Text style={[typography.body, styles.sup, { color: colors.textMuted }]}>/100</Text>
          <View style={styles.flex} />
          <Text style={[typography.bodyStrong, { color: bandColor }]}>{t(`band.${band}`)}</Text>
        </View>
        {level != null && info && (
          <Text style={[typography.caption, { color: colors.textMuted }]}>
            {t('home.litres', { n: litres(level, info.tankLitres) })}
          </Text>
        )}
      </Tile>

      <View style={styles.pair}>
        <Tile enter={1}
          label={t('home.pump')}
          icon="power"
          blue={motorOn}
          a11y={`${t('home.pump')}: ${motorOn ? t('common.on') : t('common.off')}`}
        >
          <Text
            style={[typography.number, { color: motorOn ? colors.textOnBlue : colors.text }]}
          >
            {motorOn ? t('common.on') : t('common.off')}
          </Text>
        </Tile>
        <Tile enter={2}
          label={t('schedule.nextFillLabel')}
          icon="clock-outline"
          onPress={() => router.navigate('/schedule')}
          a11y={`${t('schedule.nextFillLabel')}: ${next ? `${next.time}, ${next.when}` : t('schedule.noFill')}`}
        >
          {next ? (
            <View style={styles.bigRow}>
              <Text style={[typography.number, { color: colors.text }]}>{clock}</Text>
              <Text style={[typography.caption, styles.sup, { color: colors.textMuted }]}>
                {ampm?.toLowerCase()}
              </Text>
            </View>
          ) : (
            <Text style={[typography.heading, { color: colors.textMuted }]}>
              {t('common.dash')}
            </Text>
          )}
        </Tile>
      </View>

      <View style={styles.pair}>
        <Tile enter={3} label={t('home.autoRefillRow')} icon="autorenew" a11y={t('home.autoRefillRow')}>
          <View style={styles.switchRow}>
            <Text style={[typography.bodyStrong, { color: colors.text }]}>
              {autoRefill ? t('common.on') : t('common.off')}
            </Text>
            {role === 'owner' && (
              <AppSwitch
                value={autoRefill}
                label={t('home.autoRefillRow')}
                onValueChange={(v) => {
                  save({ autoRefill: v }).catch(() => showToast(t('errors.unknown'), 'error'));
                }}
              />
            )}
          </View>
        </Tile>
        <Tile enter={4} label={t('home.wifi')} icon="wifi" a11y={t('chips.a11yWifi', { bars: wifi })}>
          <Text style={[typography.bodyStrong, { color: colors.text }]}>
            {state ? t(`signal.${['none', 'weak', 'good', 'good', 'strong'][wifi]}`) : t('common.dash')}
          </Text>
        </Tile>
      </View>

      <Tile enter={5}
        label={t('home.levels')}
        icon="tune-vertical"
        onPress={role === 'owner' ? () => router.navigate('/settings') : undefined}
        a11y={`${t('home.stopsAt', { pct: stopPct })}, ${t('home.refillAt', { pct: startPct })}`}
      >
        <View style={styles.levels}>
          <View style={styles.levelItem}>
            <View style={[styles.mark, { backgroundColor: colors.stopLine }]} />
            <Text style={[typography.bodyStrong, { color: colors.text }]}>
              {t('home.stopsAt', { pct: stopPct })}
            </Text>
          </View>
          <View style={styles.levelItem}>
            <View style={[styles.mark, { backgroundColor: colors.refillLine }]} />
            <Text style={[typography.bodyStrong, { color: colors.text }]}>
              {t('home.refillAt', { pct: startPct })}
            </Text>
          </View>
        </View>
      </Tile>

      {deviceId && role !== 'view' && <MotorButton deviceId={deviceId} state={state} config={config} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, height: 64 },
  devicePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    paddingHorizontal: 6,
  },
  pillIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  tankWrap: { alignItems: 'center', paddingTop: SKY_H, paddingBottom: 8 },
  tile: { gap: 10, overflow: 'hidden', minHeight: 112 },
  tileBg: { borderRadius: 28 },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tileIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  bigRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  sup: { marginTop: 4, ...font('500') },
  pair: { flexDirection: 'row', gap: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  levels: { gap: 8 },
  levelItem: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: { width: 18, height: 4, borderRadius: 2 },
});
