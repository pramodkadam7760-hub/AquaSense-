// Little sky behind the tank (spec 8C): a tint that follows the time of day (IST, same parts as
// the blue header), a faint dotted track, and the sun (day) or a crescent moon with twinkling
// stars (night) moving along it. The caller passes an ArcBox that is already clear of the tank
// and the stat chips, so the sun and moon never overlap them. Motion stops with Reduce Motion.
import { memo, useId } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { dayPart } from '@/hooks/useHeaderGradient';
import { useLoop } from '@/hooks/useLoop';
import { useNow } from '@/hooks/useNow';
import { arcPath, arcPoint, skyBody, type ArcBox } from '@/lib/sky';
import { useTheme } from '@/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Star positions as fractions of the sky area (x, y, big?). */
const STARS: [number, number, boolean][] = [
  [0.1, 0.12, true],
  [0.24, 0.3, false],
  [0.38, 0.08, false],
  [0.55, 0.22, true],
  [0.68, 0.06, false],
  [0.8, 0.26, false],
  [0.92, 0.1, true],
  [0.47, 0.36, false],
];

function Star({
  x,
  y,
  big,
  phase,
  color,
  loop,
}: {
  x: number;
  y: number;
  big: boolean;
  phase: number;
  color: string;
  loop: SharedValue<number>;
}) {
  const props = useAnimatedProps(() => {
    const v = (Math.sin((loop.value + phase) * 2 * Math.PI) + 1) / 2;
    return { opacity: 0.35 + v * 0.6 };
  });
  return <AnimatedCircle cx={x} cy={y} r={big ? 1.8 : 1.2} fill={color} animatedProps={props} opacity={0.8} />;
}

export const SkyScene = memo(function SkyScene({
  width,
  height,
  arc,
  sunRadius = 11,
  fadeAt = 0.62,
  radius = 0,
  active = true,
  style,
}: {
  width: number;
  height: number;
  /** Where the sun/moon centre may go (clear of the tank and chips). */
  arc: ArcBox;
  sunRadius?: number;
  /** Fraction of the height where the tint has faded out completely. */
  fadeAt?: number;
  radius?: number;
  /** False when unfocused/backgrounded: pauses glow, rays and star twinkle loops. */
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const now = useNow(60_000, active);
  const part = dayPart(now);
  const sky = colors.skyByTime[part];
  const body = skyBody(now);
  const { x, y } = arcPoint(body.t, arc);
  const night = body.kind === 'moon';
  const r = sunRadius;

  const pulse = useLoop(3200, { reverse: true, active });
  const spin = useLoop(14000, { active: active && part === 'day' && !night });
  const starLoop = useLoop(2600, { active: active && night });
  const glowProps = useAnimatedProps(() => ({ r: r * (night ? 2.2 : 2) * (1 + pulse.value * 0.12) }));
  const rayProps = useAnimatedProps(() => {
    const a0 = spin.value * 2 * Math.PI;
    let d = '';
    for (let i = 0; i < 8; i++) {
      const a = a0 + (i * Math.PI) / 4;
      const c = Math.cos(a);
      const s = Math.sin(a);
      d += `M ${x + c * (r + 4)} ${y + s * (r + 4)} L ${x + c * (r + 8)} ${y + s * (r + 8)} `;
    }
    return { d };
  });

  if (width <= 0 || height <= 0) return null;
  const fade = night ? Math.min(0.85, fadeAt + 0.1) : fadeAt;
  // Crescent: outer circle on the left, cut by a smaller arc on the right.
  const moon = `M ${x} ${y - r} A ${r} ${r} 0 1 0 ${x} ${y + r} A ${r * 0.72} ${r} 0 1 1 ${x} ${y - r} Z`;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }, style]}>
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id={`${uid}sky`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={sky.top} stopOpacity={1} />
            <Stop offset={fade * 0.55} stopColor={sky.mid} stopOpacity={0.92} />
            <Stop offset={fade} stopColor={sky.mid} stopOpacity={0} />
          </LinearGradient>
          <RadialGradient id={`${uid}glow`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={sky.glow} stopOpacity={night ? 0.45 : 0.9} />
            <Stop offset="1" stopColor={sky.glow} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill={`url(#${uid}sky)`} />
        <Path
          d={arcPath(arc)}
          fill="none"
          stroke={colors.skyTrack}
          strokeOpacity={night ? 0.22 : 0.65}
          strokeWidth={1.5}
          strokeDasharray="3 6"
        />
        {night &&
          STARS.map(([fx, fy, big], i) => (
            <Star
              key={i}
              x={width * fx}
              y={height * fade * 0.6 * fy + 6}
              big={big}
              phase={i * 0.17}
              color={colors.star}
              loop={starLoop}
            />
          ))}
        <AnimatedCircle cx={x} cy={y} fill={`url(#${uid}glow)`} animatedProps={glowProps} />
        {part === 'day' && !night && (
          <AnimatedPath
            stroke={sky.body}
            strokeWidth={2.5}
            strokeLinecap="round"
            fill="none"
            animatedProps={rayProps}
          />
        )}
        {night ? (
          <Path d={moon} fill={sky.body} />
        ) : (
          <Circle cx={x} cy={y} r={part === 'evening' ? r * 1.15 : r} fill={sky.body} />
        )}
      </Svg>
    </View>
  );
});
