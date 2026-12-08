// The AquaSense tank ("1 + 2 Mix" design): a flat blue overhead tank with an open mouth on top.
// Water rises to the live level with moving waves and sloshes when the phone tilts; while the pump
// runs, water pours through the opening with a splash and rising bubbles. Tapping sends a ripple.
// Green line = pump stops (stopPct), orange line = refill starts (startPct; pulses when below it).
// Drawn in a 200 × 260 box and scaled to `width`.
import * as Haptics from 'expo-haptics';
import { memo, useEffect, useId, useRef, type ReactNode } from 'react';
import {
  Pressable,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

import { useLoop } from '@/hooks/useLoop';
import { GravityDriver } from '@/hooks/useTilt';
import { useTheme } from '@/theme';
import { levelY } from '@/lib/flatTankGeometry';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const AnimatedG = Animated.createAnimatedComponent(G);

const BODY =
  'M 44 58 C 44 44 58 36 76 34 L 124 34 C 142 36 156 44 156 58 L 156 226 ' +
  'Q 156 244 138 244 L 62 244 Q 44 244 44 226 Z';
const RIBS = [96, 142, 188];
const VIEW_W = 200;
const STREAM_X = 100;

export { levelY };

/** Wavy water shape; `slope` tilts the surface around the tank's centre line. */
function wavePath(y: number, amp: number, step: number, shift: number, slope: number): string {
  'worklet';
  const x0 = -2 * step + (shift % (2 * step));
  const at = (x: number, yy: number) => yy + (x - 100) * slope;
  let d = `M ${x0} ${at(x0, y)}`;
  let up = true;
  for (let x = x0; x < 220; x += step) {
    const cx = x + step / 2;
    const ex = x + step;
    d += ` Q ${cx} ${at(cx, up ? y - amp : y + amp)} ${ex} ${at(ex, y)}`;
    up = !up;
  }
  return `${d} L 240 320 L ${x0} 320 Z`;
}

/** One bubble rising from the bottom to the surface while the pump runs. */
function Bubble({
  i,
  lv,
  loop,
  color,
}: {
  i: number;
  lv: SharedValue<number>;
  loop: SharedValue<number>;
  color: string;
}) {
  const x = 62 + ((i * 37) % 80);
  const r = 2 + (i % 3);
  const props = useAnimatedProps(() => {
    const p = (loop.value + i / 6) % 1;
    const top = levelY(lv.value) + 8;
    const cy = 236 - p * Math.max(0, 236 - top);
    return {
      cy,
      cx: x + Math.sin(p * 6 + i) * 3,
      opacity: p < 0.1 ? p * 8 : p > 0.85 ? (1 - p) * 6 : 0.8,
    };
  });
  return <AnimatedCircle r={r} fill={color} animatedProps={props} />;
}

/** Ring spreading out where the stream hits the water. */
function SplashRing({
  i,
  lv,
  loop,
  color,
}: {
  i: number;
  lv: SharedValue<number>;
  loop: SharedValue<number>;
  color: string;
}) {
  const props = useAnimatedProps(() => {
    const p = (loop.value + i / 2) % 1;
    const rx = 5 + p * 26;
    return { cy: levelY(lv.value), rx, ry: rx * 0.22, strokeOpacity: (1 - p) * 0.9 };
  });
  return (
    <AnimatedEllipse
      cx={STREAM_X}
      fill="none"
      stroke={color}
      strokeWidth={1.6}
      animatedProps={props}
    />
  );
}

/** Small droplet thrown up by the splash. */
function Droplet({
  i,
  lv,
  loop,
  color,
}: {
  i: number;
  lv: SharedValue<number>;
  loop: SharedValue<number>;
  color: string;
}) {
  const dir = i % 2 === 0 ? -1 : 1;
  const reach = 8 + (i % 3) * 5;
  const props = useAnimatedProps(() => {
    const p = (loop.value * 2 + i / 4) % 1;
    return {
      cx: STREAM_X + dir * reach * p,
      cy: levelY(lv.value) - Math.sin(p * Math.PI) * (8 + (i % 2) * 5),
      opacity: 1 - p,
    };
  });
  return <AnimatedCircle r={1.8} fill={color} animatedProps={props} />;
}

export const FlatTank = memo(function FlatTank({
  level,
  width = 200,
  stopPct,
  startPct,
  pumping = false,
  muted = false,
  interactive = false,
  active = true,
  onPress,
  style,
  accessibilityLabel,
  accessibilityHint,
  children,
}: {
  /** 0..100, or null when unknown (empty, grey). */
  level: number | null;
  width?: number;
  stopPct?: number;
  startPct?: number;
  /** Shows the pour from the inlet pipe, the splash and bubbles. */
  pumping?: boolean;
  /** Offline / unknown: grey water, no motion. */
  muted?: boolean;
  /** Big tank: sloshes with phone tilt and ripples when tapped. */
  interactive?: boolean;
  /** False when the screen is unfocused or backgrounded: pauses wave loops and gravity sensor. */
  active?: boolean;
  /** Called just after the tap ripple (e.g. open the Tank screen). */
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** Extra drawing on top of the tank, in the tank's 200 × 260 coordinates (tank setup). */
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const reduce = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const showFlow = pumping && !muted;
  const low = level != null && startPct != null && level < startPct && !muted;
  const lv = useSharedValue(level ?? 0);
  const wave1 = useLoop(pumping ? 1600 : 3600, { active: active && !muted });
  const wave2 = useLoop(pumping ? 2400 : 5200, { active: active && !muted });
  const flow = useLoop(500, { active: active && showFlow });
  const fizz = useLoop(2400, { active: active && showFlow });
  const pulse = useLoop(900, { reverse: true, active: active && low });
  const tilt = useSharedValue(0);
  const tiltOn = interactive && !muted && active && !reduce;
  const boost = useSharedValue(0);
  const ripple = useSharedValue(0);
  const rippleX = useSharedValue(STREAM_X);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!tiltOn) tilt.value = withTiming(0, { duration: 250 });
  }, [tiltOn, tilt]);

  useEffect(() => {
    if (level == null) return;
    lv.value = active
      ? withTiming(level, { duration: 1200, easing: Easing.out(Easing.cubic) })
      : level;
  }, [level, lv, active]);
  useEffect(
    () => () => {
      if (pressTimer.current) clearTimeout(pressTimer.current);
    },
    [],
  );

  const calm = muted ? 0 : pumping ? 7 : 4;
  const frontProps = useAnimatedProps(() => {
    const slope = Math.tan((-tilt.value * Math.PI) / 180);
    return {
      d: wavePath(levelY(lv.value), calm + boost.value * 9, 40, wave1.value * 80, slope),
    };
  });
  const backProps = useAnimatedProps(() => {
    const slope = Math.tan((-tilt.value * Math.PI) / 180);
    return {
      d: wavePath(levelY(lv.value) - 3, calm + 1 + boost.value * 7, 40, -wave2.value * 80, slope),
    };
  });
  const streamProps = useAnimatedProps(() => ({
    y2: levelY(lv.value),
    strokeDashoffset: -flow.value * 28,
  }));
  const rippleProps = useAnimatedProps(() => {
    const rx = 6 + ripple.value * 50;
    return {
      cx: rippleX.value,
      cy: levelY(lv.value) + (rippleX.value - 100) * Math.tan((-tilt.value * Math.PI) / 180),
      rx,
      ry: rx * 0.24,
      strokeOpacity: ripple.value > 0 && ripple.value < 1 ? (1 - ripple.value) * 0.9 : 0,
    };
  });
  const refillProps = useAnimatedProps(() => ({
    opacity: low && !reduce ? 0.35 + pulse.value * 0.65 : 1,
  }));

  const tap = (e: GestureResponderEvent) => {
    // Web doesn't always report where in the tank the tap landed; fall back to the middle.
    const lx = Number.isFinite(e.nativeEvent.locationX) ? e.nativeEvent.locationX : width / 2;
    rippleX.set(Math.max(50, Math.min(150, (lx / width) * VIEW_W)));
    ripple.set(0);
    ripple.set(withTiming(1, { duration: 900, easing: Easing.out(Easing.quad) }));
    boost.set(withSequence(withTiming(1, { duration: 120 }), withTiming(0, { duration: 900 })));
    void Haptics.selectionAsync().catch(() => undefined);
    if (onPress) {
      if (pressTimer.current) clearTimeout(pressTimer.current);
      pressTimer.current = setTimeout(onPress, 260);
    }
  };

  const water = muted ? [colors.offline, colors.offline] : low ? colors.waterLow : colors.water;
  const touchable = interactive || !!onPress;

  const svg = (
    <Svg width={width} height={width * 1.3} viewBox="0 0 200 260">
      <Defs>
        <ClipPath id={`${uid}body`}>
          <Path d={BODY} />
        </ClipPath>
        <LinearGradient id={`${uid}water`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={water[0]} />
          <Stop offset="1" stopColor={water[1]} />
        </LinearGradient>
      </Defs>

      <Ellipse cx={100} cy={252} rx={66} ry={6} fill={colors.water[1]} opacity={0.12} />
      <Path d={BODY} fill={colors.tankEmpty} />

      {/* open mouth: neck, rim, hole */}
      <Path d="M 82 37 L 82 24 L 118 24 L 118 37 Z" fill={colors.tankNeck} />
      <Ellipse
        cx={100}
        cy={24}
        rx={18}
        ry={5}
        fill={colors.tankRim}
        stroke={colors.tankRimStroke}
        strokeWidth={1.5}
      />
      <Ellipse cx={100} cy={24} rx={13} ry={3} fill={colors.tankHole} opacity={0.8} />

      {/* inlet pipe drops into the opening */}
      <Path
        d="M 22 50 L 22 12 Q 22 4 30 4 L 92 4 Q 100 4 100 12 L 100 24"
        fill="none"
        stroke={colors.pipe}
        strokeWidth={8}
        strokeLinecap="round"
      />
      <Path
        d="M 87 24.6 A 13 3 0 0 0 113 24.6"
        fill="none"
        stroke={colors.tankRim}
        strokeWidth={2.2}
      />

      <G clipPath={`url(#${uid}body)`}>
        {showFlow && (
          <AnimatedLine
            x1={STREAM_X}
            y1={30}
            x2={STREAM_X}
            stroke={colors.stream}
            strokeWidth={9}
            strokeLinecap="round"
            strokeDasharray="10 4"
            animatedProps={streamProps}
          />
        )}
        <AnimatedPath animatedProps={backProps} fill={colors.waterBack} opacity={0.55} />
        <AnimatedPath animatedProps={frontProps} fill={`url(#${uid}water)`} />
        {showFlow &&
          !reduce &&
          [0, 1, 2, 3, 4, 5].map((i) => (
            <Bubble key={`b${i}`} i={i} lv={lv} loop={fizz} color={colors.bubble} />
          ))}
        {showFlow &&
          !reduce &&
          [0, 1].map((i) => (
            <SplashRing key={`r${i}`} i={i} lv={lv} loop={fizz} color={colors.bubble} />
          ))}
        {touchable && (
          <AnimatedEllipse
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={2}
            animatedProps={rippleProps}
          />
        )}
        {RIBS.map((y) => (
          <Line
            key={y}
            x1={46}
            y1={y}
            x2={154}
            y2={y}
            stroke="#FFFFFF"
            strokeOpacity={0.28}
            strokeWidth={2}
          />
        ))}
        <Path
          d="M 66 62 C 66 52 72 48 80 47"
          stroke="#FFFFFF"
          strokeOpacity={0.7}
          strokeWidth={5}
          fill="none"
          strokeLinecap="round"
        />
      </G>
      {showFlow &&
        !reduce &&
        [0, 1, 2, 3].map((i) => (
          <Droplet key={`d${i}`} i={i} lv={lv} loop={fizz} color={colors.stream} />
        ))}
      {RIBS.map((y) => (
        <G key={`b${y}`}>
          <Rect x={38} y={y - 6} width={8} height={12} rx={4} fill={colors.tankEmpty} />
          <Rect x={154} y={y - 6} width={8} height={12} rx={4} fill={colors.tankEmpty} />
        </G>
      ))}

      {stopPct != null && (
        <G>
          <Line
            x1={40}
            y1={levelY(stopPct)}
            x2={160}
            y2={levelY(stopPct)}
            stroke={colors.stopLine}
            strokeWidth={2}
            strokeDasharray="5 4"
          />
          <Circle cx={160} cy={levelY(stopPct)} r={4} fill={colors.stopLine} />
        </G>
      )}
      {startPct != null && (
        <AnimatedG animatedProps={refillProps}>
          <Line
            x1={40}
            y1={levelY(startPct)}
            x2={160}
            y2={levelY(startPct)}
            stroke={colors.refillLine}
            strokeWidth={low ? 3 : 2}
            strokeDasharray="5 4"
          />
          <Circle cx={160} cy={levelY(startPct)} r={low ? 5 : 4} fill={colors.refillLine} />
        </AnimatedG>
      )}
      {children}
    </Svg>
  );

  if (touchable) {
    return (
      <Pressable
        onPress={tap}
        style={[{ width, height: width * 1.3 }, style]}
        accessibilityRole={onPress ? 'button' : 'image'}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
      >
        {tiltOn && <GravityDriver angle={tilt} />}
        {svg}
      </Pressable>
    );
  }
  return (
    <View
      style={[{ width, height: width * 1.3 }, style]}
      accessible={!!accessibilityLabel}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      pointerEvents="none"
    >
      {tiltOn && <GravityDriver angle={tilt} />}
      {svg}
    </View>
  );
});
