// About — spec 7.6 T7. Long-press the version to open the hidden simulator debug menu (section 13).
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { Logo, Wordmark } from '@/components/Logo';
import { Row } from '@/components/ui';
import { useSelectedDevice } from '@/hooks/useDevices';
import { PRIVACY_POLICY_URL, SUPPORT_PHONE } from '@/lib/appInfo';
import { USE_MOCK } from '@/services';
import { useTheme } from '@/theme';

export default function AboutScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const { info } = useSelectedDevice();
  const version = Constants.expoConfig?.version ?? '0.0.0';

  return (
    <Screen
      blueTop={250}
      header={<SubHeader title={t('about.title')} light />}
    >
      <View style={styles.hero}>
        <Logo size={84} style={styles.logo} />
        <Wordmark size={34} onBlue />
      </View>

      <View style={styles.gap} />

      <GlassCard style={styles.list}>
        <Row
          icon="information-outline"
          label={t('about.appVersion')}
          value={version}
          onLongPress={() => USE_MOCK && router.push('/debug')}
        />
        <Row icon="chip" label={t('about.controllerFw')} value={info?.fw ?? t('common.dash')} />
        <Row
          icon="phone-outline"
          label={t('about.support')}
          onPress={() =>
            void Linking.openURL(`tel:${SUPPORT_PHONE.replace(/\s/g, '')}`).catch(() => undefined)
          }
        />
        <Row
          icon="shield-lock-outline"
          label={t('about.privacy')}
          onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => undefined)}
          divider={false}
        />
      </GlassCard>
      <Text style={[typography.caption, styles.footer, { color: colors.textMuted }]}>{t('about.madeBy')}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 12, marginTop: 16 },
  logo: { borderRadius: 24, boxShadow: '0px 12px 28px rgba(0, 90, 160, 0.30)' },
  list: { paddingVertical: 0 },
  gap: { height: 40 },
  footer: { textAlign: 'center' },
});
