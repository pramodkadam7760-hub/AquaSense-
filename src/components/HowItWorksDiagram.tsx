// "How it works" picture for the intro: the sensor on the open tank sends the level wirelessly
// (pulsing arcs) to the controller, which switches the pump; water flows up the pipe into the
// tank (moving dashes). Motion stops with Reduce Motion (useLoop).
import Animated, { useAnimatedProps } from 'react-native-reanimated';
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';

import { useLoop } from '@/hooks/useLoop';
import { FONTS, useTheme } from '@/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const W = 280;
const H = 200;

// Layout (viewBox units)
const TANK = { x: 22, y: 44, w: 96, h: 108 };
const SENSOR = { x: 36, y: 30 }; // small box on the tank rim
const CTRL = { x: 186, y: 30, w: 72, h: 52 };
const PUMP = { x: 222, y: 150, r: 17 };
const PIPE = `M ${PUMP.x - PUMP.r} ${PUMP.y} H 150 V 20 H 100 V 52`;
const WATER_TOP = TANK.y + TANK.h * 0.38;

/** Arc around (cx, cy) from angle a0 to a1 (degrees, 0 = right, positive = down). */
function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const p = (a: number) => {
    const rad = (a * Math.PI) / 180;
    return `${(cx + r * Math.cos(rad)).toFixed(1)} ${(cy + r * Math.sin(rad)).toFixed(1)}`;
  };
  return `M ${p(a0)} A ${r} ${r} 0 0 1 ${p(a1)}`;
}

function Wave({ r, i, color }: { r: number; i: number; color: string }) {
  const p = useLoop(1500);
  const props = useAnimatedProps(() => {
    // Each arc lights up a little after the previous one, then fades.
    const t = (p.value - i * 0.22 + 1) % 1;
    return { opacity: t < 0.5 ? 0.25 + t * 1.5 : Math.max(0.25, 1 - (t - 0.5) * 1.5) };
  });
  const cx = SENSOR.x + 10;
  const cy = SENSOR.y;
  return (
    <AnimatedPath
      d={arc(cx, cy, r, -70, 10)}
      stroke={color}
      strokeWidth={3}
      strokeLinecap="round"
      fill="none"
      animatedProps={props}
    />
  );
}

export function HowItWorksDiagram({
  width = W,
  labels,
}: {
  width?: number;
  labels: { sensor: string; controller: string; pump: string };
}) {
  const { colors } = useTheme();
  const flow = useLoop(900);
  const blink = useLoop(1200, { reverse: true });

  const flowProps = useAnimatedProps(() => ({ strokeDashoffset: -flow.value * 20 }));
  const ledProps = useAnimatedProps(() => ({ opacity: 0.35 + blink.value * 0.65 }));

  const label = (x: number, y: number, text: string) => (
    <SvgText
      x={x}
      y={y}
      textAnchor="middle"
      fontSize={12}
      fontFamily={FONTS['500']}
      fill={colors.textMuted}
    >
      {text}
    </SvgText>
  );

  return (
    <Svg
      width={width}
      height={(width * H) / W}
      viewBox={`0 0 ${W} ${H}`}
      accessibilityLabel={`${labels.sensor} → ${labels.controller} → ${labels.pump}`}
    >
      <Defs>
        <LinearGradient id="hiwWater" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={colors.water[0]} />
          <Stop offset="1" stopColor={colors.water[1]} />
        </LinearGradient>
        <ClipPath id="hiwTank">
          <Rect x={TANK.x} y={TANK.y} width={TANK.w} height={TANK.h} rx={14} />
        </ClipPath>
      </Defs>

      {/* Pipe: pump → up → into the open tank, with water dashes moving along it */}
      <Path d={PIPE} stroke={colors.pipe} strokeWidth={8} strokeLinejoin="round" fill="none" />
      <AnimatedPath
        d={PIPE}
        stroke={colors.water[0]}
        strokeWidth={3}
        strokeDasharray="8 12"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        animatedProps={flowProps}
      />

      {/* Tank: open top, water inside */}
      <G clipPath="url(#hiwTank)">
        <Rect x={TANK.x} y={TANK.y} width={TANK.w} height={TANK.h} fill={colors.tankEmpty} />
        <Rect x={TANK.x} y={WATER_TOP} width={TANK.w} height={TANK.h} fill="url(#hiwWater)" />
      </G>
      <Path
        d={`M ${TANK.x} ${TANK.y + 6} V ${TANK.y + TANK.h - 14} Q ${TANK.x} ${TANK.y + TANK.h} ${TANK.x + 14} ${TANK.y + TANK.h} H ${TANK.x + TANK.w - 14} Q ${TANK.x + TANK.w} ${TANK.y + TANK.h} ${TANK.x + TANK.w} ${TANK.y + TANK.h - 14} V ${TANK.y + 6}`}
        stroke={colors.border}
        strokeWidth={2}
        fill="none"
      />

      {/* Sensor on the rim + radio waves */}
      <Rect x={SENSOR.x} y={SENSOR.y} width={20} height={14} rx={4} fill={colors.text} />
      <Rect x={SENSOR.x + 8} y={SENSOR.y + 14} width={4} height={6} fill={colors.text} />
      {[16, 27, 38].map((r, i) => (
        <Wave key={r} r={r} i={i} color={colors.primary} />
      ))}

      {/* Controller box with a blinking LED and a little antenna */}
      <Path
        d={`M ${CTRL.x + CTRL.w - 14} ${CTRL.y} V ${CTRL.y - 14}`}
        stroke={colors.text}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <Rect
        x={CTRL.x}
        y={CTRL.y}
        width={CTRL.w}
        height={CTRL.h}
        rx={12}
        fill={colors.surface}
        stroke={colors.primary}
        strokeWidth={2.5}
      />
      <Rect x={CTRL.x + 12} y={CTRL.y + 14} width={30} height={8} rx={4} fill={colors.primarySoft} />
      <Rect x={CTRL.x + 12} y={CTRL.y + 28} width={20} height={8} rx={4} fill={colors.primarySoft} />
      <AnimatedCircle
        cx={CTRL.x + CTRL.w - 16}
        cy={CTRL.y + 18}
        r={5}
        fill={colors.stopLine}
        animatedProps={ledProps}
      />

      {/* Wire controller → pump */}
      <Path
        d={`M ${PUMP.x} ${CTRL.y + CTRL.h} V ${PUMP.y - PUMP.r}`}
        stroke={colors.text}
        strokeWidth={2.5}
        strokeDasharray="3 5"
        strokeLinecap="round"
      />

      {/* Pump */}
      <Circle cx={PUMP.x} cy={PUMP.y} r={PUMP.r} fill={colors.surface} stroke={colors.text} strokeWidth={2.5} />
      <Circle cx={PUMP.x} cy={PUMP.y} r={6} fill={colors.primary} />

      {label(TANK.x + TANK.w / 2, TANK.y + TANK.h + 22, labels.sensor)}
      {label(CTRL.x + 22, CTRL.y - 8, labels.controller)}
      {label(PUMP.x, PUMP.y + PUMP.r + 18, labels.pump)}
    </Svg>
  );
}
