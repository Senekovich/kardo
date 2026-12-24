import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type { AppPreferences } from '@/core/types';

export type CardWebViewMessage =
  | { type: 'playAudio'; file: string }
  | { type: 'typeInput'; value: string }
  | { type: 'submitAnswer' }
  | { type: 'gesture'; gesture: keyof AppPreferences['gestures'] };

async function blobToDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** The sandboxed frame has its own origin and cannot open this page's blob: URLs. */
async function inlineBlobs(html: string): Promise<string> {
  const urls = [...new Set(html.match(/blob:[^"'\s)]+/g) ?? [])];
  const dataUrls = await Promise.all(urls.map(blobToDataUrl));
  return urls.reduce((out, url, i) => out.replaceAll(url, dataUrls[i]), html);
}

interface CardWebViewProps {
  html: string;
  baseUrl?: string;
  backgroundColor: string;
  onMessage?: (msg: CardWebViewMessage) => void;
}

export function CardWebView({ html, baseUrl, backgroundColor, onMessage }: CardWebViewProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [frameHtml, setFrameHtml] = useState('');

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let current = true;
    void inlineBlobs(html).then((out) => current && setFrameHtml(out));
    return () => {
      current = false;
    };
  }, [html]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !onMessage) return;
    const handler = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow || typeof event.data !== 'string') return;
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
          ref: frameRef,
          srcDoc: frameHtml,
          title: 'Card',
          // No allow-same-origin: scripts in imported decks must not reach the collection or the sync key.
          sandbox: 'allow-scripts',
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
