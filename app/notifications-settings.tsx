// Notification settings — spec 7.6 T5. Stored locally until phase 6 syncs them to Firebase.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { useLoop } from '@/hooks/useLoop';
import { AppButton, SwitchRow, type IconName } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { showToast } from '@/store/toastStore';
import {
  enablePushNotifications,
  notificationsAllowed,
  readNotificationSettings,
  saveNotificationSettings,
  supportsPushNotifications,
} from '@/services/pushNotifications';
import { USE_MOCK } from '@/services';
import { DEFAULT_NOTIFICATION_PREFS, useAppStore } from '@/store/appStore';
import { font, useTheme } from '@/theme';
import type { NotificationPrefs } from '@/types/aquasense';

const ITEMS: { key: keyof NotificationPrefs; icon: IconName }[] = [
  { key: 'tankFull', icon: 'check-circle-outline' },
  { key: 'motorStarted', icon: 'water-outline' },
  { key: 'faults', icon: 'alert-outline' },
  { key: 'batteryLow', icon: 'battery-alert-variant-outline' },
  { key: 'deviceOffline', icon: 'wifi-off' },
  { key: 'leak', icon: 'water-alert-outline' },
  { key: 'pumpHealth', icon: 'speedometer-slow' },
];

function SwingingBell() {
  const { colors } = useTheme();
  const p = useLoop(2800);
  const style = useAnimatedStyle(() => {
    // a few damped swings, then rest
    const t = p.value;
    const angle = t < 0.5 ? 16 * Math.sin(t * 2 * Math.PI * 4) * (1 - t * 2) : 0;
    return { transform: [{ translateY: -18 }, { rotate: `${angle}deg` }, { translateY: 18 }] };
  });
  return (
    <Animated.View style={style}>
      <MaterialCommunityIcons name="bell-outline" size={46} color={colors.primary} />
    </Animated.View>
  );
}

export default function NotificationSettingsScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { user } = useAuth();
  const userId = user?.uid ?? null;
  const prefs = useAppStore((s) => s.notificationPrefs);
  const setPref = useAppStore((s) => s.setNotificationPref);
  const count = ITEMS.filter((i) => prefs[i.key]).length;
  const [pushEnabled, setPushEnabled] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const dirtyRef = useRef<Set<keyof NotificationPrefs>>(new Set());

  useEffect(() => {
    let active = true;
    dirtyRef.current.clear();
    void notificationsAllowed()
      .then((allowed) => {
        if (active) setPushEnabled(allowed);
      })
      .catch(() => undefined);
    if (userId && !USE_MOCK) {
      void readNotificationSettings(userId)
        .then(({ prefs: saved }) => {
          if (!active) return;
          // alerts added later (leak, pump health) are on until switched off
          const effective = { ...DEFAULT_NOTIFICATION_PREFS, ...saved };
          for (const item of ITEMS) {
            if (!dirtyRef.current.has(item.key)) setPref(item.key, effective[item.key]);
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [userId, setPref]);

  const enable = async () => {
    if (!userId) return;
    setEnabling(true);
    try {
      const result = await enablePushNotifications(userId);
      setPushEnabled(result === 'enabled');
      if (result === 'enabled') await saveNotificationSettings(userId, prefs);
      if (result === 'denied') showToast(t('notifications.permissionDenied'), 'error');
    } catch {
      showToast(t('errors.network'), 'error');
    } finally {
      setEnabling(false);
    }
  };

  return (
    <Screen header={<SubHeader title={t('notifications.title')} />}>
      <View style={styles.bellWrap}>
        <GlassCard style={styles.bell} padded={false} radius={48}>
          <SwingingBell />
          <View style={[styles.badge, { backgroundColor: colors.danger }]}>
            <Text style={styles.badgeText}>{count}</Text>
          </View>
        </GlassCard>
      </View>
      <GlassCard style={styles.statusCard}>
        {!supportsPushNotifications() ? (
          <Text style={[styles.statusText, { color: colors.textMuted }]}>
            {t('notifications.developmentBuildRequired')}
          </Text>
        ) : pushEnabled ? (
          <Text style={[styles.statusText, { color: colors.primary }]}>
            {t('notifications.pushEnabled')}
          </Text>
        ) : (
          <>
            <Text style={[styles.statusText, { color: colors.textMuted }]}>
              {t('notifications.enableIntro')}
            </Text>
            <AppButton
              label={t('notifications.enable')}
              icon="bell-check-outline"
              onPress={() => void enable()}
              loading={enabling}
              style={styles.enableButton}
            />
          </>
        )}
      </GlassCard>
      <GlassCard style={styles.list}>
        {ITEMS.map((i, n) => (
          <SwitchRow
            key={i.key}
            icon={i.icon}
            label={t(`notifications.${i.key}`)}
            value={prefs[i.key]}
            onValueChange={(v) => {
              dirtyRef.current.add(i.key);
              const next = { ...useAppStore.getState().notificationPrefs, [i.key]: v };
              setPref(i.key, v);
              if (userId) {
                void saveNotificationSettings(userId, next).catch(() =>
                  showToast(t('errors.network'), 'error'),
                );
              }
            }}
            divider={n < ITEMS.length - 1}
          />
        ))}
      </GlassCard>
    </Screen>
  );
}

const styles = StyleSheet.create({
  bellWrap: { alignItems: 'center', paddingVertical: 8 },
  bell: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 16,
    right: 16,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#FFFFFF', fontSize: 11, ...font('700') },
  list: { paddingVertical: 0 },
  statusCard: { gap: 10 },
  statusText: { textAlign: 'center' },
  enableButton: { alignSelf: 'stretch' },
});
