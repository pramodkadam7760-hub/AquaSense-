import type { Notification } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';

import { checkAndApplyAppUpdate } from '@/services/appUpdates';
import {
  ensurePushNotificationsPrompted,
  getNotifications,
  registerIfAlreadyAllowed,
  unregisterPushNotifications,
} from '@/services/pushNotifications';
import { useAppStore } from '@/store/appStore';
import type { AuthUser } from '@/services';

export function useNotificationLifecycle(ready: boolean, user: AuthUser | null): void {
  const lastHandled = useRef<string | null>(null);
  const userId = user?.uid ?? null;

  useEffect(() => {
    if (!ready) return;
    if (!userId) {
      void unregisterPushNotifications().catch(() => undefined);
      return;
    }

    const notifications = getNotifications();
    if (!notifications) return;
    let active = true;
    notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldPlaySound: true,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
    void ensurePushNotificationsPrompted(userId).catch(() => undefined);

    const tokenSubscription = notifications.addPushTokenListener(() => {
      void registerIfAlreadyAllowed(userId, true).catch(() => undefined);
    });
    const openHome = (notification: Notification) => {
      if (!active) return;
      const id = notification.request.identifier;
      if (lastHandled.current === id) return;
      lastHandled.current = id;
      const data = notification.request.content.data as {
        deviceId?: unknown;
        appUpdate?: unknown;
      };
      if (typeof data.deviceId === 'string') {
        useAppStore.getState().setSelectedDevice(data.deviceId);
      }
      router.replace('/');
      if (data.appUpdate === true) {
        void checkAndApplyAppUpdate(true).catch(() => undefined);
      }
      void notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };

    const subscription = notifications.addNotificationResponseReceivedListener((response) => {
      openHome(response.notification);
    });
    void notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) openHome(response.notification);
    }).catch(() => undefined);

    return () => {
      active = false;
      tokenSubscription.remove();
      subscription.remove();
      notifications.setNotificationHandler(null);
    };
  }, [ready, userId]);
}
