// Tank setup picture, drawn on the same tank as Home (FlatTank) so the app looks like one piece:
// sound pulses from the lid down to the water (sensor step), the overflow and outlet pipes,
// a measuring arrow from the sensor down to the line being set, and the lines (empty, full, start,
// stop) with their labels beside the tank. With `onDrag`, touching or dragging on the tank moves
// the active line (whole cm); screen readers adjust it ±1 cm.
// Distances are cm below the sensor face (src/lib/setupGeometry.ts).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useId, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedProps, useAnimatedStyle } from 'react-native-reanimated';
import { Circle, Defs, G, Line, Path, Pattern, Rect, Text as SvgText } from 'react-native-svg';

import { FlatTank } from '@/components/FlatTank';
import { useLoop } from '@/hooks/useLoop';
import { FLAT_TANK } from '@/lib/flatTankGeometry';
import { cmToY, SETUP_LIMITS, yToCm } from '@/lib/setupGeometry';
import { font, useTheme } from '@/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedG = Animated.createAnimatedComponent(G);

// In the tank's own 200 × 260 drawing (see FlatTank)
const SENSOR_X = 134;
const FACE_Y = 40; // sensor face, 0 cm
const DEPTH = 200; // down to the inside bottom (y 240) = scaleCm
const LINE_L = 46;
const LINE_R = 154;
const TANK_W = 180; // drawn width in dp (tank + labels fit a 360 dp phone)
const SCALE = TANK_W / FLAT_TANK.viewW;
const LABEL_W = 112;
const LABEL_GAP = 32 / (TANK_W / FLAT_TANK.viewW); // 28 dp pill + 4 dp gap, in drawing units

export type SetupMark = {
  key: string;
  cm: number;
  color: string;
  label: string; // "Empty 117 cm"
  dashed?: boolean;
};

/** Label centres for marks at `ys`: as close to their line as possible, never overlapping. */
export function labelPositions(ys: number[]): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = new Array<number>(ys.length);
  let prev = -Infinity;
  for (const { y, i } of order) {
    const placed = Math.max(y, prev + LABEL_GAP);
    out[i] = placed;
    prev = placed;
  }
  const over = prev - (FLAT_TANK.viewH - 12);
  return over > 0 ? out.map((v) => v - over) : out;
}

/** One sound pulse: down from the sensor to the water and back up (the echo). */
function Pulse({ index, toY, color }: { index: number; toY: number; color: string }) {
  const p = useLoop(1600, { delayMs: index * 530 });
  const props = useAnimatedProps(() => {
    const t = p.value;
    const down = t < 0.5;
    const k = down ? t * 2 : (1 - t) * 2;
    return { cy: FACE_Y + (toY - FACE_Y) * k, opacity: down ? 0.95 : 0.5, r: down ? 3.5 : 2.5 };
  });
  return <AnimatedCircle cx={SENSOR_X} fill={color} animatedProps={props} />;
}

const DEMO_MS = 3600;

/**
 * "How to" demo: a measuring tape unrolls from the sensor down to `toY`, then a hand shows
 * dragging the line there. Loops until the customer touches the tank.
 */
function TapeDemo({ toY }: { toY: number }) {
  const id = useId().replace(/:/g, '');
  const p = useLoop(DEMO_MS);
  const len = Math.max(0, toY - FACE_Y - 2);
  // 0–45 %: the tape runs down from the lid to the line; then it stays; fades at the end
  const tape = useAnimatedProps(() => ({ height: len * Math.min(1, p.value / 0.45) }));
  const all = useAnimatedProps(() => ({ opacity: p.value > 0.88 ? (1 - p.value) / 0.12 : 1 }));
  const tx = SENSOR_X - 5;
  return (
    <AnimatedG animatedProps={all}>
      <Defs>
        {/* tape face: yellow with a long mark every 10 units and a short one between */}
        <Pattern
          id={`${id}tape`}
          x={tx}
          y={FACE_Y}
          width={10}
          height={8}
          patternUnits="userSpaceOnUse"
        >
          <Rect width={10} height={8} fill="#F7C948" />
          <Line x1={0} x2={6} y1={0.5} y2={0.5} stroke="#2B2B2B" strokeWidth={1} />
          <Line x1={0} x2={3} y1={4.5} y2={4.5} stroke="#2B2B2B" strokeWidth={0.8} />
        </Pattern>
      </Defs>
      <AnimatedRect
        x={tx}
        y={FACE_Y}
        width={10}
        fill={`url(#${id}tape)`}
        stroke="#B88A00"
        strokeWidth={0.8}
        animatedProps={tape}
      />
    </AnimatedG>
  );
}

