// Shared UI primitives for the "1 + 2 Mix" design. Big, simple, icon-led. Every touchable is ≥ 48 dp (spec 15).
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BUTTON_HEIGHT, ROW_HEIGHT, TOUCH_MIN, font, useTheme } from '@/theme';
import { GlassCard } from './liquid/GlassCard';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

/** Icon tile colours: glyph + soft background. */
export interface Tint {
  color: string;
  bg: string;
}

type ButtonVariant = 'primary' | 'outline' | 'danger' | 'secondary' | 'ghost';

export function AppButton({
  label,
  sub,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  icon,
  compact,
  style,
  accessibilityHint,
}: {
  label: string;
  /** Short second line (e.g. why the button is disabled). */
  sub?: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  icon?: IconName;
  /** 46 dp instead of 56 dp, for buttons inside rows. */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
}) {
  const { colors, typography, radius } = useTheme();
  const solid = variant === 'primary' || variant === 'danger';
  const bg =
    variant === 'primary'
      ? colors.primary
      : variant === 'danger'
        ? colors.danger
        : variant === 'secondary'
          ? colors.primarySoft
          : variant === 'outline'
            ? colors.surface
            : 'transparent';
  const fg = solid ? colors.primaryText : variant === 'ghost' ? colors.primary : colors.primary;
  const isDisabled = disabled || loading;
  const fgNow = disabled ? colors.textMuted : fg;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label}. ${sub}` : label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: disabled && variant !== 'ghost' ? colors.surfaceAlt : bg,
          borderRadius: compact ? radius.md : radius.lg,
          minHeight: compact ? 46 : BUTTON_HEIGHT,
          transform: [{ scale: pressed ? 0.98 : 1 }],
          opacity: pressed ? 0.9 : 1,
        },
        variant === 'outline' && {
          borderWidth: 1.5,
          borderColor: disabled ? colors.border : colors.primary,
        },
        solid && !disabled && { boxShadow: colors.shadowRaised },
        style,
      ]}
    >
      {variant === 'primary' && !disabled && (
        <LinearGradient
          colors={colors.primaryGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: compact ? radius.md : radius.lg }]}
        />
      )}
      {loading ? (
        <ActivityIndicator color={fgNow} />
      ) : (
        icon && <MaterialCommunityIcons name={icon} size={22} color={fgNow} />
      )}
      <View style={styles.buttonText}>
        <Text style={[typography.button, styles.buttonLabel, { color: fgNow }]}>
          {label}
        </Text>
        {sub ? (
          <Text style={[typography.caption, { color: fgNow }]} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Card (alias kept so screens read naturally). */
export const Card = GlassCard;

/** Rounded square icon tile used in rows and cards. */
export function IconTile({
  name,
  color,
  bg,
  size = 36,
}: {
  name: IconName;
  color?: string;
  bg?: string;
  size?: number;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.31,
        backgroundColor: bg ?? colors.primarySoft,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <MaterialCommunityIcons name={name} size={size * 0.52} color={color ?? colors.primary} />
    </View>
  );
}

/** One row inside a card: icon tile · label · value · chevron (or a custom right element). */
export function Row({
  icon,
  label,
  value,
  onPress,
  onLongPress,
  right,
  danger,
  divider = true,
  a11yLabel,
  tint,
}: {
  icon?: IconName;
  label: string;
  value?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  right?: ReactNode;
  danger?: boolean;
  /** Icon tile colours (a section's colour); defaults to the brand aqua. */
  tint?: Tint;
  /** Line under the row (turn off for the last row in a card). */
  divider?: boolean;
  a11yLabel?: string;
}) {
  const { colors, typography } = useTheme();
  const tappable = !!onPress || !!onLongPress;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={800}
      disabled={!tappable}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={a11yLabel ?? [label, value].filter(Boolean).join(', ')}
      style={({ pressed }) => [
        styles.row,
        divider && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        { opacity: pressed ? 0.6 : 1 },
      ]}
    >
      {icon && (
        <IconTile
          name={icon}
          color={danger ? colors.danger : (tint?.color ?? colors.primary)}
          bg={danger ? colors.dangerSoft : (tint?.bg ?? colors.primarySoft)}
        />
      )}
      <Text
        style={[typography.body, styles.flex, { color: danger ? colors.danger : colors.text }]}
      >
        {label}
      </Text>
      {value ? (
        <Text style={[typography.body, styles.rowValue, { color: colors.textMuted }]}>
          {value}
        </Text>
      ) : null}
      {right}
      {onPress && !right && (
        <MaterialCommunityIcons name="chevron-right" size={20} color={colors.textMuted} />
      )}
    </Pressable>
  );
}

export function AppSwitch({
  value,
  onValueChange,
  label,
  disabled,
}: {
  value: boolean;
  onValueChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      accessibilityLabel={label}
      trackColor={{ true: colors.primary, false: colors.border }}
      thumbColor="#FFFFFF"
      ios_backgroundColor={colors.border}
      {...WEB_SWITCH}
    />
  );
}

/** react-native-web paints the "on" thumb teal unless told otherwise. */
const WEB_SWITCH = (Platform.OS === 'web' ? { activeThumbColor: '#FFFFFF' } : {}) as object;

export function SwitchRow({
  icon,
  label,
  value,
  onValueChange,
  disabled,
  divider = true,
  tint,
}: {
  tint?: Tint;
  icon?: IconName;
  label: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
  divider?: boolean;
}) {
  return (
    <Row
      icon={icon}
      label={label}
      divider={divider}
      tint={tint}
      right={
        <AppSwitch value={value} onValueChange={onValueChange} disabled={disabled} label={label} />
      }
    />
  );
}

/** Text-style link (e.g. "Change number"). */
export function LinkButton({
  label,
  onPress,
  icon,
  danger,
  color,
  style,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  danger?: boolean;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, typography } = useTheme();
  const c = color ?? (danger ? colors.danger : colors.primary);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }, style]}
    >
      {icon && <MaterialCommunityIcons name={icon} size={18} color={c} />}
      <Text style={[typography.bodyStrong, { color: c }]}>{label}</Text>
    </Pressable>
  );
}

/** Small heading inside a card. */
export function CardTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const { colors, typography } = useTheme();
  return (
    <View style={styles.cardTitle}>
      <Text
        accessibilityRole="header"
        style={[typography.heading, styles.flex, { color: colors.text }]}
      >
        {children}
      </Text>
      {right}
    </View>
  );
}

export function Muted({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  const { colors, typography } = useTheme();
  return <Text style={[typography.caption, { color: colors.textMuted }, style]}>{children}</Text>;
}

/** Error / warning line under a field. */
export function FieldMessage({
  text,
  tone = 'danger',
}: {
  text?: string | null;
  tone?: 'danger' | 'warning';
}) {
  const { colors, typography } = useTheme();
  if (!text) return null;
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[typography.caption, { color: tone === 'danger' ? colors.danger : colors.warning }]}
    >
      {text}
    </Text>
  );
}

/** Rounded chip: "Live", "Auto", "Quiet now". */
export function Pill({
  label,
  icon,
  color,
  bg,
  dot,
}: {
  label: string;
  icon?: IconName;
  color?: string;
  bg?: string;
  dot?: boolean;
}) {
  const { colors, typography } = useTheme();
  const c = color ?? colors.primary;
  return (
    <View style={[styles.pill, { backgroundColor: bg ?? colors.primarySoft }]}>
      {dot && <View style={[styles.dot, { backgroundColor: c }]} />}
      {icon && <MaterialCommunityIcons name={icon} size={14} color={c} />}
      <Text style={[typography.caption, styles.bold, { color: c }]}>{label}</Text>
    </View>
  );
}

/** Four signal bars, filled up to `n`. */
export function SignalBars({ n, color, dim }: { n: number; color?: string; dim?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.bars}>
      {[1, 2, 3, 4].map((i) => (
        <View
          key={i}
          style={{
            width: 4,
            height: 5 + i * 4,
            borderRadius: 2,
            backgroundColor: i <= n ? (color ?? colors.primary) : (dim ?? colors.border),
          }}
        />
      ))}
    </View>
  );
}

export function Divider() {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />;
}

export function TextField({
  label,
  error,
  suffix,
  ...input
}: TextInputProps & { label?: string; error?: string | null; suffix?: string }) {
  const { colors, typography, radius } = useTheme();
  return (
    <View style={styles.field}>
      {label ? (
        <Text style={[typography.caption, { color: colors.textMuted }]}>{label}</Text>
      ) : null}
      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: colors.surface,
            borderColor: error ? colors.danger : colors.border,
            borderRadius: radius.md,
          },
        ]}
      >
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.textMuted}
          {...input}
          style={[typography.body, styles.input, { color: colors.text }, input.style]}
        />
        {suffix ? (
          <Text style={[typography.caption, { color: colors.textMuted }]}>{suffix}</Text>
        ) : null}
      </View>
      <FieldMessage text={error} />
    </View>
  );
}

/** Segmented choice (schedule type, capacity presets). Optional icon per option. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
}) {
  const { colors, typography, radius } = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={[styles.segmented, { backgroundColor: colors.surfaceAlt, borderRadius: radius.lg }]}
    >
      {options.map((o) => {
        const selected = o.value === value;
        const c = selected ? colors.primaryText : colors.textMuted;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={o.label}
            style={[
              styles.segment,
              { borderRadius: radius.md },
              selected && {
                backgroundColor: colors.primary,
                boxShadow: colors.shadowRaised,
              },
            ]}
          >
            {o.icon && <MaterialCommunityIcons name={o.icon} size={18} color={c} />}
            <Text numberOfLines={1} style={[typography.bodyStrong, { color: c }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** − value + stepper (levels, minutes). */
export function Stepper({
  label,
  value,
  valueColor,
  onMinus,
  onPlus,
  minusDisabled,
  plusDisabled,
}: {
  label: string;
  value: string;
  valueColor?: string;
  onMinus: () => void;
  onPlus: () => void;
  minusDisabled?: boolean;
  plusDisabled?: boolean;
}) {
  const { colors, typography, radius } = useTheme();
  const btn = (sym: 'minus' | 'plus', onPress: () => void, disabled?: boolean) => (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${sym === 'minus' ? '−' : '+'} ${label}`}
      style={({ pressed }) => [
        styles.stepBtn,
        {
          backgroundColor: colors.primarySoft,
          borderRadius: radius.sm,
          opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
        },
      ]}
    >
      <MaterialCommunityIcons name={sym} size={22} color={colors.primary} />
    </Pressable>
  );
  return (
    <View style={styles.stepper} accessible={false}>
      <View style={styles.flex} accessible accessibilityLabel={`${label} ${value}`}>
        <Text style={[typography.caption, { color: colors.textMuted }]}>{label}</Text>
        <Text style={[typography.title, { color: valueColor ?? colors.text }]}>{value}</Text>
      </View>
      {btn('minus', onMinus, minusDisabled)}
      {btn('plus', onPlus, plusDisabled)}
    </View>
  );
}

