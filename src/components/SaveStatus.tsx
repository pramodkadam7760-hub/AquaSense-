// T8: "Saved — applying to controller…" → "Applied" / "Will apply when the controller is back online".
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { ApplyStatus } from '@/hooks/useDeviceConfig';
import { useTheme } from '@/theme';
import type { IconName } from './ui';

export function SaveStatus({ status }: { status: ApplyStatus }) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  if (status === 'idle') return null;
  const map: Record<
    Exclude<ApplyStatus, 'idle'>,
    { icon: IconName; text: string; color: string }
  > = {
    saved: { icon: 'cloud-upload-outline', text: t('settings.saved'), color: colors.textMuted },
    applied: { icon: 'check-circle', text: t('settings.applied'), color: colors.success },
    pending_offline: {
      icon: 'cloud-off-outline',
      text: t('settings.pendingOffline'),
      color: colors.warning,
    },
  };
  const m = map[status];
  return (
    <View style={styles.row} accessibilityLiveRegion="polite">
      <MaterialCommunityIcons name={m.icon} size={18} color={m.color} />
      <Text style={[typography.caption, { color: m.color }]}>{m.text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: 6 } });
