import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { CAN_DROP_FILES } from '@/components/DropImport';
import {
  Group,
  OptionSheet,
  Row,
  ScreenHeader,
  SectionTitle,
  Stepper,
  Toggle,
} from '@/components/ui';
import { listAutoBackups } from '@/core/storage/mediaAndBackups';
import type { AppPreferences, GestureAction, ThemeMode } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { useServer } from '@/state/ServerContext';
import { useImportPackage } from '@/state/useImportPackage';
import { DARK_PALETTE, FONTS, LIGHT_PALETTE, OLED_PALETTE } from '@/theme/tokens';

async function passOnKey(key: string) {
  if (Platform.OS === 'web') await navigator.clipboard.writeText(key);
  else await Share.share({ message: key });
}

const THEME_OPTIONS: { id: ThemeMode; label: string; left: typeof LIGHT_PALETTE; right: typeof LIGHT_PALETTE }[] = [
  { id: 'system', label: 'System', left: LIGHT_PALETTE, right: DARK_PALETTE },
  { id: 'light', label: 'Paper', left: LIGHT_PALETTE, right: LIGHT_PALETTE },
  { id: 'dark', label: 'Obsidian', left: DARK_PALETTE, right: DARK_PALETTE },
  { id: 'oled', label: 'Black', left: OLED_PALETTE, right: OLED_PALETTE },
];

const GESTURE_ACTIONS: { id: GestureAction; label: string }[] = [
  { id: 'none', label: 'Off' },
  { id: 'flip_or_good', label: 'Show answer, then Good' },
  { id: 'again', label: 'Again' },
  { id: 'hard', label: 'Hard' },
  { id: 'good', label: 'Good' },
  { id: 'easy', label: 'Easy' },
  { id: 'undo', label: 'Undo' },
  { id: 'toggle_whiteboard', label: 'Whiteboard' },
  { id: 'bury_card', label: 'Bury card' },
  { id: 'suspend_card', label: 'Suspend card' },
  { id: 'flag_red', label: 'Red flag' },
  { id: 'play_audio', label: 'Replay audio' },
];

type GestureKey = keyof AppPreferences['gestures'];

const GESTURES: { id: GestureKey; label: string }[] = [
  { id: 'swipeLeft', label: 'Swipe left' },
  { id: 'swipeRight', label: 'Swipe right' },
  { id: 'swipeUp', label: 'Swipe up' },
  { id: 'swipeDown', label: 'Swipe down' },
  { id: 'doubleTap', label: 'Double tap' },
];

const REVIEW_SWITCHES = [
  { key: 'showButtonTimes', label: 'Next interval on answer buttons' },
  { key: 'showRemainingCounts', label: 'Remaining cards' },
  { key: 'showAnswerTimer', label: 'Answer timer' },
  { key: 'autoplayAudio', label: 'Play audio automatically' },
] as const;

function describeBackup(name: string): { label: string; hint: string } {
  const match = /^kardo-backup-(\w+)-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)/.exec(name);
  if (!match) return { label: name, hint: '' };
  const [, reason, date, h, m, s] = match;
  return {
    label: new Date(`${date}T${h}:${m}:${s}Z`).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
    hint: reason === 'prerestore' ? 'Before restoring a backup' : 'Before a full sync',
  };
}

