// "How AquaSense works" intro (spec 8C): six pages you swipe like a gallery, or step with Next.
// Shown once on first launch (app/(auth)/onboarding.tsx) and any time from More
// (app/how-it-works.tsx). The dots follow your finger, and soft water rises at the bottom of the
// screen as you move through the pages.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { useHeaderGradient } from '@/hooks/useHeaderGradient';
import { useLoop } from '@/hooks/useLoop';
import { useTheme } from '@/theme';
import { FlatTank } from './FlatTank';
import { HowItWorksDiagram } from './HowItWorksDiagram';
import { Logo, Wordmark } from './Logo';
import { GlassCard } from './liquid/GlassCard';
import { AppButton, IconTile, type IconName } from './ui';

const PAGES = 6;
const CARD_MAX = 340;
const CARD_HEIGHT = 290;

// ---- page pictures ----------------------------------------------------------

/** Page 3: the tank fills from the orange line up to the green line, then drains again. */
function AutoFillTank({ active }: { active: boolean }) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const [high, setHigh] = useState(false);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setHigh((h) => !h), 2600);
    return () => clearInterval(id);
  }, [active]);
  const chip = (color: string, label: string) => (
    <View style={styles.legendItem}>
      <View style={[styles.legendLine, { backgroundColor: color }]} />
      <Text style={[typography.caption, { color: colors.text }]}>{label}</Text>
    </View>
  );
  return (
    <View style={styles.center}>
      <FlatTank
        level={high ? 88 : 22}
        width={150}
        stopPct={90}
        startPct={25}
        pumping={active && high}
      />
      <View style={styles.legend}>
        {chip(colors.refillLine, t('onboarding.startsHere'))}
        {chip(colors.stopLine, t('onboarding.stopsHere'))}
      </View>
    </View>
  );
}

/** Page 4: two example fill times and a "works without internet" badge. */
function ScheduleCard() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const rows: [string, string][] = [
    [t('onboarding.sched1Time'), t('onboarding.sched1Days')],
    [t('onboarding.sched2Time'), t('onboarding.sched2Days')],
  ];
  return (
    <View style={styles.stack}>
      {rows.map(([time, days], i) => (
        <View
          key={time}
          style={[styles.schedRow, { backgroundColor: colors.background }]}
        >
          <IconTile name="clock-outline" />
          <View style={styles.flex}>
            <Text style={[typography.heading, { color: colors.text }]}>{time}</Text>
            <Text style={[typography.caption, { color: colors.textMuted }]}>{days}</Text>
          </View>
          <View
            style={[
              styles.toggle,
              { backgroundColor: i === 0 ? colors.primary : colors.border },
            ]}
          >
            <View style={[styles.knob, i === 0 ? styles.knobOn : null]} />
          </View>
        </View>
      ))}
      <View style={[styles.badgeRow, { backgroundColor: colors.successSoft }]}>
        <MaterialCommunityIcons name="wifi-off" size={18} color={colors.stopLine} />
        <Text style={[typography.caption, { color: colors.stopLine }]}>
          {t('onboarding.offline')}
        </Text>
      </View>
    </View>
  );
}

