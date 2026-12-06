import { useEffect, useState } from 'react';

import { deviceService, type Unsubscribe } from '@/services';
import { useAppStore } from '@/store/appStore';
import type {
  DeviceInfo,
  DeviceMember,
  DeviceRole,
  DeviceSummary,
  ShareInvite,
} from '@/types/aquasense';
import { useSubscription } from './useSubscription';

const sharedDevices: {
  hasValue: boolean;
  devices: DeviceSummary[];
  listeners: Set<() => void>;
  unsub: Unsubscribe | null;
} = {
  hasValue: false,
  devices: [],
  listeners: new Set(),
  unsub: null,
};

export function useDevices(): { devices: DeviceSummary[]; loading: boolean } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const notify = () => setTick((t) => t + 1);
    sharedDevices.listeners.add(notify);
    if (!sharedDevices.unsub) {
      sharedDevices.unsub = deviceService.subscribeMyDevices((d) => {
        sharedDevices.hasValue = true;
        sharedDevices.devices = d;
        sharedDevices.listeners.forEach((l) => l());
      });
    } else if (sharedDevices.hasValue) {
      notify();
    }
    return () => {
      sharedDevices.listeners.delete(notify);
      if (sharedDevices.listeners.size === 0) {
        sharedDevices.unsub?.();
        sharedDevices.unsub = null;
        sharedDevices.hasValue = false;
        sharedDevices.devices = [];
      }
    };
  }, []);
  return { devices: sharedDevices.devices, loading: !sharedDevices.hasValue };
}

/**
 * The device the user is looking at: the last-used one if it still exists, else the first (L4).
 */
export function useSelectedDevice(): {
  devices: DeviceSummary[];
  loading: boolean;
  deviceId: string | null;
  info: DeviceInfo | null;
  role: DeviceRole;
  select: (id: string) => void;
} {
  const { devices, loading } = useDevices();
  const selectedId = useAppStore((s) => s.selectedDeviceId);
  const select = useAppStore((s) => s.setSelectedDevice);
  const current = devices.find((d) => d.deviceId === selectedId) ?? devices[0] ?? null;
  return {
    devices,
    loading,
    deviceId: current?.deviceId ?? null,
    info: current?.info ?? null,
    role: current?.role ?? 'owner',
    select,
  };
}

const EMPTY_MEMBERS: DeviceMember[] = [];

const subscribeMembers = (id: string, cb: (m: DeviceMember[]) => void) =>
  deviceService.subscribeMembers(id, cb);

export function useDeviceMembers(deviceId: string | null): {
  members: DeviceMember[];
  loading: boolean;
} {
  const { value, loading } = useSubscription(deviceId, 0, subscribeMembers, EMPTY_MEMBERS);
  return { members: value, loading };
}

const subscribeInvite = (id: string, cb: (i: ShareInvite | null) => void) =>
  deviceService.subscribeShareInvite(id, cb);

export function useShareInvite(deviceId: string | null): {
  invite: ShareInvite | null;
  loading: boolean;
} {
  const { value, loading } = useSubscription(deviceId, 0, subscribeInvite, null);
  return { invite: value, loading };
}

const DEVICE_ACTIONS = {
  claimDevice: deviceService.claimDevice.bind(deviceService),
  updateDeviceInfo: deviceService.updateDeviceInfo.bind(deviceService),
  removeDevice: deviceService.removeDevice.bind(deviceService),
  activateSetup: deviceService.activateSetup.bind(deviceService),
  joinSharedDevice: deviceService.joinSharedDevice.bind(deviceService),
  leaveSharedDevice: deviceService.leaveSharedDevice.bind(deviceService),
  createShareInvite: deviceService.createShareInvite.bind(deviceService),
  revokeShareInvite: deviceService.revokeShareInvite.bind(deviceService),
  updateMemberRole: deviceService.updateMemberRole.bind(deviceService),
  removeMember: deviceService.removeMember.bind(deviceService),
};

export function useDeviceActions() {
  return DEVICE_ACTIONS;
}
