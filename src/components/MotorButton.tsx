// H4: big Start / Stop / Reset button with disabled reasons, confirm sheet and result toast.
// The client-side check is UX only — the controller makes the final decision.
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useCommand } from '@/hooks/useCommand';
import { useNow } from '@/hooks/useNow';
import { motorAction, type StartBlock } from '@/lib/level';
import { formatCountdown } from '@/lib/time';
import { showToast } from '@/store/toastStore';
import type { CommandName, DeviceConfig, DeviceState } from '@/types/aquasense';
import { ConfirmSheet } from './ConfirmSheet';
import { AppButton } from './ui';

export function MotorButton({
  deviceId,
  state,
  config,
  now: externalNow,
}: {
  deviceId: string;
  state: DeviceState | null;
  config: DeviceConfig | null;
  now?: number;
}) {
  const { t } = useTranslation();
  const { send, pending } = useCommand(deviceId, config?.minOffSec);
  const [confirm, setConfirm] = useState<CommandName | null>(null);
  const isResting = state?.mode === 'RESTING' && state.restEndsAt != null;
  const localNow = useNow(externalNow == null && isResting ? 1000 : 15_000);
  const now = externalNow ?? localNow;

  const action = motorAction(state, config, now);

  const blockText = (b: StartBlock): string => {
    switch (b.kind) {
      case 'fault':
        return t('home.block.fault', { fault: t(`fault.short.${b.fault}`) });
      case 'resting':
        return t('home.block.resting', { time: formatCountdown(b.remainingSec) });
      default:
        return t(`home.block.${b.kind}`);
    }
  };

  const run = async (cmd: CommandName) => {
    setConfirm(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    const r = await send(cmd);
    if (r.status === 'done') {
      const key =
        cmd === 'motor_on' ? 'toastStarted' : cmd === 'motor_off' ? 'toastStopped' : 'toastReset';
      showToast(t(`home.${key}`), 'success');
    } else if (r.errorCode) {
      showToast(t(`errors.${r.errorCode}`), 'error');
    } else if (r.status === 'rejected') {
      showToast(t('home.toastRejected', { reason: t(`reason.${r.reason ?? 'unknown'}`) }), 'error');
    } else {
      showToast(t('home.toastTimeout'), 'error');
    }
  };

  let button;
  if (action.action === 'stop') {
    button = (
      <AppButton
        variant="outline"
        icon="stop-circle-outline"
        label={t('home.stopMotor')}
        loading={pending === 'motor_off'}
        onPress={() => setConfirm('motor_off')}
      />
    );
  } else if (action.action === 'reset_fault') {
    button = (
      <AppButton
        variant="primary"
        icon="restart"
        label={t('home.resetFault')}
        loading={pending === 'reset_fault'}
        onPress={() => setConfirm('reset_fault')}
      />
    );
  } else {
    const blocked = action.action === 'blocked';
    button = (
      <AppButton
        variant="primary"
        icon={blocked ? 'lock-outline' : 'play-circle-outline'}
        label={t('home.startMotor')}
        sub={blocked ? blockText(action.block) : undefined}
        disabled={blocked}
        loading={pending === 'motor_on'}
        onPress={() => setConfirm('motor_on')}
      />
    );
  }

  const sheet =
    confirm === 'motor_on'
      ? {
          title: t('home.confirmStartTitle'),
          message: t('home.confirmStart', { stop: config?.stopPct ?? 95 }),
          label: t('home.startMotor'),
          variant: 'primary' as const,
        }
      : confirm === 'motor_off'
        ? {
            title: t('home.confirmStopTitle'),
            message: t('home.confirmStop'),
            label: t('home.stopMotor'),
            variant: 'danger' as const,
          }
        : {
            title: t('home.confirmResetTitle'),
            message: t('home.confirmReset'),
            label: t('home.resetFault'),
            variant: 'primary' as const,
          };

  return (
    <View style={styles.wrap}>
      {button}
      <ConfirmSheet
        visible={confirm != null}
        title={sheet.title}
        message={sheet.message}
        confirmLabel={sheet.label}
        variant={sheet.variant}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void run(confirm)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
});
