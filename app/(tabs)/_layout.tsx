// Floating white tab bar (Pulse style): the active tab sits in a blue gradient pill.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { IconName } from '@/components/ui';
import { useTheme } from '@/theme';

const BAR_H = 64;

export default function TabsLayout() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const icon = (name: IconName, active: IconName) => {
    const TabIcon = ({ focused }: { focused: boolean }) =>
      focused ? (
        <View style={[styles.pill, { boxShadow: colors.shadowRaised }]}>
          <LinearGradient
            colors={colors.primaryGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, styles.pillBg]}
          />
          <MaterialCommunityIcons name={active} size={24} color={colors.primaryText} />
        </View>
      ) : (
        <View style={styles.idle}>
          <MaterialCommunityIcons name={name} size={24} color={colors.textMuted} />
        </View>
      );
    return TabIcon;
  };

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBarStyle: {
          position: 'absolute',
          left: 14,
          right: 14,
          bottom: Math.max(insets.bottom, 12),
          height: BAR_H,
          paddingTop: 6,
          paddingBottom: 6,
          borderRadius: BAR_H / 2,
          borderTopWidth: 0,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.tabBar,
          boxShadow: '0px 14px 34px rgba(40, 60, 110, 0.16)',
        },
        tabBarItemStyle: { height: BAR_H - 12, justifyContent: 'center' },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('tabs.home'), tabBarIcon: icon('home-outline', 'home') }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: t('tabs.schedule'),
          tabBarIcon: icon('calendar-clock-outline', 'calendar-clock'),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{ title: t('tabs.history'), tabBarIcon: icon('chart-box-outline', 'chart-box') }}
      />
      <Tabs.Screen
        name="settings"
        options={{ title: t('tabs.more'), tabBarIcon: icon('cog-outline', 'cog') }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  pill: { width: 76, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  pillBg: { borderRadius: 24 },
  idle: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
