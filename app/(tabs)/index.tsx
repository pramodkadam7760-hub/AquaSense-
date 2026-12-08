// Home — spec 7.3 (H1–H8) in the "1 + 2 Mix" design: Blom-style blue header, a white panel with the
// flat tank and stat bubbles (Pulse), the pump button, Live conditions and Auto refill.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, usePathname } from 'expo-router';
import { BottomTabBarHeightContext } from 'expo-router/js-tabs';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { DropRefresh } from '@/components/DropRefresh';
import { FaultBanner } from '@/components/FaultBanner';
import { FlatTank } from '@/components/FlatTank';
import { Logo } from '@/components/Logo';
import { MotorButton } from '@/components/MotorButton';
import { NoInternetBanner, OfflineBanner, SensorOfflineBanner } from '@/components/OfflineBanner';
import { SkyScene } from '@/components/SkyScene';
import { HeaderButton, Screen } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import {
  AppButton,
  BarRow,
  IconTile,
  Muted,
  OptionSheet,
  Pill,
  StatChip,
  SwitchRow,
} from '@/components/ui';
import { useDeviceConfig } from '@/hooks/useDeviceConfig';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useHeaderGradient } from '@/hooks/useHeaderGradient';
import { useLevelLog } from '@/hooks/useLevelLog';
import { useNow, useTimestampExpired } from '@/hooks/useNow';
import { useSceneActive } from '@/hooks/useSceneActive';
import { useSchedules } from '@/hooks/useSchedules';
import { useAppStore } from '@/store/appStore';
import { DEFAULT_CONFIG } from '@/lib/defaults';
import { formatAgo } from '@/lib/format';
import { forecastLevelTime, hourlyUseRates } from '@/lib/insights';
import {
  OFFLINE_AFTER_MS,
  batteryPct,
  levelBand,
  litres,
  loraBars,
  wifiBars,
} from '@/lib/level';
import { nextFill } from '@/lib/scheduleText';
import { serverNow } from '@/lib/serverTime';
import { addDays, formatTimeIst, istParts, istStartOfDay } from '@/lib/time';
import { showToast } from '@/store/toastStore';
import { font, useTheme } from '@/theme';

const LOW_BATTERY_PCT = 20;
const TANK_MAX_W = 170;
/** Sky strip above the tank where the sun / moon travels (the tank starts below it). */
const SKY_H = 78;
const PANEL_H = 380;
/** Space the corner chips take (12 dp inset + widest chip); the sun stays inside this. */
const CHIP_ZONE = 100;
/** Sun radius + its rays: the sun's outer edge. */
const SUN_REACH = 11 + 8;

/** Arc for the sun on Home: between the two top chips and above the inlet pipe. */
function homeArc(panelW: number) {
  return {
    left: CHIP_ZONE + SUN_REACH + 4,
    right: panelW - CHIP_ZONE - SUN_REACH - 4,
    top: SUN_REACH + 6,
    bottom: SKY_H - SUN_REACH - 4,
  };
}

function UpdatedAgoText({ updatedAt, active }: { updatedAt: number; active: boolean }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => serverNow());
  const recent = now - updatedAt < 60_000;
  useEffect(() => {
    if (!active) return;
    const snap = setTimeout(() => setNow(serverNow()), 0);
    const id = setInterval(() => setNow(serverNow()), recent ? 1000 : 15_000);
    return () => {
      clearTimeout(snap);
      clearInterval(id);
    };
  }, [recent, active]);
  return <>{` · ${t('chips.updated', { ago: formatAgo(t, updatedAt, now) })}`}</>;
}

