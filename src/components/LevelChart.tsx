// Blom-style level chart for History: the day's tank level as a smooth white line with a striped
// fill, a ring on the highest point, and hour labels. Drawn on the blue part of the History page.
// The line draws itself left to right, then the fill fades in and the peak ring pops in.
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  G,
  Defs,
  Line,
  LinearGradient,
  Path,
  Pattern,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import type { LevelPoint } from '@/lib/history';
import { FONTS } from '@/theme';

const H = 210;
const TOP = 34;
const BASE = H - 34;
const HOURS = [0, 6, 12, 18, 24];
const HOUR_LABEL = ['12 am', '6 am', '12 pm', '6 pm', '12 am'];

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedG = Animated.createAnimatedComponent(G);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Slightly over-estimates the curve length (enough for the dash trick). */
function approxLength(pts: { x: number; y: number }[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len * 1.15 + 8;
}

/** Catmull-Rom through the points → smooth cubic path. */
function smooth(pts: { x: number; y: number }[]): string {
  const first = pts[0];
  if (!first) return '';
  let d = `M ${first.x} ${first.y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = Math.min(BASE, Math.max(TOP, p1.y + (p2.y - p0.y) / 6));
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = Math.min(BASE, Math.max(TOP, p2.y - (p3.y - p1.y) / 6));
    d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${p2.x} ${p2.y}`;
  }
  return d;
}

export function LevelChart({
  points,
  dayStart,
  emptyText,
  a11yLabel,
}: {
  points: LevelPoint[];
  dayStart: number;
  emptyText: string;
  a11yLabel: string;
}) {
  const [w, setW] = useState(0);
  const pad = 16;
  const x = (at: number) => pad + ((w - pad * 2) * (at - dayStart)) / 86_400_000;
  const y = (pct: number) => BASE - ((BASE - TOP) * Math.max(0, Math.min(100, pct))) / 100;
  const pts = points.map((p) => ({ x: x(p.at), y: y(p.pct), pct: p.pct }));
  const line = smooth(pts);
  const last = pts[pts.length - 1];
  const firstPt = pts[0];
  const area = last && firstPt ? `${line} L ${last.x} ${BASE} L ${firstPt.x} ${BASE} Z` : '';
  const peak = pts.reduce<(typeof pts)[number] | null>((m, p) => (!m || p.pct > m.pct ? p : m), null);
  const ink = '#FFFFFF';
  const reduce = useReducedMotion();
  const progress = useSharedValue(0);
  const len = approxLength(pts);

  // Redraw whenever the day (or the size / number of readings) changes.
  useEffect(() => {
    if (reduce) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.cubic) });
  }, [dayStart, w, points.length, reduce, progress]);

  const lineProps = useAnimatedProps(() => ({
    strokeDashoffset: len * (1 - Math.min(1, progress.value / 0.75)),
  }));
  const fillProps = useAnimatedProps(() => ({
    opacity: Math.max(0, Math.min(1, (progress.value - 0.55) / 0.45)),
  }));
  const ringProps = useAnimatedProps(() => {
    const t = Math.max(0, Math.min(1, (progress.value - 0.8) / 0.2));
    return { r: 9 * (t < 0.7 ? t / 0.7 * 1.25 : 1.25 - ((t - 0.7) / 0.3) * 0.25), strokeOpacity: t };
  });

  return (
    <View
      style={styles.wrap}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={a11yLabel}
    >
      {w > 0 && (
        <Svg width={w} height={H}>
          <Defs>
            <Pattern
              id="hatch"
              width={7}
              height={7}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <Line x1={0} y1={0} x2={0} y2={7} stroke={ink} strokeOpacity={0.32} strokeWidth={1.6} />
            </Pattern>
            <LinearGradient id="areaFade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={ink} stopOpacity={0.28} />
              <Stop offset="1" stopColor={ink} stopOpacity={0.04} />
            </LinearGradient>
          </Defs>
          {pts.length >= 2 && (
            <>
              <AnimatedG animatedProps={fillProps}>
                <Path d={area} fill="url(#areaFade)" />
                <Path d={area} fill="url(#hatch)" />
                {pts.slice(0, -1).map((p, i) => (
                  <Circle key={i} cx={p.x} cy={p.y} r={3.4} fill={ink} />
                ))}
              </AnimatedG>
              <AnimatedPath
                d={line}
                fill="none"
                stroke={ink}
                strokeWidth={3.2}
                strokeLinecap="round"
                strokeDasharray={[len, len]}
                animatedProps={lineProps}
              />
              {peak && (
                <>
                  <AnimatedCircle
                    cx={peak.x}
                    cy={peak.y}
                    fill="none"
                    stroke={ink}
                    strokeWidth={3.5}
                    animatedProps={ringProps}
                  />
                  <AnimatedG animatedProps={fillProps}>
                  <SvgText
                    x={peak.x}
                    y={peak.y - 16}
                    fontSize={14}
                    fontFamily={FONTS['500']}
                    fill={ink}
                    textAnchor="middle"
                  >
                    {`${Math.round(peak.pct)}%`}
                  </SvgText>
                  </AnimatedG>
                </>
              )}
            </>
          )}
          <Line x1={pad} y1={BASE} x2={w - pad} y2={BASE} stroke={ink} strokeOpacity={0.55} strokeWidth={1.2} />
          {HOURS.map((h, i) => (
            <SvgText
              key={h}
              x={x(dayStart + h * 3_600_000)}
              y={H - 8}
              fontSize={13}
              fontFamily={FONTS['400']}
              fill={ink}
              fillOpacity={0.9}
              textAnchor={i === 0 ? 'start' : i === HOURS.length - 1 ? 'end' : 'middle'}
            >
              {HOUR_LABEL[i]}
            </SvgText>
          ))}
        </Svg>
      )}
      {pts.length < 2 && (
        <View style={styles.empty} pointerEvents="none">
          <Text style={[styles.emptyText, { color: ink, fontFamily: FONTS['500'] }]}>
            {emptyText}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: H },
  empty: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: { fontSize: 15, opacity: 0.9 },
});
