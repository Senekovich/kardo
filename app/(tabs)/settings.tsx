import {
  Cloud,
  Download,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { listAutoBackups } from '@/core/storage/mediaAndBackups';
import { DEFAULT_ANKIWEB_SYNC_URL } from '@/core/sync/ankiSyncClient';
import type { GestureAction, ThemeMode } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FONTS, LIGHT_PALETTE, DARK_PALETTE, OLED_PALETTE } from '@/theme/tokens';

const THEME_OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Paper' },
  { id: 'dark', label: 'Obsidian' },
  { id: 'oled', label: 'OLED Black' },
];

const SWATCHES = {
  system: [LIGHT_PALETTE.bg, DARK_PALETTE.bg, LIGHT_PALETTE.accent],
  light: [LIGHT_PALETTE.bg, LIGHT_PALETTE.text, LIGHT_PALETTE.accent],
  dark: [DARK_PALETTE.bg, DARK_PALETTE.text, DARK_PALETTE.accent],
  oled: [OLED_PALETTE.bg, OLED_PALETTE.surfaceElevated, OLED_PALETTE.accent],
};

const GESTURE_ACTIONS: { id: GestureAction; label: string }[] = [
  { id: 'none', label: 'Off' },
  { id: 'again', label: 'Again' },
  { id: 'hard', label: 'Hard' },
  { id: 'good', label: 'Good' },
  { id: 'easy', label: 'Easy' },
  { id: 'undo', label: 'Undo' },
  { id: 'toggle_whiteboard', label: 'Whiteboard' },
  { id: 'bury_card', label: 'Bury Card' },
  { id: 'suspend_card', label: 'Suspend' },
  { id: 'play_audio', label: 'Replay Audio' },
];

