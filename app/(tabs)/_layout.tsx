import { Tabs, useRouter } from 'expo-router';
import BarChart3 from 'lucide-react-native/icons/chart-column';
import Layers from 'lucide-react-native/icons/layers';
import Search from 'lucide-react-native/icons/search';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

const TAB_ITEMS = [
  { name: 'index', href: '/(tabs)' as const, label: 'Decks', Icon: Layers },
  { name: 'browse', href: '/(tabs)/browse' as const, label: 'Browse', Icon: Search },
  { name: 'stats', href: '/(tabs)/stats' as const, label: 'Stats', Icon: BarChart3 },
  { name: 'settings', href: '/(tabs)/settings' as const, label: 'Settings', Icon: SlidersHorizontal },
];

interface KardoTabBarProps {
  activeRouteName: string;
}

function KardoTabBar({ activeRouteName }: KardoTabBarProps) {
  const router = useRouter();
  const { theme } = useCollection();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, 8);

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.tabBarBg,
          borderTopColor: theme.border,
          paddingBottom: bottomPad,
        },
      ]}
    >
      {TAB_ITEMS.map(({ name, href, label, Icon }) => {
        const isFocused = activeRouteName === name;
        const color = isFocused ? theme.accent : theme.textMuted;

        return (
          <Pressable
            key={name}
            accessibilityRole="tab"
            accessibilityState={{ selected: isFocused }}
            onPress={() => {
              if (!isFocused) {
                router.replace(href);
              }
            }}
            style={({ pressed }) => [styles.tabBtn, pressed && { opacity: 0.65 }]}
          >
            <Icon size={23} color={color} strokeWidth={isFocused ? 2.2 : 1.7} />
            <Text style={[styles.label, { color }]} numberOfLines={1}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => {
        const activeRouteName = props?.state?.routes?.[props?.state?.index]?.name ?? 'index';
        return <KardoTabBar activeRouteName={activeRouteName} />;
      }}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: 'Decks' }} />
      <Tabs.Screen name="browse" options={{ title: 'Browse' }} />
      <Tabs.Screen name="stats" options={{ title: 'Stats' }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    paddingHorizontal: 10,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 46,
  },
  label: {
    fontFamily: FONTS.sansSemi,
    fontSize: 11,
    lineHeight: 14,
  },
});