/** Bottom sheet with a list of choices (language, theme). */
export function OptionSheet<T extends string>({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title: string;
  options: { value: T; label: string }[];
  value: T;
  onSelect: (v: T) => void;
  onClose: () => void;
}) {
  const { colors, typography, radius } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable style={sheet.backdrop} onPress={onClose} accessibilityLabel={title} />
      <View
        accessibilityViewIsModal
        style={[
          sheet.body,
          {
            backgroundColor: colors.surface,
            borderTopLeftRadius: radius.xxl,
            borderTopRightRadius: radius.xxl,
            paddingBottom: insets.bottom + 20,
          },
        ]}
      >
        <View style={[sheet.handle, { backgroundColor: colors.border }]} />
        <Text
          accessibilityRole="header"
          style={[typography.heading, sheet.title, { color: colors.text }]}
        >
          {title}
        </Text>
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => {
                onSelect(o.value);
                onClose();
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={({ pressed }) => [
                sheet.option,
                { backgroundColor: pressed ? colors.surfaceAlt : 'transparent' },
              ]}
            >
              <Text style={[typography.body, styles.flex, { color: colors.text }]}>{o.label}</Text>
              {selected && <MaterialCommunityIcons name="check" size={22} color={colors.primary} />}
            </Pressable>
          );
        })}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  bold: font('700'),
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 6,
  },
  buttonText: { alignItems: 'center', flexShrink: 1 },
  buttonLabel: { textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: ROW_HEIGHT,
    paddingVertical: 6,
  },
  rowValue: { maxWidth: '40%', flexShrink: 1, textAlign: 'right' },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TOUCH_MIN,
    paddingHorizontal: 4,
  },
  cardTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 21 },
  field: { gap: 6 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    minHeight: BUTTON_HEIGHT - 4,
    paddingHorizontal: 14,
    gap: 8,
  },
  input: { flex: 1, paddingVertical: 10, minHeight: TOUCH_MIN },
  segmented: { flexDirection: 'row', padding: 5, gap: 4 },
  segment: {
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: TOUCH_MIN,
    paddingHorizontal: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: { width: TOUCH_MIN, height: TOUCH_MIN, alignItems: 'center', justifyContent: 'center' },
});