/** Page 5: a pulsing shield and the three safety stops. */
function SafetyCard() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const p = useLoop(1400, { reverse: true });
  const pulse = useAnimatedStyle(() => ({ transform: [{ scale: 1 + p.value * 0.08 }] }));
  const items: [IconName, string][] = [
    ['access-point-off', t('onboarding.safe1')],
    ['timer-alert-outline', t('onboarding.safe2')],
    ['sleep', t('onboarding.safe3')],
  ];
  return (
    <View style={styles.stack}>
      <Animated.View
        style={[styles.shield, { backgroundColor: colors.successSoft }, pulse]}
      >
        <MaterialCommunityIcons name="shield-check" size={40} color={colors.stopLine} />
      </Animated.View>
      {items.map(([icon, label]) => (
        <View key={label} style={styles.safeRow}>
          <IconTile name={icon} size={32} color={colors.stopLine} bg={colors.successSoft} />
          <Text style={[typography.body, styles.flex, { color: colors.text }]}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Page 6: two phone notifications and the quick controls. */
function AlertsCard() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const notes: [string, string][] = [
    [t('onboarding.note1'), t('onboarding.note1Time')],
    [t('onboarding.note2'), t('onboarding.note2Time')],
  ];
  const controls: IconName[] = ['water-percent', 'power', 'bell-ring-outline'];
  return (
    <View style={styles.stack}>
      {notes.map(([text, when], i) => (
        <View
          key={text}
          style={[
            styles.note,
            { backgroundColor: colors.background, opacity: i === 0 ? 1 : 0.75 },
          ]}
        >
          <Logo size={34} />
          <View style={styles.flex}>
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              AquaSense · {when}
            </Text>
            <Text style={[typography.bodyStrong, { color: colors.text }]} numberOfLines={1}>
              {text}
            </Text>
          </View>
        </View>
      ))}
      <View style={styles.controls}>
        {controls.map((c) => (
          <IconTile key={c} name={c} size={52} />
        ))}
      </View>
    </View>
  );
}

// ---- one page ---------------------------------------------------------------

function Page({
  i,
  width,
  active,
}: {
  i: number;
  width: number;
  active: boolean;
}) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const cardW = Math.min(CARD_MAX, width - 32);
  let picture: ReactNode;
  switch (i) {
    case 0:
      picture = <FlatTank level={68} width={160} stopPct={90} pumping={active} />;
      break;
    case 1:
      picture = (
        <HowItWorksDiagram
          width={cardW - 32}
          labels={{
            sensor: t('onboarding.sensor'),
            controller: t('onboarding.controller'),
            pump: t('onboarding.pump'),
          }}
        />
      );
      break;
    case 2:
      picture = <AutoFillTank active={active} />;
      break;
    case 3:
      picture = <ScheduleCard />;
      break;
    case 4:
      picture = <SafetyCard />;
      break;
    default:
      picture = <AlertsCard />;
  }
  return (
    <View style={[styles.page, { width }]}>
      <View style={styles.pictureArea}>
        <GlassCard radius={32} style={[styles.pictureCard, { width: cardW }]}>
          {picture}
        </GlassCard>
      </View>
      <View style={styles.texts} accessible>
        <Text
          accessibilityRole="header"
          style={[typography.title, styles.centerText, { color: colors.text }]}
        >
          {t(`onboarding.p${i + 1}Title`)}
        </Text>
        <Text style={[typography.body, styles.centerText, { color: colors.textMuted }]}>
          {t(`onboarding.p${i + 1}Body`)}
        </Text>
      </View>
    </View>
  );
}

// ---- dots and rising water ----------------------------------------------------

function Dot({ i, x, width }: { i: number; x: { value: number }; width: number }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const d = Math.min(1, Math.abs(x.value / width - i));
    return {
      width: 22 - 15 * d,
      backgroundColor: interpolateColor(d, [0, 1], [colors.primary, colors.border]),
    };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

function RisingWater({ x, width }: { x: { value: number }; width: number }) {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const wave = useLoop(5000);
  // Rises from just under the button to just under the dots, so it never sits behind the text.
  const height = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, x.value / (width * (PAGES - 1))));
    return { height: insets.bottom + 56 + progress * 64 };
  });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: -wave.value * width }] }));
  // One wave per screen width, drawn twice so it can slide forever.
  const w = width;
  const d = `M0 14 Q ${w / 4} 0 ${w / 2} 14 T ${w} 14 T ${w * 1.5} 14 T ${w * 2} 14 V 40 H 0 Z`;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.water, { opacity: dark ? 0.35 : 0.2 }, height]}
    >
      <Animated.View style={[styles.waveRow, { width: w * 2 }, slide]}>
        <Svg width={w * 2} height={40}>
          <Path d={d} fill={colors.water[0]} />
        </Svg>
      </Animated.View>
      <LinearGradient colors={colors.water} style={styles.flex} />
    </Animated.View>
  );
}

// ---- the pager ------------------------------------------------------------------

