// "More" tab — spec 7.6 (T1, T2, T3, T5, T6, T7, T8; T4 lives in settings-advanced).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ElectricityForm } from '@/components/ElectricityForm';
import { SaveStatus } from '@/components/SaveStatus';
import { Screen, TabHeader } from '@/components/Screen';
import { GlassCard } from '@/components/liquid/GlassCard';
import { FlatTank } from '@/components/FlatTank';
import {
  AppButton,
  FieldMessage,
  IconTile,
  OptionSheet,
  Row,
  Stepper,
  SwitchRow,
  TextField,
} from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { applyStatus, useDeviceConfig } from '@/hooks/useDeviceConfig';
import { useDeviceActions, useSelectedDevice } from '@/hooks/useDevices';
import { useDeviceState } from '@/hooks/useDeviceState';
import { useNow } from '@/hooks/useNow';
import { useSceneActive } from '@/hooks/useSceneActive';
import { isOffline } from '@/lib/level';
import { serverNow } from '@/lib/serverTime';
import { PUMP_PRESETS, formatPrice } from '@/lib/usage';
import { LIMITS, validateConfigPatch, validateTankLitres } from '@/lib/validation';
import { AuthError, ServiceError, USE_MOCK, errorCode } from '@/services';
import { useAppStore, type LanguagePref, type ThemePref } from '@/store/appStore';
import { showToast } from '@/store/toastStore';
import { useTheme } from '@/theme';

const STEP = 5;

export default function SettingsScreen() {
  const { deviceId } = useSelectedDevice();
  return <SettingsScreenInner key={deviceId ?? 'none'} />;
}

