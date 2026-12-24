import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type ScrollViewProps,
} from 'react-native';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

const TRIGGER = 64;

interface RefreshScrollViewProps extends ScrollViewProps {
  onRefresh: () => Promise<void>;
}

/** Pull down to refresh. React Native Web ships RefreshControl without a gesture, so the web app follows the touch. */
export function RefreshScrollView({ onRefresh, children, ...props }: RefreshScrollViewProps) {
  const { theme } = useCollection();
  const [refreshing, setRefreshing] = useState(false);
  const [pull, setPull] = useState(0);
  const scrollY = useRef(0);
  const startY = useRef<number | null>(null);

  const refresh = async () => {
    setRefreshing(true);
    // A quick refresh would otherwise flash past without any sign that it ran.
    await Promise.all([onRefresh(), new Promise((resolve) => setTimeout(resolve, 500))]);
    setRefreshing(false);
  };

  if (Platform.OS !== 'web') {
    return (
      <ScrollView
        {...props}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} />
        }
      >
        {children}
      </ScrollView>
    );
  }

  const endPull = () => {
    startY.current = null;
    setPull(0);
    if (pull >= TRIGGER) void refresh();
  };

  return (
    <ScrollView
      {...props}
      scrollEventThrottle={16}
      onScroll={(e) => {
        scrollY.current = e.nativeEvent.contentOffset.y;
      }}
      onTouchStart={(e: GestureResponderEvent) => {
        startY.current = scrollY.current <= 0 && !refreshing ? e.nativeEvent.touches[0].pageY : null;
      }}
      onTouchMove={(e: GestureResponderEvent) => {
        if (startY.current === null) return;
        // Half the finger's distance feels like pulling against a spring.
        setPull(Math.min(96, Math.max(0, (e.nativeEvent.touches[0].pageY - startY.current) / 2)));
      }}
      onTouchEnd={endPull}
      onTouchCancel={() => {
        startY.current = null;
        setPull(0);
      }}
      // Without this the browser's own bounce or reload gesture runs at the same time.
      style={[props.style, { overscrollBehaviorY: 'none' } as object]}
    >
      <View
        accessibilityLiveRegion="polite"
        style={[styles.indicator, { height: refreshing ? 48 : pull, opacity: refreshing ? 1 : pull / TRIGGER }]}
      >
        {refreshing ? (
          <ActivityIndicator accessibilityLabel="Refreshing" size="small" color={theme.accent} />
        ) : (
          pull > 0 && (
            <Text style={[styles.label, { color: theme.textMuted }]}>
              {pull >= TRIGGER ? 'Release to refresh' : 'Pull to refresh'}
            </Text>
          )
        )}
      </View>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  indicator: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  label: { fontFamily: FONTS.sansMedium, fontSize: 14 },
});
