// H7: short grey alert when the controller hasn't reported for > 180 s, and
// NoInternetBanner: this phone has no connection (spec 15: open with cached data).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useConnection } from '@/hooks/useConnection';
import { formatTimeIst } from '@/lib/time';
import { useTheme } from '@/theme';

export function OfflineBanner({ since }: { since: number | null }) {
  const { t } = useTranslation();
  const { colors, typography, radius } = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={[styles.banner, { backgroundColor: colors.offlineSoft, borderRadius: radius.md }]}
    >
      <MaterialCommunityIcons name="cloud-off-outline" size={22} color={colors.offline} />
      <Text style={[typography.bodyStrong, styles.text, { color: colors.text }]}>
        {since != null
          ? t('home.offlineBanner', { time: formatTimeIst(since) })
          : t('home.waitingFirst')}
      </Text>
    </View>
  );
}

/** Shown on Home when the controller is online but hasn't heard from the tank sensor. */
export function SensorOfflineBanner() {
  const { t } = useTranslation();
  const { colors, typography, radius } = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={[styles.banner, { backgroundColor: colors.warningSoft, borderRadius: radius.md }]}
    >
      <MaterialCommunityIcons name="access-point-off" size={22} color={colors.warning} />
      <Text style={[typography.bodyStrong, styles.text, { color: colors.text }]}>
        {t('home.sensorOfflineBanner')}
      </Text>
    </View>
  );
}

/** Shown on every page while the phone is offline; the page keeps its last saved data. */
export function NoInternetBanner() {
  const { t } = useTranslation();
  const { colors, typography, radius } = useTheme();
  const online = useConnection();
  if (online) return null;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.banner, { backgroundColor: colors.warningSoft, borderRadius: radius.md }]}
    >
      <MaterialCommunityIcons name="wifi-off" size={22} color={colors.warning} />
      <Text style={[typography.bodyStrong, styles.text, { color: colors.text }]}>
        {t('net.offline')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  text: { flex: 1 },
});
