// Hidden simulator debug menu — spec section 13. Reached by long-pressing the version in About.
// Triggers every state the UI must handle: faults, node/device offline, low battery, unknown level.
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { Screen } from '@/components/Screen';
import { AppButton, Card, Divider, Muted, SectionTitle, SwitchRow } from '@/components/ui';
import { useSelectedDevice } from '@/hooks/useDevices';
import { useMockDebug } from '@/hooks/useMockDebug';
import type { DebugFlag } from '@/services';

const FLAGS: DebugFlag[] = ['deviceOffline', 'nodeOffline', 'levelUnknown', 'lowBattery'];

export default function DebugScreen() {
  const { t } = useTranslation();
  const { deviceId } = useSelectedDevice();
  const { api, flags } = useMockDebug(deviceId);

  if (!api || !deviceId || !flags) {
    return (
      <Screen>
        <Muted>{t('debug.notMock')}</Muted>
      </Screen>
    );
  }

  return (
    <Screen>
      <Muted>{t('debug.device', { id: deviceId })}</Muted>
      <Muted>
        {t('debug.status', { mode: flags.mode, fault: flags.fault, level: flags.levelPct ?? '?' })}
      </Muted>

      <SectionTitle>{t('debug.faults')}</SectionTitle>
      <View style={styles.row}>
        <AppButton
          variant="secondary"
          label="LINK_LOST"
          onPress={() => api.forceFault(deviceId, 'LINK_LOST')}
          style={styles.flex}
        />
        <AppButton
          variant="secondary"
          label="SENSOR"
          onPress={() => api.forceFault(deviceId, 'SENSOR')}
          style={styles.flex}
        />
        <AppButton
          variant="secondary"
          label="MAX_RUN"
          onPress={() => api.forceFault(deviceId, 'MAX_RUN')}
          style={styles.flex}
        />
      </View>

      <SectionTitle>{t('debug.toggles')}</SectionTitle>
      <Card>
        {FLAGS.map((f, i) => (
          <View key={f}>
            {i > 0 && <Divider />}
            <SwitchRow
              label={t(`debug.${f}`)}
              value={flags[f]}
              onValueChange={(v) => api.setFlag(deviceId, f, v)}
            />
          </View>
        ))}
      </Card>

      <SectionTitle>{t('debug.level')}</SectionTitle>
      <View style={styles.row}>
        {[10, 29, 50, 80, 96].map((p) => (
          <AppButton
            key={p}
            variant="secondary"
            label={`${p} %`}
            onPress={() => api.setLevel(deviceId, p)}
            style={styles.flex}
          />
        ))}
      </View>

      <AppButton
        variant="ghost"
        icon="power-cycle"
        label={t('debug.reboot')}
        onPress={() => api.reboot(deviceId)}
      />
      <AppButton
        variant="ghost"
        icon="restore"
        label={t('debug.factoryReset')}
        onPress={() => api.factoryReset(deviceId)}
      />
      <Muted>{t('debug.claimHint')}</Muted>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  flex: { flexGrow: 1 },
});
