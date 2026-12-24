import { InstrumentSerif_400Regular } from '@expo-google-fonts/instrument-serif/400Regular';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_600SemiBold } from '@expo-google-fonts/jetbrains-mono/600SemiBold';
import { PlusJakartaSans_400Regular } from '@expo-google-fonts/plus-jakarta-sans/400Regular';
import { PlusJakartaSans_500Medium } from '@expo-google-fonts/plus-jakarta-sans/500Medium';
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold';
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AlertHost } from '@/components/AppAlert';
import { DropImport } from '@/components/DropImport';
import { Button } from '@/components/ui';
import { CollectionProvider, useCollection } from '@/state/CollectionContext';
import { ServerProvider } from '@/state/ServerContext';
import { FONTS, JAPANESE_WEB_FACES } from '@/theme/tokens';

function RootNavigator() {
  const { ready, initError, retryInit, theme } = useCollection();
  const { width } = useWindowDimensions();
  const usePhoneFrame = Platform.OS === 'web' && width >= 520;

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    const isLocalDev =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    if (isLocalDev) return;
    navigator.serviceWorker.register(`${process.env.EXPO_BASE_URL ?? ''}/sw.js`).catch(() => {});
  }, []);

  const content = !ready ? (
    <View style={[styles.boot, { backgroundColor: theme.bg }]}>
      {initError ? (
        <>
          <Text style={[styles.bootTitle, { color: theme.text }]}>データを開けませんでした</Text>
          <Text style={[styles.bootText, { color: theme.textMuted }]}>{initError}</Text>
          <Button label="もう一度試す" onPress={retryInit} />
        </>
      ) : (
        <>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={[styles.bootText, { color: theme.textMuted }]}>データを開いています...</Text>
        </>
      )}
    </View>
  ) : (
    <>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.bg },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="study/[deckId]"
          options={{
            headerShown: false,
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="editor"
          options={{
            presentation: Platform.OS === 'web' ? 'card' : 'modal',
            headerShown: false,
            animation: 'slide_from_bottom',
          }}
        />
      </Stack>
      <AlertHost />
    </>
  );

  if (usePhoneFrame) {
    return (
      <View style={styles.phoneStage}>
        {/* Native Modal portals mount outside the stack on web. Mirror the screen insets. */}
        {React.createElement('style', null, `
          [role="dialog"][aria-modal="true"] {
            width: 393px;
            margin-inline: auto;
            top: calc(max(28px, 50dvh - 426px) + 49px);
            bottom: calc(max(28px, 50dvh - 426px) + 24px);
            overflow: hidden;
          }
        `)}
        <View style={styles.phoneBezel}>
          <View style={styles.dynamicIsland} pointerEvents="none" />
          <View style={[styles.phoneScreen, { backgroundColor: theme.bg }]}>{content}</View>
          <View style={[styles.homeIndicator, { backgroundColor: theme.text }]} pointerEvents="none" />
        </View>
      </View>
    );
  }

  return content;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    InstrumentSerif_400Regular,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    JetBrainsMono_500Medium,
    JetBrainsMono_600SemiBold,
  });

  if (!fontsLoaded) {
    return (
      <View style={[styles.boot, { backgroundColor: '#FAF7F2' }]}>
        <ActivityIndicator size="small" color="#1D4ED8" />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      {Platform.OS === 'web' && React.createElement('style', null, JAPANESE_WEB_FACES)}
      <CollectionProvider>
        <ServerProvider>
          <RootNavigator />
        </ServerProvider>
        {Platform.OS === 'web' && <DropImport />}
      </CollectionProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    padding: 32,
  },
  bootTitle: { fontFamily: FONTS.serifJapanese, fontSize: 30, textAlign: 'center' },
  bootText: { fontFamily: FONTS.sans, fontSize: 14, textAlign: 'center' },
  phoneStage: {
    flex: 1,
    backgroundColor: '#0E0F12',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
  },
  phoneBezel: {
    // The bezel surrounds the 393 × 852 viewport.
    width: 413,
    height: 872,
    maxHeight: '100%',
    borderRadius: 50,
    backgroundColor: '#1C1D22',
    padding: 8,
    borderWidth: 2,
    borderColor: '#32343D',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 24 },
    shadowOpacity: 0.55,
    shadowRadius: 48,
    position: 'relative',
  },
  dynamicIsland: {
    position: 'absolute',
    top: 20,
    alignSelf: 'center',
    width: 116,
    height: 30,
    borderRadius: 18,
    backgroundColor: '#09090B',
    zIndex: 50,
  },
  phoneScreen: {
    flex: 1,
    borderRadius: 40,
    overflow: 'hidden',
    paddingTop: 49,
    paddingBottom: 24,
  },
  homeIndicator: {
    position: 'absolute',
    bottom: 18,
    alignSelf: 'center',
    width: 128,
    height: 4.5,
    borderRadius: 3,
    opacity: 0.8,
    zIndex: 50,
  },
});