const sheet = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  body: { paddingHorizontal: 12, paddingTop: 10 },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, marginBottom: 12 },
  title: { paddingHorizontal: 8, marginBottom: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
});

/** Small label above a card (used by the debug screen). */
export function SectionTitle({ children }: { children: ReactNode }) {
  const { colors, typography } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[typography.overline, { color: colors.textMuted, marginTop: 8, marginLeft: 4 }]}
    >
      {typeof children === 'string' ? children.toUpperCase() : children}
    </Text>
  );
}

/** Small floating stat bubble around the tank (Pulse style): dot · label, then a bold value. */
export function StatChip({
  label,
  value,
  dot,
  style,
}: {
  label: string;
  value: ReactNode;
  dot: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, typography } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={typeof value === 'string' ? `${label}: ${value}` : label}
      style={[
        chip.box,
        { backgroundColor: colors.surface, borderColor: colors.border, boxShadow: colors.shadowCard },
        style,
      ]}
    >
      <View style={chip.labelRow}>
        <View style={[chip.dot, { backgroundColor: dot }]} />
        <Text style={[typography.small, { color: colors.textMuted }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      {typeof value === 'string' ? (
        <Text style={[typography.bodyStrong, { color: colors.text }]} numberOfLines={1}>
          {value}
        </Text>
      ) : (
        value
      )}
    </View>
  );
}

/** "Live conditions" row: icon · label/value · coloured bar · number on the right. */
export function BarRow({
  icon,
  color,
  label,
  value,
  pct,
  right,
  divider = true,
}: {
  icon: IconName;
  color: string;
  label: string;
  value: string;
  /** 0..100 bar fill. */
  pct: number;
  right: string;
  divider?: boolean;
}) {
  const { colors, typography } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}, ${right}`}
      style={[
        bar.row,
        divider && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
      ]}
    >
      <View style={[bar.icon, { backgroundColor: colors.surfaceAlt }]}>
        <MaterialCommunityIcons name={icon} size={20} color={color} />
      </View>
      <View style={bar.label}>
        <Text style={[typography.small, { color: colors.textMuted }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[typography.bodyStrong, { color: colors.text }]} numberOfLines={1}>
          {value}
        </Text>
      </View>
      <View style={[bar.track, { backgroundColor: colors.surfaceAlt }]}>
        <View
          style={[
            bar.fill,
            { width: `${Math.max(0, Math.min(100, pct))}%`, backgroundColor: color },
          ]}
        />
      </View>
      <Text style={[typography.bodyStrong, bar.right, { color: colors.text }]} numberOfLines={1}>
        {right}
      </Text>
    </View>
  );
}

const chip = StyleSheet.create({
  box: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 14, borderWidth: 1, gap: 1 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});

const bar = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: ROW_HEIGHT, paddingVertical: 8 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  label: { width: 96 },
  track: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  right: { minWidth: 48, textAlign: 'right' },
});
