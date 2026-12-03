import { useEffect, useState } from 'react';

import { deviceService } from '@/services';
import { useAppStore } from '@/store/appStore';
import type { DeviceInfo, DeviceSummary } from '@/types/aquasense';

export function useDevices(): { devices: DeviceSummary[]; loading: boolean } {
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    return deviceService.subscribeMyDevices((d) => {
      setDevices(d);
      setLoading(false);
    });
  }, []);
  return { devices, loading };
}

/**
 * The device the user is looking at: the last-used one if it still exists, else the first (L4).
 */
export function useSelectedDevice(): {
  devices: DeviceSummary[];
  loading: boolean;
  deviceId: string | null;
  info: DeviceInfo | null;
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
    select,
  };
}

export function useDeviceActions() {
  return {
    claimDevice: deviceService.claimDevice.bind(deviceService),
    updateDeviceInfo: deviceService.updateDeviceInfo.bind(deviceService),
    removeDevice: deviceService.removeDevice.bind(deviceService),
    activateSetup: deviceService.activateSetup.bind(deviceService),
  };
}
