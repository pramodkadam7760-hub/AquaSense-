// Pump size and electricity price, for the cost on the Usage screen. The pump size is picked
// from common HP sizes (typical input watts) or typed from the pump's label; the price is
// ₹ per unit (kWh), ₹0 allowed for free units. Saved on the tank, so every phone agrees.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton, TextField } from '@/components/ui';
import { useDeviceActions } from '@/hooks/useDevices';
import { DEFAULT_PRICE_PAISE, PUMP_PRESETS } from '@/lib/usage';
import { validatePricePaise, validatePumpWatts } from '@/lib/validation';
import { ServiceError, errorCode } from '@/services';
import { showToast } from '@/store/toastStore';
import { useTheme } from '@/theme';
import type { DeviceInfo } from '@/types/aquasense';

const paiseToText = (p: number) => (p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2));

/** "7", "7.5", "7.25" → paise; null when it is not a price. */
function textToPaise(text: string): number | null {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(text.trim())) return null;
  return Math.round(Number(text) * 100);
}

export function ElectricityForm({
  deviceId,
  info,
  onSaved,
}: {
  deviceId: string;
  info: DeviceInfo;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const { colors, typography, radius } = useTheme();
  const { updateDeviceInfo } = useDeviceActions();
  const [wattsText, setWattsText] = useState(info.pumpWatts ? String(info.pumpWatts) : '');
  const [priceText, setPriceText] = useState(paiseToText(info.pricePaise ?? DEFAULT_PRICE_PAISE));
  const [errors, setErrors] = useState<{ pumpWatts?: string; pricePaise?: string }>({});
  const [saving, setSaving] = useState(false);
  const watts = Number(wattsText);

  const save = async () => {
    const paise = textToPaise(priceText);
    const errs: { pumpWatts?: string; pricePaise?: string } = {};
    const we = wattsText.trim() ? validatePumpWatts(watts) : 'validation.pumpRequired';
    if (we) errs.pumpWatts = we;
    const pe = paise == null ? 'validation.priceRange' : validatePricePaise(paise);
    if (pe) errs.pricePaise = pe;
    setErrors(errs);
    if (errs.pumpWatts || errs.pricePaise || paise == null) return;
    setSaving(true);
    try {
      await updateDeviceInfo(deviceId, { pumpWatts: watts, pricePaise: paise });
      showToast(t('usage.saved'), 'success');
      onSaved?.();
    } catch (e) {
      if (e instanceof ServiceError && e.fields) setErrors(e.fields);
      else showToast(t(`errors.${errorCode(e)}`), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.gap}>
      <Text style={[typography.caption, { color: colors.textMuted }]}>{t('usage.pumpSize')}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {PUMP_PRESETS.map((p) => {
          const on = watts === p.watts;
          return (
            <Pressable
              key={p.hp}
              onPress={() => {
                setWattsText(String(p.watts));
                setErrors((e) => ({ ...e, pumpWatts: undefined }));
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${p.hp} HP, ${p.watts} W`}
              style={[
                styles.chip,
                {
                  borderRadius: radius.md,
                  backgroundColor: on ? colors.primary : colors.surfaceAlt,
                },
              ]}
            >
              <Text
                style={[typography.bodyStrong, { color: on ? colors.primaryText : colors.text }]}
              >
                {p.hp} HP
              </Text>
            </Pressable>
          );
        })}
      </View>
      <TextField
        label={t('usage.pumpWatts')}
        value={wattsText}
        onChangeText={(v) => setWattsText(v.replace(/\D/g, '').slice(0, 4))}
        keyboardType="number-pad"
        suffix="W"
        error={errors.pumpWatts ? t(errors.pumpWatts) : null}
      />
      <TextField
        label={t('usage.price')}
        value={priceText}
        onChangeText={(v) => setPriceText(v.replace(/[^\d.]/g, '').slice(0, 5))}
        keyboardType="decimal-pad"
        suffix={t('usage.perUnit')}
        error={errors.pricePaise ? t(errors.pricePaise) : null}
      />
      <AppButton
        icon="lightning-bolt"
        label={t('common.save')}
        onPress={() => void save()}
        loading={saving}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 10 },
  chips: { flexDirection: 'row', gap: 8 },
  chip: { flex: 1, alignItems: 'center', paddingVertical: 10 },
});
