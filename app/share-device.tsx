// Family / multi-user tank sharing — owner invites members with Control or View-only access.
import Constants from 'expo-constants';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { QrCode } from '@/components/QrCode';
import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { AppButton, IconTile, Muted, Pill, Segmented } from '@/components/ui';
import {
  useDeviceActions,
  useDeviceMembers,
  useSelectedDevice,
  useShareInvite,
} from '@/hooks/useDevices';
import { buildJoinUrl } from '@/lib/joinLink';
import { errorCode } from '@/services';
import { showToast } from '@/store/toastStore';
import { font, useTheme } from '@/theme';
import type { DeviceMember, MemberRole } from '@/types/aquasense';

export default function ShareDeviceScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const { deviceId, info, role } = useSelectedDevice();
  const { members } = useDeviceMembers(role === 'owner' ? deviceId : null);
  const { invite } = useShareInvite(role === 'owner' ? deviceId : null);
  const { createShareInvite, revokeShareInvite, updateMemberRole, removeMember } =
    useDeviceActions();

  const [pickedRole, setPickedRole] = useState<MemberRole>('control');
  const [busy, setBusy] = useState(false);
  const [toRemove, setToRemove] = useState<DeviceMember | null>(null);

  if (!deviceId || !info || role !== 'owner') {
    return (
      <Screen header={<SubHeader title={t('share.title')} />}>
        <GlassCard>
          <Muted>{t('share.ownerOnly')}</Muted>
        </GlassCard>
      </Screen>
    );
  }

  const activeRole = invite?.role ?? pickedRole;
  const isDevApp = Constants.expoConfig?.scheme === 'aquasense-dev';
  const joinUrl = invite ? buildJoinUrl(deviceId, invite.code, isDevApp) : '';

  const generateInvite = async (nextRole: MemberRole) => {
    if (busy) return;
    setBusy(true);
    try {
      await createShareInvite(deviceId, nextRole);
      showToast(t('share.codeReady'), 'success');
    } catch (e) {
      showToast(t(`errors.${errorCode(e)}`), 'error');
    } finally {
      setBusy(false);
    }
  };

  const turnOffInvite = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await revokeShareInvite(deviceId);
    } catch (e) {
      showToast(t(`errors.${errorCode(e)}`), 'error');
    } finally {
      setBusy(false);
    }
  };

  const shareMessage = () => {
    if (!invite) return;
    void Share.share({
      message: t('share.inviteMessage', {
        name: info.name,
        deviceId,
        code: invite.code,
        url: joinUrl,
        role: invite.role === 'control' ? t('share.roleControl') : t('share.roleView'),
      }),
    }).catch(() => undefined);
  };

  const toggleMemberRole = async (m: DeviceMember) => {
    const next: MemberRole = m.role === 'control' ? 'view' : 'control';
    try {
      await updateMemberRole(deviceId, m.uid, next);
      showToast(t('share.roleUpdated'), 'success');
    } catch (e) {
      showToast(t(`errors.${errorCode(e)}`), 'error');
    }
  };

  const confirmRemove = async () => {
    if (!toRemove) return;
    const m = toRemove;
    setToRemove(null);
    try {
      await removeMember(deviceId, m.uid);
      showToast(t('share.memberRemoved'), 'info');
    } catch (e) {
      showToast(t(`errors.${errorCode(e)}`), 'error');
    }
  };

  return (
    <Screen header={<SubHeader title={t('share.title')} />}>
      <GlassCard style={styles.card} enter={0}>
        <View style={styles.headRow}>
          <IconTile name="account-multiple-plus-outline" />
          <View style={styles.flex}>
            <Text style={[typography.heading, { color: colors.text }]}>
              {t('share.inviteTitle')}
            </Text>
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {t('share.inviteBody', { name: info.name })}
            </Text>
          </View>
        </View>

        <Segmented<MemberRole>
          label={t('share.accessLabel')}
          value={activeRole}
          onChange={(next) => {
            setPickedRole(next);
            if (invite && invite.role !== next) void generateInvite(next);
          }}
          options={[
            { value: 'control', label: t('share.roleControl') },
            { value: 'view', label: t('share.roleView') },
          ]}
        />
        <Text style={[typography.caption, { color: colors.textMuted }]}>
          {activeRole === 'control' ? t('share.roleControlDesc') : t('share.roleViewDesc')}
        </Text>

        {invite ? (
          <View style={styles.invitePreview}>
            <QrCode value={joinUrl} size={176} />
            <Text style={[typography.caption, { color: colors.textMuted, textAlign: 'center' }]}>
              {t('share.scanHint')}
            </Text>
            <View style={[styles.codeBox, { backgroundColor: colors.surfaceAlt }]}>
              <View style={styles.codeItem}>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {t('addDevice.deviceIdLabel')}
                </Text>
                <Text selectable style={[typography.title, font('700'), { color: colors.text }]}>
                  {deviceId}
                </Text>
              </View>
              <View style={styles.codeItem}>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {t('share.codeLabel')}
                </Text>
                <Text selectable style={[typography.title, font('700'), { color: colors.primary }]}>
                  {invite.code}
                </Text>
              </View>
            </View>
          </View>
        ) : null}

        {invite ? (
          <View style={styles.actions}>
            <AppButton
              icon="share-variant-outline"
              label={t('share.sendInvite')}
              onPress={shareMessage}
            />
            <View style={styles.rowBtns}>
              <AppButton
                variant="outline"
                label={t('share.newCode')}
                onPress={() => void generateInvite(activeRole)}
                loading={busy}
                style={styles.flex}
              />
              <AppButton
                variant="ghost"
                label={t('share.turnOffCode')}
                onPress={() => void turnOffInvite()}
                disabled={busy}
                style={styles.flex}
              />
            </View>
          </View>
        ) : (
          <AppButton
            icon="key-outline"
            label={t('share.createCode')}
            onPress={() => void generateInvite(pickedRole)}
            loading={busy}
          />
        )}
      </GlassCard>

      <GlassCard style={styles.card} enter={1}>
        <Text style={[typography.heading, { color: colors.text }]}>
          {t('share.membersTitle', { n: members.length })}
        </Text>
        {members.length === 0 ? (
          <Muted>{t('share.noMembers')}</Muted>
        ) : (
          members.map((m) => (
            <View
              key={m.uid}
              style={[styles.memberRow, { borderTopColor: colors.border }]}
            >
              <View style={styles.memberTop}>
                <View style={styles.flex}>
                  <Text style={[typography.bodyStrong, { color: colors.text }]} numberOfLines={1}>
                    {m.name || m.email || m.uid}
                  </Text>
                  {m.name && m.email ? (
                    <Text style={[typography.caption, { color: colors.textMuted }]} numberOfLines={1}>
                      {m.email}
                    </Text>
                  ) : null}
                </View>
                <Pill
                  label={m.role === 'control' ? t('share.roleControl') : t('share.roleView')}
                  color={m.role === 'control' ? colors.primary : colors.textMuted}
                  bg={m.role === 'control' ? colors.primarySoft : colors.surfaceAlt}
                />
              </View>
              <View style={styles.rowBtns}>
                <AppButton
                  variant="outline"
                  label={
                    m.role === 'control' ? t('share.makeViewOnly') : t('share.makeControl')
                  }
                  onPress={() => void toggleMemberRole(m)}
                  style={styles.flex}
                />
                <AppButton
                  variant="ghost"
                  label={t('settings.remove')}
                  onPress={() => setToRemove(m)}
                  style={styles.flex}
                />
              </View>
            </View>
          ))
        )}
      </GlassCard>

      <ConfirmSheet
        visible={toRemove != null}
        title={t('share.removeTitle')}
        message={t('share.removeBody', { who: toRemove?.name || toRemove?.email || '' })}
        confirmLabel={t('settings.remove')}
        variant="danger"
        onCancel={() => setToRemove(null)}
        onConfirm={() => void confirmRemove()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { gap: 12 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  invitePreview: { gap: 10 },
  codeBox: {
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  codeItem: { gap: 2 },
  actions: { gap: 8 },
  rowBtns: { flexDirection: 'row', gap: 8 },
  memberRow: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 10 },
  memberTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
