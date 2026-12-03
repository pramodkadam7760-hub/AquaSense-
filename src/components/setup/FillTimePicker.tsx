// Tank setup, step "Fill time": a wheel for the minutes an empty tank takes to fill, a tank that
// fills while you choose, and two bars: the normal fill and the safety cut-off (1.5 ×).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { FlatTank } from '@/components/FlatTank';
import { useLoop } from '@/hooks/useLoop';
import { WHEEL_HEIGHT, WHEEL_ITEM_H, Wheel } from '@/components/TimeWheel';
import { LIMITS, maxRunForFill } from '@/lib/validation';
import { useTheme } from '@/theme';

const MINUTES = Array.from(
  { length: LIMITS.fillMinMax - LIMITS.fillMinMin + 1 },
  (_, i) => LIMITS.fillMinMin + i,
);

/** A stopwatch whose hand goes round: "how long does it take?". */
function Stopwatch() {
  const { colors } = useTheme();
  const p = useLoop(2200);
  const hand = useAnimatedStyle(() => ({ transform: [{ rotate: `${p.value * 360}deg` }] }));
  return (
    <View style={[styles.watch, { borderColor: colors.text }]}>
      <View style={[styles.watchButton, { backgroundColor: colors.text }]} />
      <Animated.View style={[styles.handWrap, hand]}>
        <View style={[styles.hand, { backgroundColor: colors.danger }]} />
      </Animated.View>
      <View style={[styles.hub, { backgroundColor: colors.text }]} />
    </View>
  );
}

/** Empty → full, again and again, while the customer picks the minutes. */
function useFillLoop(): { level: number; pumping: boolean } {
  const [state, setState] = useState({ level: 5, pumping: false });
  useEffect(() => {
    const phases = [
      { level: 5, pumping: false, ms: 1000 },
      { level: 100, pumping: true, ms: 2200 },
      { level: 100, pumping: false, ms: 1000 },
    ];
    let i = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      const ph = phases[i % phases.length]!;
      setState({ level: ph.level, pumping: ph.pumping });
      i += 1;
      timer = setTimeout(next, ph.ms);
    };
    next();
    return () => clearTimeout(timer);
  }, []);
  return state;
}

export function FillTimePicker({
  minutes,
  onChange,
}: {
  minutes: number;
  onChange: (minutes: number) => void;
}) {
  const { t } = useTranslation();
  const { colors, typography, radius } = useTheme();
  const index = Math.max(0, MINUTES.indexOf(minutes));
  const cutoff = maxRunForFill(minutes);
  const fill = useFillLoop();
  const bar = (label: string, value: number, color: string) => (
    <View style={styles.barRow}>
      <Text style={[typography.caption, styles.barLabel, { color: colors.textMuted }]}>
        {label}
      </Text>
      <View
        style={[styles.barTrack, { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm }]}
      >
        <View
          style={[
            styles.barFill,
            {
              width: `${(value / cutoff) * 100}%`,
              backgroundColor: color,
              borderRadius: radius.sm,
            },
          ]}
        />
      </View>
      <Text style={[typography.bodyStrong, { color: colors.text }]}>
        {value} {t('setup.minutes')}
      </Text>
    </View>
  );
  return (
    <View style={styles.gap}>
      <View style={styles.row}>
        <FlatTank level={fill.level} width={96} pumping={fill.pumping} />
        <Stopwatch />
        <View style={styles.wheelBox}>
          <View
            pointerEvents="none"
            style={[styles.band, { backgroundColor: colors.surfaceAlt, borderRadius: radius.md }]}
          />
          <Wheel
            labels={MINUTES.map((m) => `${m}`)}
            index={index}
            onChange={(i) => onChange(MINUTES[i] ?? LIMITS.fillMinMin)}
            a11yLabel={t('setup.fillLabel')}
          />
        </View>
        <Text style={[typography.bodyStrong, { color: colors.textMuted }]}>
          {t('setup.minutes')}
        </Text>
      </View>
      {bar(t('setup.fillLabel'), minutes, colors.primary)}
      {bar(t('setup.cutoffLabel'), cutoff, colors.danger)}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  wheelBox: { width: 90, height: WHEEL_HEIGHT, flexDirection: 'row' },
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: (WHEEL_HEIGHT - WHEEL_ITEM_H) / 2,
    height: WHEEL_ITEM_H,
  },
  watch: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  watchButton: { position: 'absolute', top: -9, width: 10, height: 6, borderRadius: 2 },
  handWrap: { position: 'absolute', width: 4, height: 34, alignItems: 'center' },
  hand: { width: 3, height: 15, borderRadius: 2 },
  hub: { width: 6, height: 6, borderRadius: 3 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barLabel: { width: 96 },
  barTrack: { flex: 1, height: 10, overflow: 'hidden' },
  barFill: { height: 10 },
});
