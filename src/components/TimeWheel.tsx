// S2: in-page time picker — hour, minute and AM/PM wheels that look and work the same on
// iPhone, Android and web (no system pop-up). Stores 24-hour 'HH:mm'.
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, type ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { hhmmToMinutes, minutesToHhmm } from '@/lib/time';
import { font, useTheme } from '@/theme';

const ITEM_H = 48;
const VISIBLE = 5;
const PAD = ITEM_H * Math.floor(VISIBLE / 2);
/** Wait this long after the last scroll event before taking the value (works on every platform). */
const SETTLE_MS = 140;

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTE_STEP = 5;
const PERIODS = ['AM', 'PM'] as const;

/** Height of one row and of a whole wheel (for wheels used outside this picker). */
export const WHEEL_ITEM_H = ITEM_H;
export const WHEEL_HEIGHT = ITEM_H * VISIBLE;

const clampIndex = (i: number, n: number) => Math.max(0, Math.min(n - 1, i));

function WheelItem({
  index,
  y,
  label,
  onPress,
}: {
  index: number;
  y: SharedValue<number>;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const d = Math.abs(y.value - index * ITEM_H) / ITEM_H;
    return {
      opacity: interpolate(d, [0, 1, 2], [1, 0.42, 0.16], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(d, [0, 1, 2], [1, 0.84, 0.72], Extrapolation.CLAMP) }],
    };
  });
  return (
    <Pressable onPress={onPress} style={styles.item} importantForAccessibility="no">
      <Animated.Text
        allowFontScaling={false}
        style={[styles.itemText, { color: colors.text }, style]}
      >
        {label}
      </Animated.Text>
    </Pressable>
  );
}

/** One snapping wheel. `index` is the selected item; the wheel follows it when it changes. */
/** One snapping wheel column (also used by the tank setup's fill-time picker). */
export function Wheel({
  labels,
  index,
  onChange,
  a11yLabel,
}: {
  labels: string[];
  index: number;
  onChange: (index: number) => void;
  a11yLabel: string;
}) {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const y = useSharedValue(index * ITEM_H);
  const settled = useRef(index);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticScroll = useRef(false);

  const beginProgrammaticScroll = () => {
    programmaticScroll.current = true;
    if (programmaticTimer.current) clearTimeout(programmaticTimer.current);
    programmaticTimer.current = setTimeout(() => {
      programmaticScroll.current = false;
    }, 300);
  };

  useEffect(() => {
    if (settled.current === index) return;
    settled.current = index;
    beginProgrammaticScroll();
    ref.current?.scrollTo({ y: index * ITEM_H, animated: true });
  }, [index]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (programmaticTimer.current) clearTimeout(programmaticTimer.current);
    },
    [],
  );

  const select = (i: number) => {
    if (i === settled.current) return;
    settled.current = i;
    Haptics.selectionAsync().catch(() => undefined);
    onChange(i);
  };

  const settle = (offset: number) => {
    const i = clampIndex(Math.round(offset / ITEM_H), labels.length);
    if (Math.abs(offset - i * ITEM_H) > 1) {
      beginProgrammaticScroll();
      ref.current?.scrollTo({ y: i * ITEM_H, animated: true });
    }
    select(i);
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = e.nativeEvent.contentOffset.y;
    y.value = offset;
    if (programmaticScroll.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => settle(offset), SETTLE_MS);
  };

  const onLayout = (_e: LayoutChangeEvent) => {
    ref.current?.scrollTo({ y: settled.current * ITEM_H, animated: false });
    y.value = settled.current * ITEM_H;
  };

  const tapTo = (i: number) => {
    if (timer.current) clearTimeout(timer.current);
    beginProgrammaticScroll();
    ref.current?.scrollTo({ y: i * ITEM_H, animated: true });
    select(i);
  };

  return (
    <View
      style={styles.wheel}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={a11yLabel}
      accessibilityValue={{ text: labels[index] ?? '' }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const next = clampIndex(
          index + (e.nativeEvent.actionName === 'increment' ? 1 : -1),
          labels.length,
        );
        if (next !== index) onChange(next);
      }}
    >
      <ScrollView
        ref={ref}
        onLayout={onLayout}
        onScroll={onScroll}
        scrollEventThrottle={16}
        snapToInterval={ITEM_H}
        decelerationRate="fast"
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        contentOffset={{ x: 0, y: index * ITEM_H }}
        contentContainerStyle={styles.wheelContent}
      >
        {labels.map((l, i) => (
          <WheelItem key={`${l}-${i}`} index={i} y={y} label={l} onPress={() => tapTo(i)} />
        ))}
      </ScrollView>
    </View>
  );
}

