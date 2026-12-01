// Card used on every page: white (dark: navy), rounded, soft shadow (Pulse style).
// `frost` gives the Blom-style frosted tile used on the Tank screen. `enter` = position in the
// page: cards slide up one after another when the page opens (skipped with Reduce Motion).
import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { useTheme } from '@/theme';

const STAGGER_MS = 70;

export function GlassCard({
  children,
  style,
  padded = true,
  radius,
  frost,
  enter,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  radius?: number;
  /** Translucent frosted tile instead of the solid card. */
  frost?: boolean;
  /** Order on the page for the slide-up entrance (0 = first). */
  enter?: number;
}) {
  const { colors } = useTheme();
  return (
    <Animated.View
      entering={
        enter != null
          ? FadeInDown.delay(Math.min(enter, 8) * STAGGER_MS)
              .duration(420)
              .springify()
              .damping(18)
          : undefined
      }
      style={[
        styles.card,
        {
          borderRadius: radius ?? 24,
          backgroundColor: frost ? colors.frost : colors.surface,
          borderColor: frost ? colors.frostBorder : colors.border,
          boxShadow: colors.shadowCard,
        },
        padded && styles.pad,
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1 },
  pad: { padding: 16 },
});
