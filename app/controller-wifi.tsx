// Connect the controller to home Wi-Fi from inside the app (spec 7.2 A4). The phone joins the
// controller's setup hotspot by itself, the controller lists the Wi-Fi networks it can see, the
// customer picks one and types its password, the controller tests it, and the phone goes back to
// its normal internet. No browser, no IP address. Phones that cannot do this (Android 9 or older,
// iPhone, Expo Go) get the manual steps with the controller's setup page instead.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';

import { Screen, SubHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { AppButton, FieldMessage, Muted, Row, TextField } from '@/components/ui';
import { useDeviceState } from '@/hooks/useDeviceState';
import { DEVICE_ID_RE } from '@/lib/validation';
import { USE_MOCK } from '@/services';
import { enterSetupFlow, leaveSetupFlow } from '@/services/appUpdates';
import {
  ControllerWifiFailure,
  HOTSPOT_KEY_RE,
  controllerApi,
  hotspotName,
  inAppWifiSupported,
  joinHotspot,
  leaveHotspot,
  rememberHotspotKey,
  savedHotspotKey,
  type WifiNetwork,
} from '@/services/controllerWifi';
import { useTheme } from '@/theme';

type Phase = 'start' | 'joining' | 'networks' | 'password' | 'testing' | 'done';

function signalIcon(rssi: number) {
  if (rssi >= -55) return 'wifi-strength-4' as const;
  if (rssi >= -67) return 'wifi-strength-3' as const;
  if (rssi >= -78) return 'wifi-strength-2' as const;
  return 'wifi-strength-1' as const;
}

export default function ControllerWifiScreen() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const params = useLocalSearchParams<{ deviceId?: string }>();
  const deviceId =
    typeof params.deviceId === 'string' && DEVICE_ID_RE.test(params.deviceId)
      ? params.deviceId
      : null;
  const supported = inAppWifiSupported();

  const [phase, setPhase] = useState<Phase>('start');
  const [key, setKey] = useState('');
  const [networks, setNetworks] = useState<WifiNetwork[]>([]);
  const [scanning, setScanning] = useState(false);
  const [ssid, setSsid] = useState('');
  const [secure, setSecure] = useState(true);
  const [typedName, setTypedName] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [doneAt, setDoneAt] = useState(0);
  const [baselineAt, setBaselineAt] = useState<number | null>(null);
  const joined = useRef(false);
  const mounted = useRef(true);

  // The hotspot password from the QR code, if this phone scanned it
  useEffect(() => {
    if (!deviceId) return;
    void savedHotspotKey(deviceId).then((k) => k && setKey((cur) => cur || k));
  }, [deviceId]);

  // Never leave the phone stuck on the controller's hotspot (no internet there)
  useEffect(() => {
    enterSetupFlow();
    return () => {
      mounted.current = false;
      leaveSetupFlow();
      if (joined.current) void leaveHotspot();
    };
  }, []);

  // After the controller has the home Wi-Fi: wait for its first report through the internet
  const { state } = useDeviceState(deviceId);
  const freshByClock = state != null && state.updatedAt >= doneAt - 5_000;
  const freshByBaseline = state != null && baselineAt !== null && state.updatedAt > baselineAt;
  const online = phase === 'done' && (freshByClock || freshByBaseline);

  const fail = (e: unknown) => {
    const code = e instanceof ControllerWifiFailure ? e.code : 'no_answer';
    setError(t(`ctrlWifi.err.${code}`, { name: deviceId ? hotspotName(deviceId) : '' }));
  };

  const scan = async (k: string) => {
    setScanning(true);
    setError(null);
    try {
      const found = await controllerApi.scan(k);
      if (!mounted.current) return;
      setNetworks(found);
    } catch (e) {
      if (!mounted.current) return;
      fail(e);
    } finally {
      if (mounted.current) setScanning(false);
    }
  };

  const start = async () => {
    if (!deviceId) return;
    const k = key.trim().toLowerCase();
    if (!HOTSPOT_KEY_RE.test(k)) {
      setError(t('ctrlWifi.keyFormat'));
      return;
    }
    setError(null);
    setPhase('joining');
    try {
      await joinHotspot(deviceId, k);
      if (!mounted.current) {
        void leaveHotspot();
        return;
      }
      joined.current = true;
      await controllerApi.info(k); // checks the password before going on
      if (!mounted.current) return;
      await rememberHotspotKey(deviceId, k);
      if (!mounted.current) return;
      setKey(k);
      setPhase('networks');
      await scan(k);
    } catch (e) {
      if (joined.current) await leaveHotspot();
      joined.current = false;
      if (!mounted.current) return;
      setPhase('start');
      fail(e);
    }
  };

  const pick = (n: WifiNetwork | null) => {
    setSsid(n?.ssid ?? '');
    setSecure(n?.secure ?? true);
    setTypedName(n == null);
    setPassword('');
    setError(null);
    setPhase('password');
  };

  const connect = async () => {
    const name = ssid.trim();
    if (!name) {
      setError(t('ctrlWifi.nameRequired'));
      return;
    }
    if (secure && password.length < 8) {
      setError(t('ctrlWifi.passwordShort'));
      return;
    }
    setBaselineAt(state?.updatedAt ?? 0);
    setError(null);
    setPhase('testing');
    try {
      const result = await controllerApi.connectHome(key, name, secure ? password : '');
      if (!mounted.current) return;
      if (result !== 'connected') {
        setPhase('password');
        setError(t('ctrlWifi.err.test_failed', { name }));
        return;
      }
      await controllerApi.finish(key).catch(() => undefined); // closes the setup hotspot
      await leaveHotspot();
      joined.current = false;
      if (!USE_MOCK) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { goOnline } = require('@react-native-firebase/database') as typeof import('@react-native-firebase/database');
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { firebase } = require('@/services/firebase') as typeof import('@/services/firebase');
          goOnline(firebase.db);
        } catch {
          // ignore if Firebase isn't initialized in this mode
        }
      }
      if (!mounted.current) return;
      setDoneAt(Date.now());
      setPhase('done');
    } catch (e) {
      if (!mounted.current) return;
      setPhase('password');
      fail(e);
    }
  };

  const header = <SubHeader title={t('addDevice.wifiTitle')} />;

  if (!deviceId) {
    return (
      <Screen header={header}>
        <GlassCard>
          <Muted>{t('setup.noTank')}</Muted>
        </GlassCard>
      </Screen>
    );
  }

  // ---- phones without in-app Wi-Fi: the controller's setup page in the browser ----------
  if (!supported) {
    return (
      <Screen header={header}>
        <GlassCard style={styles.gap}>
          <Muted>{t('ctrlWifi.manualIntro')}</Muted>
          {[
            t('addDevice.wifiStep1'),
            t('addDevice.wifiStep2', { ssid: hotspotName(deviceId) }),
            t('addDevice.wifiStep3'),
            t('addDevice.wifiStep4'),
          ].map((text, i) => (
            <View key={i} style={styles.stepRow}>
              <Text style={[typography.bodyStrong, { color: colors.primary }]}>{i + 1}</Text>
              <Text style={[typography.body, styles.flex, { color: colors.text }]}>{text}</Text>
            </View>
          ))}
          <AppButton
            label={t('addDevice.openSetup')}
            icon="open-in-new"
            onPress={() => void Linking.openURL('http://192.168.4.1').catch(() => undefined)}
          />
          <Muted>{t('addDevice.setupAddress')}</Muted>
        </GlassCard>
      </Screen>
    );
  }

  return (
    <Screen header={header}>
      {(phase === 'start' || phase === 'joining') && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>
            {t('ctrlWifi.startTitle')}
          </Text>
          <Muted>{t('ctrlWifi.startBody', { name: hotspotName(deviceId) })}</Muted>
          <TextField
            label={t('ctrlWifi.keyLabel')}
            value={key}
            onChangeText={setKey}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={16}
            editable={phase === 'start'}
          />
          <FieldMessage text={error} />
          <AppButton
            icon="wifi"
            label={phase === 'joining' ? t('ctrlWifi.joining') : t('ctrlWifi.connectController')}
            onPress={() => void start()}
            loading={phase === 'joining'}
            disabled={phase === 'joining'}
          />
          <Muted>{t('ctrlWifi.androidAsks')}</Muted>
        </GlassCard>
      )}

      {phase === 'networks' && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>
            {t('ctrlWifi.pickTitle')}
          </Text>
          <Muted>{t('ctrlWifi.pickBody')}</Muted>
          {scanning && (
            <View style={styles.stepRow}>
              <ActivityIndicator color={colors.primary} />
              <Muted>{t('ctrlWifi.scanning')}</Muted>
            </View>
          )}
          {!scanning && networks.length === 0 && <Muted>{t('ctrlWifi.noneFound')}</Muted>}
          {networks.map((n, i) => (
            <Row
              key={`${n.ssid}-${i}`}
              icon={signalIcon(n.rssi)}
              label={n.ssid}
              value={n.secure ? undefined : t('ctrlWifi.open')}
              onPress={() => pick(n)}
              divider={i < networks.length - 1}
            />
          ))}
          <FieldMessage text={error} />
          <AppButton
            variant="outline"
            icon="refresh"
            label={t('ctrlWifi.rescan')}
            onPress={() => void scan(key)}
            disabled={scanning}
          />
          <AppButton
            variant="ghost"
            label={t('ctrlWifi.otherNetwork')}
            onPress={() => pick(null)}
          />
        </GlassCard>
      )}

      {(phase === 'password' || phase === 'testing') && (
        <GlassCard style={styles.gap}>
          <Text style={[typography.heading, { color: colors.text }]}>
            {typedName ? t('ctrlWifi.otherNetwork') : ssid}
          </Text>
          {typedName && (
            <TextField
              label={t('ctrlWifi.nameLabel')}
              value={ssid}
              onChangeText={setSsid}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={32}
            />
          )}
          {secure && (
            <TextField
              label={t('ctrlWifi.passwordLabel')}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={63}
            />
          )}
          <Muted>{t('ctrlWifi.only24')}</Muted>
          <FieldMessage text={error} />
          <AppButton
            label={phase === 'testing' ? t('ctrlWifi.testing') : t('ctrlWifi.connect')}
            onPress={() => void connect()}
            loading={phase === 'testing'}
            disabled={phase === 'testing'}
          />
          {phase === 'password' && (
            <AppButton
              variant="ghost"
              label={t('setup.back')}
              onPress={() => {
                setError(null);
                setPhase('networks');
              }}
            />
          )}
        </GlassCard>
      )}

      {phase === 'done' && (
        <GlassCard style={styles.center}>
          {online ? (
            <MaterialCommunityIcons name="check-circle" size={48} color={colors.primary} />
          ) : (
            <ActivityIndicator size="large" color={colors.primary} />
          )}
          <Text style={[typography.heading, { color: colors.text }]}>
            {online ? t('ctrlWifi.onlineTitle') : t('ctrlWifi.savedTitle')}
          </Text>
          <Muted>{online ? t('ctrlWifi.onlineBody') : t('ctrlWifi.savedBody')}</Muted>
          {online && state?.setupDone === false && (
            <AppButton
              icon="tune-vertical"
              label={t('setup.start')}
              onPress={() => router.replace({ pathname: '/tank-setup', params: { deviceId } })}
              style={styles.stretch}
            />
          )}
          <AppButton
            variant={online && state?.setupDone === false ? 'ghost' : undefined}
            label={t('addDevice.goHome')}
            onPress={() => router.dismissTo('/')}
            style={styles.stretch}
          />
        </GlassCard>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: 12 },
  center: { alignItems: 'center', gap: 12 },
  stretch: { alignSelf: 'stretch' },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
