// S2: quick day presets (Every day / Weekdays / Weekends) and seven round day buttons
// (M T W T F S S). 1 = Monday … 7 = Sunday.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { dayCompact, dayShort } from '@/lib/scheduleText';
import { TOUCH_MIN, font, useTheme } from '@/theme';

const ALL = [1, 2, 3, 4, 5, 6, 7];
const PRESETS = [
  { key: 'days.everyDay', days: ALL },
  { key: 'days.weekdays', days: [1, 2, 3, 4, 5] },
  { key: 'days.weekends', days: [6, 7] },
] as const;

const same = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((d) => b.includes(d));

export function DayChips({
  value,
  onChange,
}: {
  value: number[];
  onChange: (d: number[]) => void;
}) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const toggle = (d: number) =>
    onChange(
      value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b),
    );

  return (
    <View style={styles.wrap}>
      <View style={styles.presets}>
        {PRESETS.map((p) => {
          const on = same(value, p.days);
          return (
            <Pressable
              key={p.key}
              onPress={() => onChange([...p.days])}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [
                styles.preset,
                {
                  backgroundColor: on ? colors.section.schedule : colors.sectionSoft.schedule,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  typography.caption,
                  styles.bold,
                  { color: on ? '#FFFFFF' : colors.section.schedule },
                ]}
              >
                {t(p.key)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.row}>
        {ALL.map((d) => {
          const on = value.includes(d);
          const name = dayShort(t, d);
          return (
            <Pressable
              key={d}
              onPress={() => toggle(d)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={name}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor: on ? colors.section.schedule : colors.surface,
                  borderColor: on ? colors.section.schedule : colors.border,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Text
                style={[
                  typography.bodyStrong,
                  { color: on ? colors.primaryText : colors.textMuted },
                ]}
              >
                {dayCompact(t, d)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  bold: { ...font('700') },
  presets: { flexDirection: 'row', gap: 8 },
  preset: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 4 },
  chip: {
    width: TOUCH_MIN - 4,
    height: TOUCH_MIN - 4,
    borderRadius: (TOUCH_MIN - 4) / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