/** The hand that shows "drag this line", over the line's handle (in dp, outside the drawing). */
function HandDemo({ toY }: { toY: number }) {
  const { colors } = useTheme();
  const p = useLoop(DEMO_MS);
  const style = useAnimatedStyle(() => {
    const t = p.value;
    const on = t > 0.5 && t < 0.95;
    const wiggle = Math.sin((t - 0.5) * Math.PI * 4) * 9;
    return { opacity: on ? 1 : 0, transform: [{ translateY: on ? wiggle : 0 }] };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.hand, { left: (LINE_R - 6) * SCALE, top: toY * SCALE - 4 }, style]}
    >
      <MaterialCommunityIcons name="gesture-tap-hold" size={30} color={colors.text} />
    </Animated.View>
  );
}

export function SetupTankDiagram({
  scaleCm,
  readingCm,
  marks = [],
  active,
  overflowLabel,
  outletLabel,
  showOutletAtCm,
  showBlindZone = false,
  pulses = true,
  demoToCm,
  onDrag,
  onDragging,
  a11yLabel,
}: {
  scaleCm: number;
  /** Live sensor distance (water surface), or null when there is no reading. */
  readingCm: number | null;
  marks?: SetupMark[];
  /** Key of the line the measuring arrow points to and that `onDrag` moves. */
  active?: string;
  overflowLabel: string;
  outletLabel: string;
  /** Draw the outlet pipe at this depth (the empty line), else near the bottom. */
  showOutletAtCm?: number;
  /** Shade the top 25 cm the sensor cannot measure (full-line step). */
  showBlindZone?: boolean;
  pulses?: boolean;
  /** Play the "measure, then drag the line here" demo down to this depth (until touched). */
  demoToCm?: number;
  onDrag?: (cm: number) => void;
  /** True while a finger is on the tank (pause the page scroll). */
  onDragging?: (dragging: boolean) => void;
  a11yLabel: string;
}) {
  const { colors } = useTheme();
  const y = (cm: number) => cmToY(cm, scaleCm, FACE_Y, DEPTH);
  const waterY = readingCm != null ? y(readingCm) : null;
  // FlatTank draws the water itself from a level %: put its surface exactly at the reading
  const waterPct =
    waterY != null
      ? Math.max(0, Math.min(100, ((FLAT_TANK.bottom - waterY) / FLAT_TANK.span) * 100))
      : null;
  const outletY = Math.min(232, showOutletAtCm != null ? y(showOutletAtCm) : 228);
  const overflowY = Math.max(62, y(SETUP_LIMITS.minFullCm) - 6);
  const activeMark = marks.find((m) => m.key === active);
  const activeY = activeMark ? y(activeMark.cm) : null;
  const labels = labelPositions(marks.map((m) => y(m.cm)));
  const small = { fontSize: 9, fontFamily: font('600').fontFamily };

  // ---- touch: tap or drag on the tank to place the active line ---------------------------
  // The responder is created once and reads the latest props through `latest` (updated after
  // each render); its own drag state lives in `drag`. Refs are only touched in the handlers.
  const latest = useRef({ onDrag, onDragging, scaleCm });
  useEffect(() => {
    latest.current = { onDrag, onDragging, scaleCm };
  });
  const drag = useRef({ startY: 0, lastStep: null as number | null });
  // The refs below are read only inside the touch handlers (allowed), not while rendering;
  // the rule cannot tell, because the handlers are created in this initializer.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() => {
    const place = (px: number) => {
      const { onDrag: move, scaleCm: scale } = latest.current;
      if (!move) return;
      const cm = yToCm(px / SCALE, scale, FACE_Y, DEPTH);
      const step = Math.round(cm / 5);
      if (step !== drag.current.lastStep) {
        drag.current.lastStep = step;
        void Haptics.selectionAsync().catch(() => undefined);
      }
      move(cm);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        drag.current.startY = e.nativeEvent.locationY;
        latest.current.onDragging?.(true);
        place(drag.current.startY);
      },
      onPanResponderMove: (_e, g) => place(drag.current.startY + g.dy),
      onPanResponderRelease: () => latest.current.onDragging?.(false),
      onPanResponderTerminate: () => latest.current.onDragging?.(false),
    });
  });

  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={a11yLabel}
      accessibilityRole={onDrag ? 'adjustable' : 'image'}
      accessibilityValue={activeMark ? { text: activeMark.label } : undefined}
      accessibilityActions={onDrag ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
      onAccessibilityAction={(e) => {
        if (!onDrag || !activeMark) return;
        onDrag(activeMark.cm + (e.nativeEvent.actionName === 'increment' ? -1 : 1)); // up = fewer cm
      }}
    >
      <View style={styles.tank}>
        <FlatTank level={waterPct} width={TANK_W}>
          {/* the top 25 cm the sensor cannot measure */}
          {showBlindZone && (
            <Rect
              x={62}
              y={FACE_Y}
              width={92}
              height={Math.max(0, y(SETUP_LIMITS.minFullCm) - FACE_Y)}
              rx={6}
              fill={colors.danger}
              opacity={0.16}
            />
          )}

          {/* overflow pipe near the top, outlet pipe at the empty line (right side) */}
          <Path
            d={`M 156 ${overflowY} L 174 ${overflowY} Q 182 ${overflowY} 182 ${overflowY + 8} L 182 ${overflowY + 18}`}
            stroke={colors.pipe}
            strokeWidth={7}
            strokeLinecap="round"
            fill="none"
          />
          <SvgText x={158} y={overflowY - 7} fill={colors.textMuted} {...small}>
            {overflowLabel}
          </SvgText>
          <Path
            d={`M 156 ${outletY} L 190 ${outletY}`}
            stroke={colors.pipe}
            strokeWidth={7}
            strokeLinecap="round"
          />
          <SvgText x={158} y={outletY + 16} fill={colors.textMuted} {...small}>
            {outletLabel}
          </SvgText>

          {/* lines */}
          {marks.map((m) => {
            const my = y(m.cm);
            const isActive = m.key === active;
            return (
              <G key={m.key}>
                <Line
                  x1={LINE_L}
                  x2={LINE_R}
                  y1={my}
                  y2={my}
                  stroke={m.color}
                  strokeWidth={isActive ? 3.5 : 2}
                  strokeDasharray={m.dashed && !isActive ? '5 4' : undefined}
                />
                <Circle cx={LINE_R + 2} cy={my} r={isActive ? 8 : 4} fill={m.color} />
                {isActive && <Circle cx={LINE_R + 2} cy={my} r={3.5} fill="#FFFFFF" />}
              </G>
            );
          })}

          {/* measuring arrow from the sensor down to the line being set */}
          {activeY != null && activeY > FACE_Y + 8 && (
            <G>
              <Line
                x1={SENSOR_X}
                x2={SENSOR_X}
                y1={FACE_Y + 3}
                y2={activeY - 3}
                stroke={colors.text}
                strokeWidth={2}
                strokeDasharray="4 3"
              />
              <Path
                d={`M ${SENSOR_X - 5} ${FACE_Y + 9} L ${SENSOR_X} ${FACE_Y + 2} L ${SENSOR_X + 5} ${FACE_Y + 9}`}
                stroke={colors.text}
                strokeWidth={2}
                fill="none"
              />
              <Path
                d={`M ${SENSOR_X - 5} ${activeY - 9} L ${SENSOR_X} ${activeY - 2} L ${SENSOR_X + 5} ${activeY - 9}`}
                stroke={colors.text}
                strokeWidth={2}
                fill="none"
              />
            </G>
          )}

          {demoToCm != null && <TapeDemo toY={y(demoToCm)} />}

          {/* sound pulses to the water and back */}
          {pulses &&
            [0, 1, 2].map((i) => (
              <Pulse key={i} index={i} toY={waterY ?? 236} color={colors.primary} />
            ))}
        </FlatTank>
        {demoToCm != null && <HandDemo toY={y(demoToCm)} />}
        {onDrag && <View style={StyleSheet.absoluteFill} {...pan.panHandlers} />}
      </View>

      <View style={styles.labels} pointerEvents="none">
        {marks.map((m, i) => (
          <View
            key={m.key}
            style={[
              styles.pill,
              {
                top: (labels[i] ?? 0) * SCALE - 14,
                backgroundColor: m.color,
                transform: [{ scale: m.key === active ? 1.06 : 1 }],
              },
            ]}
          >
            <Text style={styles.pillText} numberOfLines={1}>
              {m.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-start', gap: 4 },
  tank: { width: TANK_W, height: TANK_W * (FLAT_TANK.viewH / FLAT_TANK.viewW) },
  labels: { width: LABEL_W, height: TANK_W * (FLAT_TANK.viewH / FLAT_TANK.viewW) },
  pill: {
    position: 'absolute',
    left: 0,
    right: 0,
    minHeight: 28,
    borderRadius: 14,
    paddingHorizontal: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pillText: { color: '#FFFFFF', fontSize: 13, ...font('600') },
  hand: { position: 'absolute' },
});
