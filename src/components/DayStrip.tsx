// 24-hour strip for the Schedule screen: fill times as violet marks, a "now" line, and the part of
// the day that has already passed shaded.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Rect, Text as SvgText } from 'react-native-svg';

import { hhmmTo12h, hhmmToMinutes } from '@/lib/time';
import { FONTS, useTheme } from '@/theme';

const H = 118;
const TRACK_Y = 58;
const TICKS = [0, 6, 12, 18, 24];
const TICK_LABEL = ['12 am', '6 am', '12 pm', '6 pm', '12 am'];

/** "06:00" → "6 am", "13:30" → "1:30". */
const shortTime = (hhmm: string) => {
  const [h, m] = hhmm.split(':');
  const twelve = hhmmTo12h(hhmm).split(' ');
  return m === '00' ? `${Number(h) % 12 || 12} ${twelve[1]?.toLowerCase()}` : twelve[0];
};

export function DayStrip({
  times,
  nowMinute,
  color,
}: {
  /** Enabled fill times today, "HH:MM". */
  times: string[];
  /** Minutes since midnight (IST). */
  nowMinute: number;
  color: string;
}) {
  const { colors } = useTheme();
  const [w, setW] = useState(0);
  const pad = 14;
  const x = (min: number) => pad + ((w - pad * 2) * min) / 1440;

  return (
    <View
      style={styles.wrap}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {w > 0 && (
        <Svg width={w} height={H}>
          <Rect x={pad} y={TRACK_Y - 4} width={w - pad * 2} height={8} rx={4} fill={colors.surfaceAlt} />
          <Rect
            x={pad}
            y={TRACK_Y - 4}
            width={Math.max(0, x(nowMinute) - pad)}
            height={8}
            rx={4}
            fill={colors.primarySoft}
          />
          {times.map((hhmm) => {
            const cx = x(hhmmToMinutes(hhmm));
            return (
              <SvgText
                key={`l${hhmm}`}
                x={cx}
                y={24}
                fontSize={11}
                fontFamily={FONTS['600']}
                fill={colors.text}
                textAnchor="middle"
              >
                {shortTime(hhmm)}
              </SvgText>
            );
          })}
          {times.map((hhmm) => (
            <Rect
              key={hhmm}
              x={x(hhmmToMinutes(hhmm)) - 6}
              y={TRACK_Y - 22}
              width={12}
              height={44}
              rx={6}
              fill={color}
            />
          ))}
          <Line
            x1={x(nowMinute)}
            y1={TRACK_Y - 26}
            x2={x(nowMinute)}
            y2={TRACK_Y + 28}
            stroke={colors.text}
            strokeWidth={1.4}
          />
          <Circle cx={x(nowMinute)} cy={TRACK_Y - 26} r={3} fill={colors.text} />
          {TICKS.map((h, i) => (
            <SvgText
              key={`t${i}`}
              x={x(h * 60)}
              y={H - 6}
              fontSize={10}
              fontFamily={FONTS['400']}
              fill={colors.textMuted}
              textAnchor={i === 0 ? 'start' : i === TICKS.length - 1 ? 'end' : 'middle'}
            >
              {TICK_LABEL[i]}
            </SvgText>
          ))}
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: H, marginTop: 6 },
});
