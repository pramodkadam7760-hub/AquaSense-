import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToastStore } from '@/store/toastStore';
import { useTheme } from '@/theme';

/** Global toast host, mounted once in the root layout. Announced to screen readers. */
export function ToastHost() {
  const { message, kind, seq, hide } = useToastStore();
  const { colors, typography, radius } = useTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(hide, 3500);
    return () => clearTimeout(id);
  }, [message, seq, hide]);

  if (!message) return null;
  const bg = kind === 'error' ? colors.danger : colors.primary;
  const icon =
    kind === 'error' ? 'alert-circle' : kind === 'success' ? 'check-circle' : 'information';
  return (
    <Animated.View
      key={seq}
      entering={FadeInDown}
      exiting={FadeOutDown}
      style={[
        styles.toast,
        { backgroundColor: bg, bottom: insets.bottom + 96, borderRadius: radius.lg },
      ]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
    >
      <MaterialCommunityIcons name={icon} size={20} color="#FFFFFF" />
      <Text style={[typography.bodyStrong, styles.text, { color: '#FFFFFF' }]}>{message}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  text: { flex: 1 },
});