function SettingsScreenInner() {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const compact = useWindowDimensions().width < 360;
  // More has its own colour: orange icon tiles.
  const tint = { color: colors.section.more, bg: colors.sectionSoft.more };
  const sceneActive = useSceneActive();
  const now = useNow(15_000, sceneActive);
  const { signOut, deleteAccount } = useAuth();
  const { deviceId, info, role } = useSelectedDevice();
  const isOwner = role === 'owner';
  const { state } = useDeviceState(deviceId);
  const { config, save } = useDeviceConfig(deviceId);
  const { updateDeviceInfo, removeDevice, leaveSharedDevice } = useDeviceActions();
  const themePref = useAppStore((s) => s.themePref);
  const setThemePref = useAppStore((s) => s.setThemePref);
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);

  // ---- T1 tank name + size (tap the tank card to edit)
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [litresText, setLitresText] = useState<string | null>(null);
  const [infoErrors, setInfoErrors] = useState<{ name?: string; tankLitres?: string }>({});
  const [savingInfo, setSavingInfo] = useState(false);
  const nameValue = name ?? info?.name ?? '';
  const litresValue = litresText ?? (info ? String(info.tankLitres) : '');

  const closeEdit = () => {
    setEditing(false);
    setName(null);
    setLitresText(null);
    setInfoErrors({});
  };

  const saveInfo = async () => {
    if (!deviceId) return;
    const litres = Number(litresValue);
    const errs: { name?: string; tankLitres?: string } = {};
    if (!nameValue.trim()) errs.name = 'validation.nameRequired';
    const le =
      Number.isFinite(litres) && litresValue.trim()
        ? validateTankLitres(litres)
        : 'validation.numberRequired';
    if (le) errs.tankLitres = le;
    setInfoErrors(errs);
    if (errs.name || errs.tankLitres) return;
    setSavingInfo(true);
    try {
      await updateDeviceInfo(deviceId, { name: nameValue.trim(), tankLitres: litres });
      closeEdit();
    } catch (e) {
      if (e instanceof ServiceError && e.fields) setInfoErrors(e.fields);
      else showToast(t(`errors.${errorCode(e)}`), 'error');
    } finally {
      setSavingInfo(false);
    }
  };

  // ---- pump size + electricity price (Usage screen cost); tap the row to edit
  const [editingPump, setEditingPump] = useState(false);
  const pumpPreset = PUMP_PRESETS.find((p) => p.watts === info?.pumpWatts);
  const pumpValue =
    info?.pumpWatts && info.pricePaise != null
      ? `${pumpPreset ? `${pumpPreset.hp} HP` : `${info.pumpWatts} W`} · ${t('usage.pricePerUnit', { price: formatPrice(info.pricePaise) })}`
      : t('usage.notSet');

  // ---- T2 levels (draft until saved), T3 auto refill, T8 save status
  const [draft, setDraft] = useState<{ startPct: number; stopPct: number } | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [savingLevels, setSavingLevels] = useState(false);
  const startPct = draft?.startPct ?? config?.startPct ?? 30;
  const stopPct = draft?.stopPct ?? config?.stopPct ?? 95;
  const levelCheck = config ? validateConfigPatch(config, { startPct, stopPct }) : null;
  const levelError =
    levelCheck && !levelCheck.ok
      ? (levelCheck.errors.stopPct ?? levelCheck.errors.startPct)
      : undefined;

  const setLevels = (s: number, p: number) =>
    setDraft({
      startPct: Math.min(LIMITS.startPctMax, Math.max(LIMITS.startPctMin, s)),
      stopPct: Math.min(LIMITS.stopPctMax, Math.max(LIMITS.stopPctMin, p)),
    });

  const saveConfig = async (patch: Parameters<typeof save>[0]) => {
    try {
      const at = serverNow();
      await save(patch);
      setSavedAt(at);
      return true;
    } catch (e) {
      const msg = e instanceof ServiceError && e.fields ? Object.values(e.fields)[0] : undefined;
      showToast(msg ? t(msg) : t(`errors.${errorCode(e)}`), 'error');
      return false;
    }
  };

  const saveLevels = async () => {
    if (!draft) return;
    setSavingLevels(true);
    if (await saveConfig({ startPct, stopPct })) setDraft(null);
    setSavingLevels(false);
  };

  // ---- sheets
  const [confirm, setConfirm] = useState<
    'advanced' | 'remove' | 'leave' | 'logout' | 'deleteAccount' | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  // App-store requirement: delete the account from inside the app.
  const doDeleteAccount = async () => {
    setConfirm(null);
    setDeleting(true);
    try {
      await deleteAccount();
      showToast(t('settings.deleteAccountDone'), 'success');
    } catch (e) {
      if (e instanceof AuthError && e.code === 'cancelled') {
        // closed the Google / Apple sheet: nothing deleted, nothing to say
      } else if (e instanceof AuthError && e.code === 'reauth_required') {
        showToast(t('auth.errors.reauth_required'), 'error');
        void signOut();
      } else {
        showToast(t(`auth.errors.${e instanceof AuthError ? e.code : 'unknown'}`), 'error');
      }
    } finally {
      setDeleting(false);
    }
  };
  const [picker, setPicker] = useState<'language' | 'theme' | null>(null);

  const doRemove = async () => {
    setConfirm(null);
    if (!deviceId) return;
    try {
      await removeDevice(deviceId);
    } catch (e) {
      showToast(t(`errors.${errorCode(e)}`), 'error');
    }
  };
  const doLeave = async () => {
    setConfirm(null);
    if (!deviceId) return;
    try {
      await leaveSharedDevice(deviceId);
      showToast(t('share.leftTank'), 'info');
    } catch (e) {
      showToast(t(`errors.${errorCode(e)}`), 'error');
    }
  };

  const languageOptions: { value: LanguagePref; label: string }[] = [
    { value: 'system', label: t('settings.languageSystem') },
    { value: 'en', label: t('languages.en') },
    { value: 'kn', label: t('languages.kn') },
    { value: 'hi', label: t('languages.hi') },
  ];
  const themeOptions: { value: ThemePref; label: string }[] = [
    { value: 'system', label: t('settings.themeSystem') },
    { value: 'light', label: t('settings.themeLight') },
    { value: 'dark', label: t('settings.themeDark') },
  ];
  const online = !isOffline(state, now);

  return (
    <Screen header={<TabHeader title={t('tabs.more')} />}>
      {info && deviceId && (
        <GlassCard enter={0} style={styles.gap}>
          <Pressable
            onPress={() => isOwner && (editing ? closeEdit() : setEditing(true))}
            disabled={!isOwner}
            accessibilityRole={isOwner ? 'button' : 'header'}
            accessibilityLabel={
              isOwner ? `${info.name}, ${info.tankLitres} L, ${t('settings.editTank')}` : info.name
            }
            style={styles.tankRow}
          >
            <IconTile
              name="storage-tank-outline"
              size={48}
              color="#FFFFFF"
              bg={colors.section.more}
            />
            <View style={styles.flex}>
              <Text style={[typography.heading, { color: colors.text }]} numberOfLines={1}>
                {info.name}
              </Text>
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {t('home.litres', { n: info.tankLitres.toLocaleString('en-IN') })}
                {!isOwner
                  ? ` · ${role === 'control' ? t('share.sharedControl') : t('share.sharedView')}`
                  : ''}
              </Text>
            </View>
            <View
              style={[styles.dot, { backgroundColor: online ? colors.success : colors.offline }]}
              accessibilityLabel={online ? t('home.statusOnline') : t('home.statusOffline')}
            />
            {isOwner && (
              <MaterialCommunityIcons
                name={editing ? 'chevron-up' : 'pencil-outline'}
                size={20}
                color={colors.textMuted}
              />
            )}
          </Pressable>
          {isOwner && editing && (
            <>
              <TextField
                label={t('settings.name')}
                value={nameValue}
                onChangeText={setName}
                maxLength={40}
                error={infoErrors.name ? t(infoErrors.name) : null}
              />
              <TextField
                label={t('settings.capacity')}
                value={litresValue}
                onChangeText={(v) => setLitresText(v.replace(/\D/g, ''))}
                keyboardType="number-pad"
                suffix="L"
                error={infoErrors.tankLitres ? t(infoErrors.tankLitres) : null}
              />
              <AppButton
                label={t('common.save')}
                onPress={() => void saveInfo()}
                loading={savingInfo}
              />
            </>
          )}
        </GlassCard>
      )}

      {info && deviceId && isOwner && (
        <GlassCard enter={1} style={editingPump ? styles.gap : styles.list}>
          <Row
            tint={tint}
            icon="lightning-bolt-outline"
            label={t('usage.pumpRow')}
            value={pumpValue}
            onPress={() => setEditingPump((e) => !e)}
            right={
              <MaterialCommunityIcons
                name={editingPump ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={colors.textMuted}
              />
            }
            divider={editingPump}
          />
          {editingPump && (
            <ElectricityForm
              key={`${info.pumpWatts}-${info.pricePaise}`}
              deviceId={deviceId}
              info={info}
              onSaved={() => setEditingPump(false)}
            />
          )}
        </GlassCard>
      )}

      {deviceId && isOwner && state?.setupDone === false && (
        <GlassCard enter={1} style={styles.gap}>
          <Text style={[typography.bodyStrong, { color: colors.text }]}>
            {t('setup.finishTitle')}
          </Text>
          <Text style={[typography.caption, { color: colors.textMuted }]}>
            {t('setup.finishBody')}
          </Text>
          <AppButton
            icon="tune-vertical"
            label={t('setup.start')}
            onPress={() => router.push({ pathname: '/tank-setup', params: { deviceId } })}
          />
        </GlassCard>
      )}

      {!config && deviceId && isOwner && state?.setupDone !== false && (
        <GlassCard enter={1} style={styles.waiting}>
          <MaterialCommunityIcons name="timer-sand" size={24} color={colors.textMuted} />
          <View style={styles.flex}>
            <Text style={[typography.bodyStrong, { color: colors.text }]}>
              {t('settings.waitingTitle')}
            </Text>
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {t('settings.waitingBody')}
            </Text>
          </View>
        </GlassCard>
      )}

      {config && isOwner && (
        <GlassCard enter={1} style={styles.gap}>
          <View style={[styles.levels, compact && styles.levelsCompact]}>
            <FlatTank
              level={state?.levelPct ?? null}
              width={104}
              stopPct={stopPct}
              startPct={startPct}
              active={sceneActive}
            />
            <View style={[styles.steppers, compact && styles.steppersCompact]}>
              <Stepper
                label={t('settings.startLevel')}
                value={`${startPct} %`}
                valueColor={colors.refillLine}
                onMinus={() => setLevels(startPct - STEP, stopPct)}
                onPlus={() => setLevels(startPct + STEP, stopPct)}
                minusDisabled={startPct <= LIMITS.startPctMin}
                plusDisabled={startPct >= LIMITS.startPctMax}
              />
              <Stepper
                label={t('settings.stopLevel')}
                value={`${stopPct} %`}
                valueColor={colors.stopLine}
                onMinus={() => setLevels(startPct, stopPct - STEP)}
                onPlus={() => setLevels(startPct, stopPct + STEP)}
                minusDisabled={stopPct <= LIMITS.stopPctMin}
                plusDisabled={stopPct >= LIMITS.stopPctMax}
              />
            </View>
          </View>
          <FieldMessage text={levelError ? t(levelError) : null} />
          {draft && (
            <AppButton
              label={t('common.save')}
              onPress={() => void saveLevels()}
              loading={savingLevels}
              disabled={!!levelError}
            />
          )}
          <SaveStatus status={applyStatus(savedAt, state, now)} />
        </GlassCard>
      )}

      <GlassCard enter={2} style={styles.list}>
        {config && isOwner && (
          <SwitchRow
            tint={tint}
            icon="autorenew"
            label={t('settings.autoRefill')}
            value={config.autoRefill}
            onValueChange={(v) => void saveConfig({ autoRefill: v })}
          />
        )}
        <Row
          tint={tint}
          icon="bell-outline"
          label={t('settings.notifications')}
          onPress={() => router.push('/notifications-settings')}
        />
        {deviceId && isOwner && (
          <Row
            tint={tint}
            icon="account-multiple-plus-outline"
            label={t('share.title')}
            onPress={() => router.push('/share-device')}
          />
        )}
        {deviceId && isOwner && (
          <Row
            tint={tint}
            icon="tune-vertical"
            label={t('settings.advanced')}
            onPress={() => setConfirm('advanced')}
          />
        )}
        {deviceId && role !== 'view' && !USE_MOCK && (
          <Row
            tint={tint}
            icon="wifi"
            label={t('addDevice.wifiTitle')}
            onPress={() => router.push({ pathname: '/controller-wifi', params: { deviceId } })}
          />
        )}
        <Row
          tint={tint}
          icon="translate"
          label={t('more.changeLanguage')}
          value={languageOptions.find((o) => o.value === language)?.label}
          onPress={() => setPicker('language')}
        />
        <Row
          tint={tint}
          icon="theme-light-dark"
          label={t('more.appearance')}
          value={themeOptions.find((o) => o.value === themePref)?.label}
          onPress={() => setPicker('theme')}
          divider={false}
        />
      </GlassCard>

      <GlassCard enter={3} style={styles.list}>
        <Row
          tint={tint}
          icon="plus"
          label={t('settings.addDevice')}
          onPress={() => router.push('/add-device')}
        />
        <Row
          tint={tint}
          icon="play-circle-outline"
          label={t('more.howItWorks')}
          onPress={() => router.push('/how-it-works')}
        />
        <Row
          tint={tint}
          icon="information-outline"
          label={t('more.help')}
          onPress={() => router.push('/about')}
        />
        <Row
          tint={tint}
          icon="logout"
          label={t('settings.logout')}
          onPress={() => setConfirm('logout')}
        />
        {deviceId && (
          <Row
            tint={tint}
            icon="trash-can-outline"
            danger
            label={isOwner ? t('settings.removeDevice') : t('share.leaveTank')}
            onPress={() => setConfirm(isOwner ? 'remove' : 'leave')}
          />
        )}
        <Row
          tint={tint}
          icon="account-remove-outline"
          danger
          label={deleting ? t('common.loading') : t('settings.deleteAccount')}
          onPress={() => !deleting && setConfirm('deleteAccount')}
          divider={false}
        />
      </GlassCard>

      <OptionSheet
        visible={picker === 'language'}
        title={t('more.changeLanguage')}
        options={languageOptions}
        value={language}
        onSelect={setLanguage}
        onClose={() => setPicker(null)}
      />
      <OptionSheet
        visible={picker === 'theme'}
        title={t('more.appearance')}
        options={themeOptions}
        value={themePref}
        onSelect={setThemePref}
        onClose={() => setPicker(null)}
      />
      <ConfirmSheet
        visible={confirm === 'advanced'}
        title={t('settings.showAdvancedTitle')}
        message={t('settings.showAdvancedBody')}
        confirmLabel={t('settings.show')}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          router.push('/settings-advanced');
        }}
      />
      <ConfirmSheet
        visible={confirm === 'remove'}
        title={t('settings.removeTitle')}
        message={t('settings.removeBody', { name: info?.name ?? '' })}
        confirmLabel={t('settings.remove')}
        variant="danger"
        onCancel={() => setConfirm(null)}
        onConfirm={() => void doRemove()}
      />
      <ConfirmSheet
        visible={confirm === 'leave'}
        title={t('share.leaveTitle')}
        message={t('share.leaveBody', { name: info?.name ?? '' })}
        confirmLabel={t('share.leaveConfirm')}
        variant="danger"
        onCancel={() => setConfirm(null)}
        onConfirm={() => void doLeave()}
      />
      <ConfirmSheet
        visible={confirm === 'logout'}
        title={t('settings.logoutTitle')}
        message={t('settings.logoutBody')}
        confirmLabel={t('settings.logout')}
        variant="danger"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void signOut();
        }}
      />
      <ConfirmSheet
        visible={confirm === 'deleteAccount'}
        title={t('settings.deleteAccountTitle')}
        message={t('settings.deleteAccountBody')}
        confirmLabel={t('settings.deleteAccount')}
        variant="danger"
        onCancel={() => setConfirm(null)}
        onConfirm={() => void doDeleteAccount()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: 12 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  list: { paddingVertical: 0 },
  tankRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  levels: { flexDirection: 'row', gap: 18, alignItems: 'center' },
  steppers: { flex: 1, gap: 14 },
  levelsCompact: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
  steppersCompact: { width: '100%' },
});
