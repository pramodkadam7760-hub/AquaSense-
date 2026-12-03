// Bar chart for the Usage screen: one bar per day (7 or 30). Bars grow up one after another;
// tapping a bar selects that day. The selected bar is solid, the others are lighter.
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/theme';

export interface UsageBar {
  key: string;
  /** Short label under the bar ('' = none). */
  label: string;
  value: number;
  a11y: string;
}

function Bar({
  bar,
  index,
  fraction,
  height,
  color,
  selected,
  thin,
  onPress,
}: {
  bar: UsageBar;
  index: number;
  fraction: number;
  height: number;
  color: string;
  selected: boolean;
  thin: boolean;
  onPress: () => void;
}) {
  const reduce = useReducedMotion();
  const h = useSharedValue(0);
  // a day with any use always shows a stub, so it never looks like "nothing"
  const target = bar.value > 0 ? Math.max(4, fraction * height) : 2;
  useEffect(() => {
    h.value = reduce
      ? target
      : withDelay(
          Math.min(index, 30) * 22,
          withTiming(target, { duration: 520, easing: Easing.out(Easing.cubic) }),
        );
  }, [target, index, reduce, h]);
  const style = useAnimatedStyle(() => ({ height: h.value }));
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={bar.a11y}
      style={styles.slot}
      hitSlop={{ top: 8, bottom: 8 }}
    >
      <Animated.View
        style={[
          thin ? styles.barThin : styles.bar,
          { backgroundColor: color, opacity: selected ? 1 : 0.38 },
          style,
        ]}
      />
    </Pressable>
  );
}

export function UsageBars({
  bars,
  selected,
  onSelect,
  color,
  height = 150,
}: {
  bars: UsageBar[];
  selected: string | null;
  onSelect: (key: string) => void;
  color: string;
  height?: number;
}) {
  const { colors, typography } = useTheme();
  const max = Math.max(1, ...bars.map((b) => b.value));
  const thin = bars.length > 14;
  return (
    <View>
      <View style={[styles.chart, { height, borderBottomColor: colors.border }]}>
        {bars.map((b, i) => (
          <Bar
            key={b.key}
            bar={b}
            index={i}
            fraction={b.value / max}
            height={height}
            color={color}
            selected={b.key === selected}
            thin={thin}
            onPress={() => onSelect(b.key)}
          />
        ))}
      </View>
      {thin ? (
        // 30 narrow bars: a few labels, each centred under its bar
        <View style={styles.labelsAbs}>
          {bars.map((b, i) =>
            b.label ? (
              <Text
                key={b.key}
                numberOfLines={1}
                style={[
                  typography.small,
                  styles.labelAbs,
                  {
                    left: `${((i + 0.5) / bars.length) * 100}%`,
                    color: b.key === selected ? colors.text : colors.textMuted,
                  },
                ]}
              >
                {b.label}
              </Text>
            ) : null,
          )}
        </View>
      ) : (
        <View style={styles.labels}>
          {bars.map((b) => (
            <Text
              key={b.key}
              numberOfLines={1}
              style={[
                typography.small,
                styles.label,
                { color: b.key === selected ? colors.text : colors.textMuted },
              ]}
            >
              {b.label}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  slot: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '58%', maxWidth: 30, borderTopLeftRadius: 8, borderTopRightRadius: 8 },
  barThin: { width: '70%', borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  labels: { flexDirection: 'row', marginTop: 6 },
  label: { flex: 1, textAlign: 'center' },
  labelsAbs: { height: 16, marginTop: 6 },
  labelAbs: { position: 'absolute', width: 40, marginLeft: -20, textAlign: 'center' },
});