export default function HomeScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const windowWidth = useWindowDimensions().width;
  const tabBar = useContext(BottomTabBarHeightContext) ?? 0;
  const sceneActive = useSceneActive();
  const now = useNow(60_000, sceneActive);
  const panelW = windowWidth - 32;
  // Leave room for the floating stat chips on narrow phones.
  const tankWidth = Math.min(TANK_MAX_W, panelW * 0.48);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const header = useHeaderGradient();
  const pull = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    pull.value = Math.max(0, -e.contentOffset.y);
  });

  const { devices, loading, deviceId, info, role, select } = useSelectedDevice();
  const { state } = useDeviceState(deviceId, refreshKey);
  const { config, save: saveConfig } = useDeviceConfig(deviceId, refreshKey);
  const { schedules } = useSchedules(deviceId);
  // "Enough water until about …": hourly levels of the last 7 days (controller fw 1.8.0+)
  const levelLog = useLevelLog(deviceId, istParts(addDays(istStartOfDay(now), -8)).dateKey);
  const hourNow = Math.floor(now / 3_600_000);
  const useRates = useMemo(
    () => hourlyUseRates(levelLog, hourNow * 3_600_000),
    [levelLog, hourNow],
  );

  const offline = useTimestampExpired(state?.updatedAt ?? null, OFFLINE_AFTER_MS);
  const level = state?.levelPct ?? null;
  const motorOn = !!state?.motorOn && !offline;

  const pendingJoin = useAppStore((s) => s.pendingJoin);
  const pathname = usePathname();
  // L4: a user with no devices goes straight to Add device (once per session).
  const redirected = useRef(false);
  useEffect(() => {
    if (!loading && devices.length === 0 && !redirected.current && !pendingJoin && pathname === '/') {
      redirected.current = true;
      router.push('/add-device');
    }
  }, [loading, devices.length, pendingJoin, pathname]);

  if (loading) {
    return (
      <Screen scroll={false} contentStyle={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </Screen>
    );
  }

  if (!deviceId || !info) {
    return (
      <Screen scroll={false} contentStyle={styles.center}>
        <GlassCard style={styles.empty}>
          <IconTile name="water-plus-outline" size={72} />
          <Text style={[typography.title, { color: colors.text }]}>{t('home.noDevicesTitle')}</Text>
          <Muted>{t('home.noDevicesBody')}</Muted>
          <AppButton
            icon="qrcode-scan"
            label={t('home.addDevice')}
            onPress={() => router.push('/add-device')}
            style={styles.stretch}
          />
        </GlassCard>
      </Screen>
    );
  }

  // H8: re-subscribe listeners.
  const onRefresh = () => {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
    setTimeout(() => setRefreshing(false), 600);
  };

  const startPct = config?.startPct ?? DEFAULT_CONFIG.startPct;
  const stopPct = config?.stopPct ?? DEFAULT_CONFIG.stopPct;
  const autoRefill = config?.autoRefill ?? DEFAULT_CONFIG.autoRefill;
  const starting = !offline && state?.mode === 'STARTUP_DELAY';
  const fault = !offline && state?.mode === 'FAULT' ? state.fault : 'none';
  const next = nextFill(t, schedules, now);
  const forecast =
    !offline && !motorOn && level != null && state?.setupDone !== false
      ? forecastLevelTime(useRates, level, startPct, now)
      : null;
  const battLow = state?.nodeBattMv != null && batteryPct(state.nodeBattMv) < LOW_BATTERY_PCT;

  const live = offline
    ? { label: t('home.statusOffline'), color: '#FFD6D6' }
    : starting
      ? { label: t('home.statusStarting'), color: '#FFE7A8' }
      : { label: t('home.live'), color: '#B8FFD9' };

  const band =
    level == null
      ? t('band.unknown')
      : motorOn
        ? t('band.filling')
        : t(`band.${levelBand(level, startPct, stopPct)}`);
  const wifi = wifiBars(state?.wifiRssi ?? null);
  const sensorBars = loraBars(state?.nodeRssi ?? null);
  const signalWord = (bars: number) =>
    t(`signal.${['none', 'weak', 'good', 'good', 'strong'][bars]}`);

  const tankA11y =
    level == null
      ? t('tank.a11yUnknown')
      : t('tank.a11y', { pct: Math.round(level), litres: litres(level, info.tankLitres) }) +
        (motorOn ? t('tank.a11yMotorRunning') : '') +
        (offline ? t('tank.a11yOffline') : '');

  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <LinearGradient
        colors={header}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.4, y: 1 }}
        style={[styles.headerBg, { height: insets.top + 250 }]}
      />
      <DropRefresh pull={pull} refreshing={refreshing} top={insets.top + 4} />
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.flex}>
        <Animated.ScrollView
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={[styles.scroll, { paddingBottom: tabBar + 24 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              // iOS: the water drop is the indicator; Android keeps its spinner (no pull distance there).
              tintColor={Platform.OS === 'ios' ? 'transparent' : '#FFFFFF'}
              colors={[colors.primary]}
            />
          }
        >
          <View style={styles.topRow}>
            <View style={styles.brand}>
              <Logo size={32} />
              <Text style={[typography.heading, font('500'), { color: colors.textOnBlue }]}>
                AquaSense
              </Text>
            </View>
            <HeaderButton
              icon="bell-outline"
              label={t('settings.notifications')}
              onPress={() => router.push('/notifications-settings')}
              onBlue
            />
            <HeaderButton
              icon="cog-outline"
              label={t('home.openSettings')}
              onPress={() => router.navigate('/settings')}
              onBlue
            />
          </View>

          <Pressable
            onPress={() => devices.length > 1 && setSwitcher(true)}
            disabled={devices.length < 2}
            accessibilityRole={devices.length > 1 ? 'button' : 'header'}
            accessibilityLabel={
              devices.length > 1 ? `${info.name}, ${t('home.switchDevice')}` : info.name
            }
            style={styles.titleBtn}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[typography.hero, styles.flexShrink, { color: colors.textOnBlue }]}
            >
              {info.name}
            </Text>
            {devices.length > 1 && (
              <MaterialCommunityIcons name="chevron-down" size={28} color={colors.textOnBlue} />
            )}
          </Pressable>
          <View style={styles.statusRow}>
            <View style={[styles.dot, { backgroundColor: live.color }]} />
            <Text style={[typography.body, { color: colors.textOnBlueSoft }]}>
              {live.label}
              {state ? <UpdatedAgoText updatedAt={state.updatedAt} active={sceneActive} /> : null}
            </Text>
          </View>

          {/* tank panel — tap: ripple, then the Tank screen */}
          <GlassCard style={styles.panel} radius={30} padded={false} enter={0}>
            <SkyScene
              width={panelW}
              height={PANEL_H}
              arc={homeArc(panelW)}
              radius={30}
              active={sceneActive}
            />
            <FlatTank
              level={level}
              width={tankWidth}
              stopPct={stopPct}
              startPct={startPct}
              pumping={motorOn}
              muted={offline || level == null}
              interactive
              active={sceneActive}
              onPress={() => router.push('/tank')}
              accessibilityLabel={tankA11y}
              accessibilityHint={t('home.openTank')}
            />
            <StatChip
              style={[styles.chip, styles.tl]}
              label={t('home.level')}
              dot={colors.water[0]}
              value={level == null ? t('common.dash') : `${Math.round(level)}%`}
            />
            <StatChip
              style={[styles.chip, styles.tr]}
              label={t('home.pump')}
              dot={colors.section.schedule}
              value={
                <Text
                  style={[
                    typography.bodyStrong,
                    { color: motorOn ? colors.section.schedule : colors.text },
                  ]}
                >
                  {motorOn ? t('band.filling') : t('common.off')}
                </Text>
              }
            />
            <StatChip
              style={[styles.chip, styles.bl]}
              label={t('schedule.nextFillLabel')}
              dot={colors.section.more}
              value={next ? next.time : t('common.dash')}
            />
            <StatChip
              style={[styles.chip, styles.br]}
              label={t('home.wifi')}
              dot={colors.section.history}
              value={state ? signalWord(wifi) : t('common.dash')}
            />
          </GlassCard>

          <NoInternetBanner />
          {offline && <OfflineBanner since={state?.updatedAt ?? null} />}
          {!offline && state?.setupDone && !state.nodeOnline && fault === 'none' && (
            <SensorOfflineBanner />
          )}
          {fault !== 'none' && (
            <FaultBanner fault={fault} maxRunMin={config?.maxRunMin ?? DEFAULT_CONFIG.maxRunMin} />
          )}

          {state?.setupDone === false && !offline && role === 'owner' && (
            <GlassCard style={styles.setupCard} enter={1}>
              <Text style={[typography.bodyStrong, { color: colors.text }]}>
                {t('setup.finishTitle')}
              </Text>
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {t('setup.finishBody')}
              </Text>
              <AppButton
                icon="tune-vertical"
                label={t('setup.start')}
                onPress={() => router.push({ pathname: '/tank-setup', params: { deviceId } })}
              />
            </GlassCard>
          )}

          {role === 'view' ? (
            <GlassCard style={styles.forecast} enter={1}>
              <IconTile name="eye-outline" size={40} />
              <View style={styles.flex}>
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {t('share.viewOnlyTitle')}
                </Text>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {t('share.viewOnlyBody')}
                </Text>
              </View>
            </GlassCard>
          ) : (
            <MotorButton deviceId={deviceId} state={state} config={config} />
          )}

          {forecast && (
            <GlassCard style={styles.forecast} enter={1}>
              <IconTile name="timer-sand" size={40} />
              <View style={styles.flex}>
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {forecast.overADay
                    ? t('insights.overADay')
                    : t(
                        istParts(forecast.at).dateKey === istParts(now).dateKey
                          ? 'insights.until'
                          : 'insights.untilTomorrow',
                        { time: formatTimeIst(forecast.at) },
                      )}
                </Text>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {autoRefill ? t('insights.thenAuto') : t('insights.thenManual')}
                </Text>
              </View>
            </GlassCard>
          )}

          {state && (
            <GlassCard style={styles.rows} enter={1}>
              <View style={styles.cardHead}>
                <Text style={[typography.heading, styles.flexShrink, { color: colors.text }]}>
                  {t('home.liveConditions')}
                </Text>
                {battLow && (
                  <Pill
                    label={t('home.batteryLow')}
                    icon="battery-alert-variant-outline"
                    color={colors.warning}
                    bg={colors.warningSoft}
                  />
                )}
              </View>
              <BarRow
                icon="water-outline"
                color={colors.water[0]}
                label={t('home.waterLevel')}
                value={band}
                pct={level ?? 0}
                right={level == null ? t('common.dash') : `${Math.round(level)}%`}
              />
              <BarRow
                icon="wifi"
                color={colors.section.history}
                label={t('home.wifi')}
                value={signalWord(wifi)}
                pct={wifi * 25}
                right={`${wifi}/4`}
              />
              <BarRow
                icon={state.nodeOnline ? 'access-point' : 'access-point-off'}
                color={state.nodeOnline ? colors.section.schedule : colors.danger}
                label={t('home.sensor')}
                value={state.nodeOnline ? signalWord(sensorBars) : t('chips.sensorOffline')}
                pct={state.nodeOnline ? sensorBars * 25 : 0}
                right={state.nodeOnline ? `${sensorBars}/4` : t('common.dash')}
              />
              <BarRow
                icon="clock-outline"
                color={colors.section.more}
                label={t('schedule.nextFillLabel')}
                value={next ? next.when : t('schedule.notSet')}
                pct={next ? Math.max(4, 100 - (next.inMin / 1440) * 100) : 0}
                right={next ? next.time.replace(' ', ' ') : t('common.dash')}
                divider={false}
              />
            </GlassCard>
          )}

          <GlassCard style={styles.rows} enter={2}>
            {role === 'owner' ? (
              <SwitchRow
                icon="autorenew"
                label={t('home.autoRefillRow')}
                value={autoRefill}
                onValueChange={(v) => {
                  saveConfig({ autoRefill: v }).catch(() => showToast(t('errors.unknown'), 'error'));
                }}
                divider={false}
              />
            ) : (
              <View style={styles.forecast}>
                <IconTile name="autorenew" size={36} />
                <Text style={[typography.bodyStrong, styles.flex, { color: colors.text }]}>
                  {t('home.autoRefillRow')}
                </Text>
                <Text style={[typography.bodyStrong, { color: colors.textMuted }]}>
                  {autoRefill ? t('common.on') : t('common.off')}
                </Text>
              </View>
            )}
            <Text style={[typography.caption, styles.autoSub, { color: colors.textMuted }]}>
              {t('home.autoLine', { start: startPct, stop: stopPct })}
            </Text>
          </GlassCard>
        </Animated.ScrollView>
      </SafeAreaView>

      <OptionSheet
        visible={switcher}
        title={t('home.switchDevice')}
        options={devices.map((d) => ({ value: d.deviceId, label: d.info.name }))}
        value={deviceId}
        onSelect={select}
        onClose={() => setSwitcher(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  setupCard: { gap: 10 },
  forecast: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  center: { justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 12, paddingVertical: 28 },
  stretch: { alignSelf: 'stretch', marginTop: 8 },
  headerBg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderBottomLeftRadius: 40,
    borderBottomRightRadius: 40,
  },
  scroll: { paddingHorizontal: 16, gap: 12 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 6 },
  brand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  titleBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 10, minHeight: 48 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: -6, marginBottom: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  panel: {
    height: PANEL_H,
    paddingTop: SKY_H,
    alignItems: 'center',
    overflow: 'hidden',
  },
  chip: { position: 'absolute' },
  tl: { left: 12, top: 14 },
  tr: { right: 12, top: 14 },
  bl: { left: 12, bottom: 16 },
  br: { right: 12, bottom: 16 },
  rows: { paddingVertical: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 6, paddingBottom: 4 },
  autoSub: { marginTop: -8, marginBottom: 6, marginLeft: 50 },
});