export function IntroPager({
  mode,
  onDone,
}: {
  /** first: Skip + "Get started" (goes to login). replay: Close + "Done". */
  mode: 'first' | 'replay';
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const header = useHeaderGradient();
  const { width } = useWindowDimensions();
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const x = useSharedValue(0);
  const shown = useSharedValue(0);
  const [index, setIndex] = useState(0);
  const last = index === PAGES - 1;

  const onScroll = useAnimatedScrollHandler((e) => {
    x.value = e.contentOffset.x;
    const i = Math.round(e.contentOffset.x / width);
    if (i !== shown.value) {
      shown.value = i;
      scheduleOnRN(setIndex, i);
    }
  });

  const next = () => {
    if (last) onDone();
    else scrollRef.current?.scrollTo({ x: (index + 1) * width, animated: true });
  };

  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <LinearGradient
        colors={header}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.4, y: 1 }}
        style={[styles.headerBg, { height: insets.top + 250 }]}
      />
      <RisingWater x={x} width={width} />
      <SafeAreaView style={styles.flex}>
        <View style={styles.top}>
          <View style={styles.brand}>
            <Logo size={36} />
            <Wordmark size={22} onBlue />
          </View>
          {mode === 'replay' ? (
            <Pressable
              onPress={onDone}
              accessibilityRole="button"
              accessibilityLabel={t('onboarding.close')}
              hitSlop={8}
              style={({ pressed }) => [styles.close, { opacity: pressed ? 0.7 : 1 }]}
            >
              <MaterialCommunityIcons name="close" size={24} color={colors.textOnBlue} />
            </Pressable>
          ) : (
            !last && (
              <Pressable
                onPress={onDone}
                accessibilityRole="button"
                hitSlop={8}
                style={({ pressed }) => [styles.skip, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Text style={[typography.bodyStrong, { color: colors.textOnBlue }]}>
                  {t('onboarding.skip')}
                </Text>
              </Pressable>
            )
          )}
        </View>

        <Animated.ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={onScroll}
          scrollEventThrottle={16}
          style={styles.flex}
        >
          {Array.from({ length: PAGES }, (_, i) => (
            <Page key={i} i={i} width={width} active={i === index} />
          ))}
        </Animated.ScrollView>

        <View style={styles.bottom}>
          <View
            style={styles.dots}
            accessible
            accessibilityLabel={t('onboarding.slideA11y', { n: index + 1, total: PAGES })}
          >
            {Array.from({ length: PAGES }, (_, i) => (
              <Dot key={i} i={i} x={x} width={width} />
            ))}
          </View>
          <AppButton
            label={
              last
                ? mode === 'replay'
                  ? t('onboarding.done')
                  : t('onboarding.getStarted')
                : t('onboarding.next')
            }
            icon={last ? undefined : 'arrow-right'}
            onPress={next}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  center: { alignItems: 'center', gap: 10 },
  centerText: { textAlign: 'center' },
  headerBg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderBottomLeftRadius: 40,
    borderBottomRightRadius: 40,
  },
  water: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  waveRow: { height: 40, marginBottom: -1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    minHeight: 64,
  },
  brand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  skip: { paddingHorizontal: 16, minHeight: 44, justifyContent: 'center' },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  page: { flex: 1, paddingHorizontal: 16, paddingBottom: 8, justifyContent: 'center' },
  pictureArea: { alignItems: 'center' },
  pictureCard: {
    minHeight: CARD_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
  },
  texts: { gap: 6, paddingHorizontal: 12, paddingTop: 20, minHeight: 130 },
  bottom: { paddingHorizontal: 16, paddingBottom: 16, gap: 16 },
  dots: { flexDirection: 'row', gap: 6, justifyContent: 'center' },
  dot: { height: 7, borderRadius: 4 },
  legend: { flexDirection: 'row', gap: 16 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendLine: { width: 18, height: 4, borderRadius: 2 },
  stack: { alignSelf: 'stretch', gap: 10 },
  schedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 18,
  },
  toggle: { width: 44, height: 26, borderRadius: 13, padding: 3, justifyContent: 'center' },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF' },
  knobOn: { alignSelf: 'flex-end' },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    marginTop: 4,
  },
  shield: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 4,
  },
  safeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 18 },
  controls: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 6 },
});
