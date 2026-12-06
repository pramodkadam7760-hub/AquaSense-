// Card used on every page: white (dark: navy), rounded, soft shadow (Pulse style).
// `frost` gives the Blom-style frosted tile used on the Tank screen.
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme';

export function GlassCard({
  children,
  style,
  padded = true,
  radius,
  frost,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  radius?: number;
  /** Translucent frosted tile instead of the solid card. */
  frost?: boolean;
  /** Legacy prop kept for callers; entrance bounce animation disabled for snappy transitions. */
  enter?: number;
}) {
  const { colors } = useTheme();
  return (
    <View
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1 },
  pad: { padding: 16 },
});