export default function SettingsScreen() {
  const {
    theme,
    preferences,
    revision,
    updatePreferences,
    exportDeckApkg,
    restoreBackup,
  } = useCollection();
  const importPackage = useImportPackage();
  const router = useRouter();
  const { account, server, lastSync, syncing, syncNow, signOut } = useServer();

  const [backups, setBackups] = useState<{ name: string }[]>([]);
  const [editingGesture, setEditingGesture] = useState<GestureKey | null>(null);

  useEffect(() => {
    void listAutoBackups().then(setBackups);
  }, [revision]);

  const confirmRestore = (name: string) =>
    showAlert(
      'Restore this backup?',
      `Your collection goes back to ${describeBackup(name).label}. The current one is saved as a backup first.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', onPress: () => void restoreBackup(name) },
      ]
    );

  const confirmSignOut = () =>
    showAlert('Sign out?', 'You need your personal key to sign in again. Decks and records stay on this device.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', onPress: () => void signOut() },
    ]);

  const confirmDeleteAccount = () =>
    showAlert(
      'Delete your account?',
      'Your name and study records are deleted from the server. Decks you shared stay available until you or an admin deletes them. Nothing on this device changes.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await server!.deleteAccount();
              await signOut();
            } catch (err) {
              showAlert('Delete failed', (err as Error).message);
            }
          },
        },
      ]
    );

  const valueStyle = [styles.value, { color: theme.textSecondary }];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <ScreenHeader title="Settings" />
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <SectionTitle>Shared decks and sync</SectionTitle>
        <Group>
          <Row
            first
            label="Shared decks"
            hint={account ? `Joined as ${account.name}` : 'Join to download decks and sync your study records'}
            onPress={() => router.push('/shared')}
          >
            <ChevronRight size={16} color={theme.textMuted} />
          </Row>
          {account && (
            <>
              <Row
                label="Sync study records"
                hint={
                  lastSync
                    ? `Last synced ${new Date(lastSync).toLocaleTimeString(undefined, { timeStyle: 'short' })}`
                    : 'Only for shared decks'
                }
                onPress={syncing ? undefined : () => void syncNow()}
              >
                <Text style={[styles.value, { color: theme.accent }]}>{syncing ? 'Syncing...' : 'Sync now'}</Text>
              </Row>
              <Row
                label="Show personal key"
                hint="Signs you in on another device"
                onPress={() =>
                  showAlert(
                    'Your personal key',
                    `${account.key}\n\nOn your other device, open Shared decks, choose "I already joined on another device" and enter this key. Keep a copy, because it cannot be recovered. Anyone who has it can use your account.`,
                    [
                      { text: Platform.OS === 'web' ? 'Copy' : 'Send', onPress: () => void passOnKey(account.key) },
                      { text: 'OK' },
                    ]
                  )
                }
              >
                <ChevronRight size={16} color={theme.textMuted} />
              </Row>
              <Row label="Sign out" onPress={confirmSignOut} />
              <Row label="Delete account" onPress={confirmDeleteAccount} />
            </>
          )}
        </Group>

        <SectionTitle>Appearance</SectionTitle>
        <Group>
          <View style={styles.themes}>
            {THEME_OPTIONS.map(({ id, label, left, right }) => {
              const active = preferences.themeMode === id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  accessibilityLabel={`${label} theme`}
                  onPress={() => void updatePreferences({ themeMode: id })}
                  style={styles.theme}
                >
                  <View style={[styles.preview, { borderColor: active ? theme.accent : theme.borderStrong }]}>
                    {[left, right].map((palette, i) => (
                      <View key={i} style={[styles.previewHalf, { backgroundColor: palette.bg }]}>
                        <Text style={[styles.previewText, { color: palette.text }]}>{i === 0 ? 'A' : 'a'}</Text>
                      </View>
                    ))}
                  </View>
                  <Text style={[styles.themeLabel, { color: active ? theme.accent : theme.textSecondary }]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Row label="Card text size">
            <Stepper
              label="card text size"
              value={`${Math.round(preferences.cardFontScale * 100)}%`}
              onStep={(direction) => {
                const tenths = Math.round(preferences.cardFontScale * 10) + direction;
                void updatePreferences({ cardFontScale: Math.min(15, Math.max(8, tenths)) / 10 });
              }}
            />
          </Row>
        </Group>

        <SectionTitle>While studying</SectionTitle>
        <Group>
          {REVIEW_SWITCHES.map(({ key, label }, i) => (
            <Row key={key} first={i === 0} label={label}>
              <Toggle
                label={label}
                value={preferences[key]}
                onChange={(value) => void updatePreferences({ [key]: value })}
              />
            </Row>
          ))}
          {Platform.OS !== 'web' && (
            <Row label="Haptic feedback">
              <Toggle
                label="Haptic feedback"
                value={preferences.hapticsEnabled}
                onChange={(hapticsEnabled) => void updatePreferences({ hapticsEnabled })}
              />
            </Row>
          )}
        </Group>

        <SectionTitle>Gestures on the card</SectionTitle>
        <Group>
          {GESTURES.map(({ id, label }, i) => (
            <Row key={id} first={i === 0} label={label} onPress={() => setEditingGesture(id)}>
              <Text style={valueStyle}>{GESTURE_ACTIONS.find((a) => a.id === preferences.gestures[id])?.label}</Text>
              <ChevronRight size={16} color={theme.textMuted} />
            </Row>
          ))}
        </Group>

        <SectionTitle>Your collection</SectionTitle>
        <Group>
          <Row
            first
            label="Import a deck"
            hint={CAN_DROP_FILES ? '.apkg or .colpkg. You can also drop files anywhere on the page.' : '.apkg or .colpkg'}
            onPress={() => void importPackage()}
          >
            <ChevronRight size={16} color={theme.textMuted} />
          </Row>
          <Row
            label="Export everything"
            hint="One .colpkg file with cards, history and media"
            onPress={() => void exportDeckApkg(undefined, 'kardo-backup', true)}
          >
            <ChevronRight size={16} color={theme.textMuted} />
          </Row>
        </Group>

        {backups.length > 0 && (
          <>
            <SectionTitle>Automatic backups</SectionTitle>
            <Group>
              {backups.map(({ name }, i) => {
                const { label, hint } = describeBackup(name);
                return (
                  <Row key={name} first={i === 0} label={label} hint={hint} onPress={() => confirmRestore(name)}>
                    <Text style={[styles.value, { color: theme.accent }]}>Restore</Text>
                  </Row>
                );
              })}
            </Group>
          </>
        )}

        <Text style={[styles.version, { color: theme.textMuted }]}>Kardo {Constants.expoConfig?.version}</Text>
      </ScrollView>

      <OptionSheet
        visible={editingGesture !== null}
        title={GESTURES.find((g) => g.id === editingGesture)?.label ?? ''}
        options={GESTURE_ACTIONS}
        selected={editingGesture ? preferences.gestures[editingGesture] : 'none'}
        onSelect={(action) => {
          if (editingGesture) {
            void updatePreferences({ gestures: { ...preferences.gestures, [editingGesture]: action } });
          }
        }}
        onClose={() => setEditingGesture(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { paddingHorizontal: 16, paddingBottom: 40 },
  value: { flexShrink: 1, fontFamily: FONTS.sansMedium, fontSize: 15 },
  themes: { flexDirection: 'row', gap: 10, padding: 14 },
  theme: { flex: 1, alignItems: 'center', gap: 7 },
  preview: {
    width: '100%',
    height: 56,
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 2,
    overflow: 'hidden',
  },
  previewHalf: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  previewText: { fontFamily: FONTS.serif, fontSize: 24 },
  themeLabel: { fontFamily: FONTS.sansSemi, fontSize: 13 },
  version: { fontFamily: FONTS.sans, fontSize: 13, textAlign: 'center', marginTop: 28 },
});
