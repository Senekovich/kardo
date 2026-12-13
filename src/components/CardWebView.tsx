import React, { useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

export type CardWebViewMessage =
  | { type: 'playAudio'; file: string }
  | { type: 'typeInput'; value: string }
  | { type: 'submitAnswer' };

interface CardWebViewProps {
  html: string;
  baseUrl?: string;
  backgroundColor: string;
  onMessage?: (msg: CardWebViewMessage) => void;
}

export function CardWebView({ html, baseUrl, backgroundColor, onMessage }: CardWebViewProps) {
  useEffect(() => {
    if (Platform.OS !== 'web' || !onMessage) return;
    const handler = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as CardWebViewMessage;
        if (parsed && typeof parsed.type === 'string') {
          onMessage(parsed);
        }
      } catch {
        // ignore unrelated postMessages
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [onMessage]);

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.container, { backgroundColor }]}>
        {React.createElement('iframe', {
          srcDoc: html,
          title: 'Kardo Card Canvas',
          sandbox: 'allow-scripts allow-same-origin',
          style: {
            width: '100%',
            height: '100%',
            display: 'block',
            border: 'none',
            backgroundColor,
          },
        })}
      </View>
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { WebView } = require('react-native-webview');

  return (
    <View style={[styles.container, { backgroundColor }]}>
      <WebView
        originWhitelist={['*']}
        source={{ html, baseUrl: baseUrl || 'file:///' }}
        style={[styles.webview, { backgroundColor }]}
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        showsVerticalScrollIndicator={false}
        bounces
        javaScriptEnabled
        onMessage={(event: { nativeEvent: { data: string } }) => {
          if (!onMessage) return;
          try {
            const parsed = JSON.parse(event.nativeEvent.data) as CardWebViewMessage;
            if (parsed && typeof parsed.type === 'string') {
              onMessage(parsed);
            }
          } catch {
            // ignore non-JSON messages
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
  },
  webview: {
    flex: 1,
  },
});
