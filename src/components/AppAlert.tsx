import React, { useEffect, useState } from 'react';
import { Alert, Modal, Platform, StyleSheet, Text, View, type AlertButton } from 'react-native';
import { Button } from '@/components/ui';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

interface AlertRequest {
  title: string;
  message?: string;
  buttons: AlertButton[];
}

let present: ((request: AlertRequest) => void) | null = null;

/** React Native Web ships Alert.alert as an empty function, so the web app draws its own dialog. */
export function showAlert(title: string, message?: string, buttons: AlertButton[] = [{ text: '閉じる' }]): void {
  if (Platform.OS === 'web') present?.({ title, message, buttons });
  else Alert.alert(title, message, buttons);
}

export function AlertHost() {
  const { theme } = useCollection();
  const [queue, setQueue] = useState<AlertRequest[]>([]);

  useEffect(() => {
    present = (request) => setQueue((prev) => [...prev, request]);
    return () => {
      present = null;
    };
  }, []);

  const current = queue[0];
  if (!current) return null;

  const choose = (button?: AlertButton) => {
    setQueue((prev) => prev.slice(1));
    button?.onPress?.();
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => choose(current.buttons.find((b) => b.style === 'cancel') ?? current.buttons[0])}
    >
      <View style={styles.backdrop}>
        <View accessibilityRole="alert" style={[styles.dialog, { backgroundColor: theme.surfaceElevated }]}>
          <Text style={[styles.title, { color: theme.text }]}>{current.title}</Text>
          {current.message && <Text style={[styles.message, { color: theme.textSecondary }]}>{current.message}</Text>}
          <View style={[styles.actions, current.buttons.length === 2 && { flexDirection: 'row' }]}>
            {current.buttons.map((button) => (
              <Button
                key={button.text}
                grow={current.buttons.length === 2}
                label={button.text ?? '閉じる'}
                kind={button.style === 'destructive' ? 'danger' : button.style === 'cancel' ? 'secondary' : 'primary'}
                onPress={() => choose(button)}
              />
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(12, 12, 14, 0.48)',
  },
  dialog: { width: '100%', maxWidth: 360, borderRadius: 16, padding: 22 },
  title: { fontFamily: FONTS.sansBold, fontSize: 18 },
  message: { fontFamily: FONTS.sans, fontSize: 15, lineHeight: 22, marginTop: 8 },
  actions: { gap: 10, marginTop: 22 },
});
