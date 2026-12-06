// Page wrapper for the "1 + 2 Mix" design: light page (or the History water gradient), safe area,
// optional scroll and refresh, and padding so content clears the floating tab bar.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { BottomTabBarHeightContext } from 'expo-router/js-tabs';
import { router } from 'expo-router';
import { useContext, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type RefreshControlProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useHeaderGradient } from '@/hooks/useHeaderGradient';
import { NoInternetBanner } from './OfflineBanner';
import { useTheme } from '@/theme';

function BlueHeaderBand({ height }: { height: number }) {
  const headerColors = useHeaderGradient();
  return (
    <LinearGradient
      colors={headerColors}
      start={{ x: 0, y: 0 }}
      end={{ x: 0.4, y: 1 }}
      style={[styles.blueTop, { height }]}
    />
  );
}

export function Screen({
  children,
  scroll = true,
  scrollEnabled = true,
  header,
  refreshControl,
  contentStyle,
  water,
  blueTop,
  offlineBanner = true,
}: {
  children: ReactNode;
  scroll?: boolean;
  /** Pause scrolling (e.g. while a marker is dragged) without remounting the page. */
  scrollEnabled?: boolean;
  header?: ReactNode;
  refreshControl?: ReactElement<RefreshControlProps>;
  contentStyle?: StyleProp<ViewStyle>;
  /** Grey → water-blue page background (History). */
  water?: boolean;
  /** Height of a Blom-style blue band behind the top of the page (login, about). */
  blueTop?: number;
  offlineBanner?: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabBar = useContext(BottomTabBarHeightContext);
  const bottomPad = (tabBar ?? insets.bottom) + 24;

  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      {water && (
        <LinearGradient
          colors={colors.waterPageGradient}
          locations={[0, 0.45, 1]}
          style={StyleSheet.absoluteFill}
        />
      )}
      {blueTop != null && <BlueHeaderBand height={insets.top + blueTop} />}
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.flex}>
        {header}
        {scroll ? (
            <ScrollView
            contentContainerStyle={[styles.content, { paddingBottom: bottomPad }, contentStyle]}
            refreshControl={refreshControl}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            scrollEnabled={scrollEnabled}
          >
            {offlineBanner && <NoInternetBanner />}
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.flex, styles.content, { paddingBottom: bottomPad }, contentStyle]}>
            {offlineBanner && <NoInternetBanner />}
            {children}
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

/** Page title for the tabs: big light text (Blom style) with an optional one-line subtitle. */
export function TabHeader({
  title,
  sub,
  right,
}: {
  title: string;
  sub?: string;
  right?: ReactNode;
}) {
  const { colors, typography } = useTheme();
  return (
    <View style={styles.tabHeader}>
      <View style={styles.flex}>
        <Text
          accessibilityRole="header"
          style={[typography.hero, { color: colors.text }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {title}
        </Text>
        {sub ? (
          <Text style={[typography.body, { color: colors.textMuted }]} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** Round icon button used in headers (bell, settings, back, +). */
export function HeaderButton({
  icon,
  label,
  onPress,
  onBlue,
  filled,
  color,
}: {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  label: string;
  onPress: () => void;
  /** Sits on the blue header: translucent white. */
  onBlue?: boolean;
  /** Solid colour circle (e.g. the + on Schedule). */
  filled?: string;
  color?: string;
}) {
  const { colors } = useTheme();
  const bg = filled ?? (onBlue ? 'rgba(255,255,255,0.2)' : colors.surface);
  const fg = color ?? (filled || onBlue ? '#FFFFFF' : colors.text);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [
        styles.round,
        {
          backgroundColor: bg,
          opacity: pressed ? 0.75 : 1,
          boxShadow: filled ? colors.shadowRaised : onBlue ? undefined : colors.shadowCard,
        },
      ]}
    >
      <MaterialCommunityIcons name={icon} size={24} color={fg} />
    </Pressable>
  );
}

/** Back button + centred title for pages opened from a tab. */
export function SubHeader({
  title,
  right,
  light,
}: {
  title?: string;
  right?: ReactNode;
  /** White text for dark camera backgrounds. */
  light?: boolean;
}) {
  const { t } = useTranslation();
  const { colors, typography } = useTheme();
  const ink = light ? '#FFFFFF' : colors.text;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={styles.subHeader}>
      <Pressable
        onPress={back}
        accessibilityRole="button"
        accessibilityLabel={t('common.back')}
        hitSlop={8}
        style={({ pressed }) => [
          styles.back,
          {
            backgroundColor: light ? 'rgba(255,255,255,0.18)' : colors.surface,
            boxShadow: light ? undefined : colors.shadowCard,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <MaterialCommunityIcons name="chevron-left" size={26} color={ink} />
      </Pressable>
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={[typography.heading, styles.subTitle, { color: ink }]}
      >
        {title ?? ''}
      </Text>
      <View style={styles.subRight}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  content: { paddingHorizontal: 16, paddingTop: 4, gap: 12 },
  tabHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
    minHeight: 72,
  },
  blueTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderBottomLeftRadius: 40,
    borderBottomRightRadius: 40,
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    height: 60,
  },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  subTitle: { flex: 1, textAlign: 'center' },
  subRight: { minWidth: 44, alignItems: 'flex-end' },
});