export function TimeWheel({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (hhmm: string) => void;
  /** Spoken before the hour/minute names ("From", "Time"). */
  label?: string;
}) {
  const { t } = useTranslation();
  const { colors, radius } = useTheme();
  const mins = hhmmToMinutes(value);
  const h24 = Math.floor(mins / 60);
  const minute = mins % 60;
  const pm = h24 >= 12;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;

  // 5-minute steps; an existing odd minute (e.g. 6:07) stays selectable.
  const minutes = useMemo(() => {
    const list = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP);
    if (!list.includes(minute)) list.push(minute);
    return list.sort((a, b) => a - b);
  }, [minute]);

  // Each wheel changes only its own part, on top of the latest time. A wheel may settle a moment
  // after another one changed, so never build the new time from a value captured earlier.
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  const set = (patch: { h?: number; m?: number; pm?: boolean }) => {
    const cur = hhmmToMinutes(latest.current);
    const curH24 = Math.floor(cur / 60);
    const h = patch.h ?? (curH24 % 12 === 0 ? 12 : curH24 % 12);
    const m = patch.m ?? cur % 60;
    const isPm = patch.pm ?? curH24 >= 12;
    const next = minutesToHhmm(((h % 12) + (isPm ? 12 : 0)) * 60 + m);
    latest.current = next;
    onChange(next);
  };

  const prefix = label ? `${label}, ` : '';

  return (
    <View style={styles.wheels}>
      <View
        pointerEvents="none"
        style={[
          styles.band,
          { backgroundColor: colors.sectionSoft.schedule, borderRadius: radius.md },
        ]}
      />
      <Wheel
        a11yLabel={prefix + t('schedule.hour')}
        labels={HOURS.map(String)}
        index={HOURS.indexOf(h12)}
        onChange={(i) => set({ h: HOURS[i] ?? 12 })}
      />
      <Text style={[styles.colon, { color: colors.text }]} allowFontScaling={false}>
        :
      </Text>
      <Wheel
        a11yLabel={prefix + t('schedule.minute')}
        labels={minutes.map((m) => String(m).padStart(2, '0'))}
        index={Math.max(0, minutes.indexOf(minute))}
        onChange={(i) => set({ m: minutes[i] ?? 0 })}
      />
      <Wheel
        a11yLabel={prefix + t('schedule.ampm')}
        labels={[...PERIODS]}
        index={pm ? 1 : 0}
        onChange={(i) => set({ pm: i === 1 })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wheels: {
    flexDirection: 'row',
    alignItems: 'center',
    height: ITEM_H * VISIBLE,
  },
  band: { position: 'absolute', left: 0, right: 0, top: PAD, height: ITEM_H },
  wheel: { flex: 1, height: ITEM_H * VISIBLE },
  wheelContent: { paddingVertical: PAD },
  item: { height: ITEM_H, alignItems: 'center', justifyContent: 'center' },
  itemText: {
    fontSize: 30,
    lineHeight: 36,
    ...font('600'),
    fontVariant: ['tabular-nums'],
  },
  colon: { fontSize: 30, ...font('600'), marginTop: -4 },
});
