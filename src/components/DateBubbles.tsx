// Row of round date bubbles (Blom style) for History: the last 7 days. The white bubble (with its
// dot) slides to the day you tap.
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { font, useTheme } from '@/theme';

export interface Bubble {
  key: string;
  /** Day of month, e.g. "29". */
  date: string;
  /** Short weekday, e.g. "Sun". */
  weekday: string;
  a11y: string;
}

const SIZE = 44;
const DOT_H = 12; // dot (6) + gap (6) above the bubble

export function DateBubbles({
  days,
  selected,
  onSelect,
}: {
  days: Bubble[];
  selected: string;
  onSelect: (key: string) => void;
}) {
  const { colors, typography, dark } = useTheme();
  // Light: white bubble, dark text. Dark mode: blue bubble, white text.
  const selBg = dark ? colors.primary : colors.surface;
  const selInk = dark ? '#FFFFFF' : colors.text;
  const idleBg = dark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.42)';
  const reduce = useReducedMotion();
  const [rowW, setRowW] = useState(0);
  const index = Math.max(0, days.findIndex((d) => d.key === selected));
  const colW = days.length > 0 ? rowW / days.length : 0;
  const left = useSharedValue(0);

  useEffect(() => {
    const target = index * colW + colW / 2 - SIZE / 2;
    left.value = reduce || left.value === 0 ? target : withSpring(target, { damping: 16, stiffness: 180 });
  }, [index, colW, reduce, left]);

  const slider = useAnimatedStyle(() => ({ transform: [{ translateX: left.value }] }));

  return (
    <View
      style={styles.row}
      accessibilityRole="tablist"
      onLayout={(e) => setRowW(e.nativeEvent.layout.width)}
    >
      {colW > 0 && (
        <Animated.View style={[styles.slider, slider]} pointerEvents="none">
          <View style={[styles.mark, { backgroundColor: selBg }]} />
          <View style={[styles.bubble, { backgroundColor: selBg, boxShadow: colors.shadowCard }]} />
        </Animated.View>
      )}
      {days.map((d) => {
        const on = d.key === selected;
        return (
          <Pressable
            key={d.key}
            onPress={() => onSelect(d.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={d.a11y}
            style={styles.col}
          >
            <View style={styles.markSpace} />
            <View
              style={[
                styles.bubble,
                { backgroundColor: on ? 'transparent' : idleBg },
              ]}
            >
              <Text style={[styles.date, { color: on ? selInk : colors.textMuted }]}>
                {d.date}
              </Text>
            </View>
            <Text
              style={[typography.caption, { color: on ? colors.text : colors.textMuted }]}
              numberOfLines={1}
            >
              {d.weekday}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  col: { flex: 1, alignItems: 'center', gap: 6, minHeight: 48 },
  slider: { position: 'absolute', top: 0, left: 0, width: SIZE, alignItems: 'center', gap: 6 },
  mark: { width: 6, height: 6, borderRadius: 3 },
  markSpace: { height: DOT_H - 6 },
  bubble: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  date: { fontSize: 17, ...font('500') },
});
