// H6: short red alert when mode == FAULT.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/theme';
import type { Fault } from '@/types/aquasense';

export function FaultBanner({ fault, maxRunMin }: { fault: Fault; maxRunMin: number }) {
  const { t } = useTranslation();
  const { colors, typography, radius } = useTheme();
  if (fault === 'none') return null;
  return (
    <View
      accessibilityRole="alert"
      style={[styles.banner, { backgroundColor: colors.dangerSoft, borderRadius: radius.md }]}
    >
      <MaterialCommunityIcons name="alert-octagon" size={22} color={colors.danger} />
      <View style={styles.text}>
        <Text style={[typography.bodyStrong, { color: colors.danger }]}>
          {t(`fault.short.${fault}`)}
        </Text>
        <Text style={[typography.caption, { color: colors.text }]}>
          {t(`fault.long.${fault}`, { min: maxRunMin })}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', gap: 10, padding: 12, alignItems: 'flex-start' },
  text: { flex: 1, gap: 2 },
});