export default function SettingsScreen() {
  const {
    theme,
    preferences,
    updatePreferences,
    importApkgFromPicker,
    exportDeckApkg,
    isSyncLoggedIn,
    isSyncing,
    syncProgress,
    loginSync,
    logoutSync,
    triggerSync,
  } = useCollection();

  const [focused, setFocused] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(preferences.sync.serverUrl || DEFAULT_ANKIWEB_SYNC_URL);
  const [username, setUsername] = useState(preferences.sync.username || '');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [backups, setBackups] = useState<{ name: string; uri: string }[]>([]);

  useEffect(() => {
    listAutoBackups().then(setBackups).catch(() => {});
  }, [isSyncing]);

  const handleLogin = async () => {
    if (!username.trim() || !password) {
      Alert.alert('Missing Credentials', 'Enter your AnkiWeb / Sync Server username and password.');
      return;
    }
    setLoggingIn(true);
    try {
      await loginSync(serverUrl.trim() || DEFAULT_ANKIWEB_SYNC_URL, username.trim(), password);
      setPassword('');
      Alert.alert('Connected', 'Credentials saved securely in iOS Keychain. You can now tap Sync.');
    } catch (err) {
      Alert.alert('Sign In Failed', err instanceof Error ? err.message : 'Unable to authenticate');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSyncDirection = (dir?: 'upload' | 'download') => {
    const run = async () => {
      const res = await triggerSync(dir);
      if (res?.status === 'conflict') {
        Alert.alert('Sync Conflict', res.reason, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Download from Server', onPress: () => void triggerSync('download') },
          { text: 'Upload This iPhone', onPress: () => void triggerSync('upload') },
        ]);
      } else if (res?.status === 'success') {
        Alert.alert('Sync Complete', `Mode: ${res.mode.replace('_', ' ')} · USN ${res.newUsn}`);
      }
    };

    if (dir) {
      Alert.alert(
        dir === 'upload' ? 'Force Full Upload?' : 'Force Full Download?',
        'Kardo automatically saves a local .colpkg safety backup first. Continue?',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Continue', onPress: () => void run() },
        ]
      );
    } else {
      void run();
    }
  };

  const cycleGesture = (key: keyof typeof preferences.gestures) => {
    const cur = preferences.gestures[key];
    const idx = GESTURE_ACTIONS.findIndex((g) => g.id === cur);
    const next = GESTURE_ACTIONS[(idx + 1) % GESTURE_ACTIONS.length].id;
    void updatePreferences({
      gestures: { ...preferences.gestures, [key]: next },
    });
  };

  const gestureLabel = (id: GestureAction) => GESTURE_ACTIONS.find((g) => g.id === id)?.label ?? id;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Settings</Text>
        <Text style={[styles.version, { color: theme.textMuted }]}>v1.0.0 · FSRS-6</Text>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* AnkiWeb & Custom Sync Server */}
        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>ANKIWEB & SELF-HOSTED SYNC</Text>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {isSyncLoggedIn ? (
            <View style={styles.syncSignedIn}>
              <View style={[styles.syncHeaderRow, { backgroundColor: theme.accentSoft }]}>
                <View style={styles.syncIdentity}>
                  <Cloud size={18} color={theme.accent} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={[styles.syncUser, { color: theme.text }]}>
                      {preferences.sync.username || 'Connected'}
                    </Text>
                    <Text style={[styles.syncHost, { color: theme.textMuted }]} numberOfLines={1}>
                      {preferences.sync.serverUrl}
                    </Text>
                  </View>
                </View>
                <Pressable
                  onPress={() =>
                    Alert.alert('Sign Out?', 'Remove sync key from Keychain?', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Sign Out', style: 'destructive', onPress: () => void logoutSync() },
                    ])
                  }
                  style={[styles.logoutBtn, { backgroundColor: theme.againRedSoft }]}
                >
                  <LogOut size={15} color={theme.againRed} />
                </Pressable>
              </View>

              {syncProgress && (
                <Text style={[styles.syncProgressText, { color: theme.accent, backgroundColor: theme.accentSoft }]}>
                  {syncProgress.message} ({syncProgress.percent}%)
                </Text>
              )}

              <View style={styles.syncBtnRow}>
                <Pressable
                  onPress={() => handleSyncDirection()}
                  disabled={isSyncing}
                  style={[styles.primaryBtn, { backgroundColor: theme.accent, flex: 1 }]}
                >
                  <RefreshCw size={15} color={theme.accentText} />
                  <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                    {isSyncing ? 'Syncing...' : 'Sync Now'}
                  </Text>
                </Pressable>
              </View>

              <View style={styles.oneWayRow}>
                <Pressable
                  onPress={() => handleSyncDirection('upload')}
                  style={[styles.secondaryBtn, { backgroundColor: theme.surfaceMuted, flex: 1 }]}
                >
                  <Upload size={14} color={theme.text} />
                  <Text style={[styles.secondaryBtnText, { color: theme.text }]}>Force Upload</Text>
                </Pressable>
                <Pressable
                  onPress={() => handleSyncDirection('download')}
                  style={[styles.secondaryBtn, { backgroundColor: theme.surfaceMuted, flex: 1 }]}
                >
                  <Download size={14} color={theme.text} />
                  <Text style={[styles.secondaryBtnText, { color: theme.text }]}>Force Download</Text>
                </Pressable>
              </View>

              <View style={[styles.row, { paddingHorizontal: 0, paddingBottom: 2 }]}>
                <Text style={[styles.rowLabel, { color: theme.text }]}>Sync audio & images</Text>
                <Switch
                  value={preferences.sync.syncMedia}
                  onValueChange={(v) =>
                    void updatePreferences({ sync: { ...preferences.sync, syncMedia: v } })
                  }
                />
              </View>
            </View>
          ) : (
            <View style={styles.loginForm}>
              <View style={[styles.syncHeaderRow, { backgroundColor: theme.surfaceMuted }]}>
                <Cloud size={18} color={theme.textMuted} />
                <Text style={[styles.syncStatus, { color: theme.textSecondary }]}>Not signed in</Text>
              </View>
              <View style={styles.presetRow}>
                <Pressable
                  onPress={() => setServerUrl(DEFAULT_ANKIWEB_SYNC_URL)}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor:
                        serverUrl === DEFAULT_ANKIWEB_SYNC_URL ? theme.accentSoft : theme.surfaceMuted,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.presetText,
                      {
                        color:
                          serverUrl === DEFAULT_ANKIWEB_SYNC_URL ? theme.accent : theme.textSecondary,
                      },
                    ]}
                  >
                    AnkiWeb
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setServerUrl('http://192.168.1.10:8080/')}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor:
                        serverUrl !== DEFAULT_ANKIWEB_SYNC_URL ? theme.accentSoft : theme.surfaceMuted,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.presetText,
                      {
                        color:
                          serverUrl !== DEFAULT_ANKIWEB_SYNC_URL ? theme.accent : theme.textSecondary,
                      },
                    ]}
                  >
                    Self-Hosted Server
                  </Text>
                </Pressable>
              </View>

              <TextInput
                value={serverUrl}
                onFocus={() => setFocused('serverUrl')}
                onBlur={() => setFocused(null)}
                onChangeText={setServerUrl}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="https://sync.ankiweb.net/"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'serverUrl' ? theme.accent : theme.border }]}
              />
              <TextInput
                value={username}
                onFocus={() => setFocused('username')}
                onBlur={() => setFocused(null)}
                onChangeText={setUsername}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Email / Username"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'username' ? theme.accent : theme.border }]}
              />
              <TextInput
                value={password}
                onFocus={() => setFocused('password')}
                onBlur={() => setFocused(null)}
                onChangeText={setPassword}
                secureTextEntry
                placeholder="Password"
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'password' ? theme.accent : theme.border }]}
              />
              <Pressable
                onPress={handleLogin}
                disabled={loggingIn}
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              >
                <ShieldCheck size={16} color={theme.accentText} />
                <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                  {loggingIn ? 'Authenticating...' : 'Sign In (Keychain Encrypted)'}
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        {/* Appearance */}
        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>APPEARANCE</Text>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.themeGrid}>
            {THEME_OPTIONS.map((opt) => {
              const active = preferences.themeMode === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  accessibilityState={{ selected: active }}
                  onPress={() => void updatePreferences({ themeMode: opt.id })}
                  style={[
                    styles.themeChip,
                    {
                      backgroundColor: active ? theme.accentSoft : theme.surfaceMuted,
                      borderColor: active ? theme.accent : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.swatches}>
                    {SWATCHES[opt.id].map((color, i) => (
                      <View key={i} style={[styles.swatch, { backgroundColor: color, borderColor: theme.borderStrong }]} />
                    ))}
                  </View>
                  <Text style={[styles.themeChipText, { color: active ? theme.accent : theme.text }]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[styles.row, { borderTopWidth: 1, borderTopColor: theme.border }]}>
            <Text style={[styles.rowLabel, { color: theme.text }]}>Card font scale</Text>
            <View style={styles.stepper}>
              <Pressable
                onPress={() =>
                  void updatePreferences({
                    cardFontScale: Math.max(0.8, Math.round((preferences.cardFontScale - 0.1) * 10) / 10),
                  })
                }
                style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.stepText, { color: theme.text }]}>−</Text>
              </Pressable>
              <Text style={[styles.stepVal, { color: theme.accent }]}>
                {Math.round(preferences.cardFontScale * 100)}%
              </Text>
              <Pressable
                onPress={() =>
                  void updatePreferences({
                    cardFontScale: Math.min(1.5, Math.round((preferences.cardFontScale + 0.1) * 10) / 10),
                  })
                }
                style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.stepText, { color: theme.text }]}>+</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Reviewer Preferences */}
        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>REVIEWER & AUDIO</Text>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {[
            { label: 'Haptic feedback', key: 'hapticsEnabled' as const },
            { label: 'Show next intervals on buttons', key: 'showButtonTimes' as const },
            { label: 'Show remaining deck counts', key: 'showRemainingCounts' as const },
            { label: 'Show answer timer', key: 'showAnswerTimer' as const },
            { label: 'Autoplay card audio', key: 'autoplayAudio' as const },
          ].map((item, idx) => (
            <View
              key={item.key}
              style={[
                styles.row,
                idx > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
              ]}
            >
              <Text style={[styles.rowLabel, { color: theme.text }]}>{item.label}</Text>
              <Switch
                value={preferences[item.key]}
                onValueChange={(v) => void updatePreferences({ [item.key]: v })}
              />
            </View>
          ))}
        </View>

        {/* Custom Gestures */}
        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>GESTURES (TAP TO CYCLE)</Text>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {(
            [
              ['Swipe Left', 'swipeLeft'],
              ['Swipe Right', 'swipeRight'],
              ['Swipe Up', 'swipeUp'],
              ['Swipe Down', 'swipeDown'],
              ['Double Tap', 'doubleTap'],
            ] as const
          ).map(([label, key], idx) => (
            <Pressable
              key={key}
              onPress={() => cycleGesture(key)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.surfaceMuted },
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
            >
              <Text style={[styles.rowLabel, { color: theme.text }]}>{label}</Text>
              <Text style={[styles.gestureVal, styles.gesturePill, { color: theme.accent, backgroundColor: theme.accentSoft }]}>
                {gestureLabel(preferences.gestures[key])}
              </Text>
            </Pressable>
          ))}
        </View>

        {/* Import / Export / Backups */}
        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>IMPORT, EXPORT & BACKUPS</Text>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Pressable
            onPress={() => void importApkgFromPicker(false)}
            style={[styles.row, { borderBottomWidth: 1, borderBottomColor: theme.border }]}
          >
            <Text style={[styles.rowLabel, { color: theme.text }]}>Import .apkg or .colpkg</Text>
            <Text style={[styles.gestureVal, { color: theme.accent }]}>Choose File</Text>
          </Pressable>
          <Pressable
            onPress={() => void exportDeckApkg(undefined, 'kardo-backup', true)}
            style={styles.row}
          >
            <Text style={[styles.rowLabel, { color: theme.text }]}>Export Full Collection (.colpkg)</Text>
            <Text style={[styles.gestureVal, { color: theme.reviewGreen }]}>Share</Text>
          </Pressable>
        </View>

        {backups.length > 0 && (
          <Text style={[styles.backupHint, { color: theme.textMuted }]}>
            {backups.length} automatic pre-sync backup(s) stored safely on device.
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  title: { fontFamily: FONTS.serif, fontSize: 36 },
  version: { fontFamily: FONTS.mono, fontSize: 12 },
  body: { paddingHorizontal: 20, paddingBottom: 48 },
  sectionLabel: {
    fontFamily: FONTS.sansBold,
    fontSize: 11,
    letterSpacing: 1,
    marginTop: 20,
    marginLeft: 4,
    marginBottom: 8,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  loginForm: { padding: 16, gap: 10 },
  presetRow: { flexWrap: 'wrap', flexDirection: 'row', gap: 8, marginBottom: 4 },
  presetChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  presetText: { fontFamily: FONTS.sansSemi, fontSize: 12 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: FONTS.sans,
    fontSize: 14,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 12,
    marginTop: 4,
  },
  primaryBtnText: { fontFamily: FONTS.sansBold, fontSize: 14 },
  syncSignedIn: { padding: 16, gap: 12 },
  syncStatus: { fontFamily: FONTS.sansSemi, fontSize: 13, flex: 1 },
  syncHeaderRow: { padding: 10, gap: 10, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  syncIdentity: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  syncUser: { fontFamily: FONTS.sansBold, fontSize: 15 },
  syncHost: { fontFamily: FONTS.mono, fontSize: 11, marginTop: 2 },
  logoutBtn: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  syncProgressText: { padding: 10, borderRadius: 10, fontFamily: FONTS.mono, fontSize: 12 },
  syncBtnRow: { flexDirection: 'row', gap: 8 },
  oneWayRow: { flexDirection: 'row', gap: 8 },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 11,
  },
  secondaryBtnText: { flexShrink: 1, fontFamily: FONTS.sansSemi, fontSize: 13 },
  themeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    padding: 14,
  },
  themeChip: {
    flexBasis: '45%',
    flexGrow: 1,
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  swatches: { flexDirection: 'row', gap: 4 },
  swatch: { width: 14, height: 14, borderRadius: 7, borderWidth: 1 },
  gesturePill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, overflow: 'hidden' },
  themeChipText: { fontFamily: FONTS.sansSemi, fontSize: 13 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  rowLabel: { flexShrink: 1, marginRight: 8, fontFamily: FONTS.sansMedium, fontSize: 14 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontFamily: FONTS.sansBold, fontSize: 17 },
  stepVal: { fontFamily: FONTS.monoSemi, fontSize: 13, minWidth: 40, textAlign: 'center' },
  gestureVal: { fontFamily: FONTS.sansSemi, fontSize: 13 },
  backupHint: { fontFamily: FONTS.sans, fontSize: 12, marginTop: 10, textAlign: 'center' },
});
