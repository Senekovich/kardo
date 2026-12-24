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
  { id: 'system', label: '自動', left: LIGHT_PALETTE, right: DARK_PALETTE },
  { id: 'light', label: 'ペーパー', left: LIGHT_PALETTE, right: LIGHT_PALETTE },
  { id: 'dark', label: 'ダーク', left: DARK_PALETTE, right: DARK_PALETTE },
  { id: 'oled', label: 'ブラック', left: OLED_PALETTE, right: OLED_PALETTE },
];

const GESTURE_ACTIONS: { id: GestureAction; label: string }[] = [
  { id: 'none', label: 'なし' },
  { id: 'flip_or_good', label: '解答を表示、次に「正解」' },
  { id: 'again', label: 'もう一度' },
  { id: 'hard', label: '難しい' },
  { id: 'good', label: '正解' },
  { id: 'easy', label: '簡単' },
  { id: 'undo', label: '元に戻す' },
  { id: 'toggle_whiteboard', label: '手書き' },
  { id: 'bury_card', label: '明日まで延期' },
  { id: 'suspend_card', label: 'カードを保留' },
  { id: 'flag_red', label: '赤い旗を付ける' },
  { id: 'play_audio', label: '音声をもう一度再生' },
];

type GestureKey = keyof AppPreferences['gestures'];

const GESTURES: { id: GestureKey; label: string }[] = [
  { id: 'swipeLeft', label: '左にスワイプ' },
  { id: 'swipeRight', label: '右にスワイプ' },
  { id: 'swipeUp', label: '上にスワイプ' },
  { id: 'swipeDown', label: '下にスワイプ' },
  { id: 'doubleTap', label: 'ダブルタップ' },
];

const REVIEW_SWITCHES = [
  { key: 'showButtonTimes', label: '回答ボタンに次の間隔を表示' },
  { key: 'showRemainingCounts', label: '残りの枚数を表示' },
  { key: 'showAnswerTimer', label: '回答時間を表示' },
  { key: 'autoplayAudio', label: '音声を自動で再生' },
] as const;

function describeBackup(name: string): { label: string; hint: string } {
  const match = /^kardo-backup-(\w+)-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)/.exec(name);
  if (!match) return { label: name, hint: '' };
  const [, reason, date, h, m, s] = match;
  return {
    label: new Date(`${date}T${h}:${m}:${s}Z`).toLocaleString('ja', { dateStyle: 'medium', timeStyle: 'short' }),
    hint: reason === 'prerestore' ? 'バックアップ復元の直前' : '全体同期の直前',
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
      'このバックアップを復元しますか？',
      `${describeBackup(name).label}の状態に戻します。今の状態は先にバックアップとして保存されます。`,
      [
        { text: 'キャンセル', style: 'cancel' },
        { text: '復元', onPress: () => void restoreBackup(name) },
      ]
    );

  const confirmSignOut = () =>
    showAlert('サインアウトしますか？', '次にサインインするときは個人キーが必要です。デッキと学習記録はこの端末に残ります。', [
      { text: 'キャンセル', style: 'cancel' },
      { text: 'サインアウト', onPress: () => void signOut() },
    ]);

  const confirmDeleteAccount = () =>
    showAlert(
      'アカウントを削除しますか？',
      '名前と学習記録をサーバーから削除します。共有したデッキは、管理者が削除するまで残ります。この端末の中身は変わりません。',
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '削除',
          style: 'destructive',
          onPress: async () => {
            try {
              await server!.deleteAccount();
              await signOut();
            } catch (err) {
              showAlert('削除できませんでした', (err as Error).message);
            }
          },
        },
      ]
    );

  const valueStyle = [styles.value, { color: theme.textSecondary }];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <ScreenHeader title="設定" />
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <SectionTitle>共有デッキと同期</SectionTitle>
        <Group>
          <Row
            first
            label="共有デッキ"
            hint={account ? `${account.name}として参加中` : '参加するとデッキが届き、学習記録を同期できます'}
            onPress={() => router.push('/shared')}
          >
            <ChevronRight size={16} color={theme.textMuted} />
          </Row>
          {account && (
            <>
              <Row
                label="デッキと学習記録の同期"
                hint={
                  lastSync
                    ? `最終同期 ${new Date(lastSync).toLocaleTimeString('ja', { timeStyle: 'short' })}`
                    : '共有デッキだけが対象です'
                }
                onPress={syncing ? undefined : () => void syncNow()}
              >
                <Text style={[styles.value, { color: theme.accent }]}>{syncing ? '同期中...' : '今すぐ同期'}</Text>
              </Row>
              <Row
                label="個人キーを表示"
                hint="別の端末でサインインするときに使います"
                onPress={() =>
                  showAlert(
                    'あなたの個人キー',
                    `${account.key}\n\n別の端末で「共有デッキ」を開き、「別の端末で参加済みの方」を選んで、このキーを入力してください。再発行できないので控えておいてください。このキーを知っている人は誰でもあなたのアカウントを使えます。`,
                    [
                      { text: Platform.OS === 'web' ? 'コピー' : '送る', onPress: () => void passOnKey(account.key) },
                      { text: '閉じる' },
                    ]
                  )
                }
              >
                <ChevronRight size={16} color={theme.textMuted} />
              </Row>
              <Row label="サインアウト" onPress={confirmSignOut} />
              <Row label="アカウントを削除" onPress={confirmDeleteAccount} />
            </>
          )}
        </Group>

        <SectionTitle>外観</SectionTitle>
        <Group>
          <View style={styles.themes}>
            {THEME_OPTIONS.map(({ id, label, left, right }) => {
              const active = preferences.themeMode === id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  accessibilityLabel={`テーマ: ${label}`}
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
          <Row label="カードの文字サイズ">
            <Stepper
              label="カードの文字サイズ"
              value={`${Math.round(preferences.cardFontScale * 100)}%`}
              onStep={(direction) => {
                const tenths = Math.round(preferences.cardFontScale * 10) + direction;
                void updatePreferences({ cardFontScale: Math.min(15, Math.max(8, tenths)) / 10 });
              }}
            />
          </Row>
        </Group>

        <SectionTitle>学習中</SectionTitle>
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
            <Row label="振動">
              <Toggle
                label="振動"
                value={preferences.hapticsEnabled}
                onChange={(hapticsEnabled) => void updatePreferences({ hapticsEnabled })}
              />
            </Row>
          )}
        </Group>

        <SectionTitle>カードの操作</SectionTitle>
        <Group>
          {GESTURES.map(({ id, label }, i) => (
            <Row key={id} first={i === 0} label={label} onPress={() => setEditingGesture(id)}>
              <Text style={valueStyle}>{GESTURE_ACTIONS.find((a) => a.id === preferences.gestures[id])?.label}</Text>
              <ChevronRight size={16} color={theme.textMuted} />
            </Row>
          ))}
        </Group>

        <SectionTitle>データ</SectionTitle>
        <Group>
          <Row
            first
            label="デッキを読み込む"
            hint={CAN_DROP_FILES ? '.apkg / .colpkg。画面にファイルをドロップしても読み込めます。' : '.apkg / .colpkg'}
            onPress={() => void importPackage()}
          >
            <ChevronRight size={16} color={theme.textMuted} />
          </Row>
          <Row
            label="すべて書き出す"
            hint="カード、履歴、画像と音声を1つの.colpkgにまとめます"
            onPress={() => void exportDeckApkg(undefined, 'kardo-backup', true)}
          >
            <ChevronRight size={16} color={theme.textMuted} />
          </Row>
        </Group>

        {backups.length > 0 && (
          <>
            <SectionTitle>自動バックアップ</SectionTitle>
            <Group>
              {backups.map(({ name }, i) => {
                const { label, hint } = describeBackup(name);
                return (
                  <Row key={name} first={i === 0} label={label} hint={hint} onPress={() => confirmRestore(name)}>
                    <Text style={[styles.value, { color: theme.accent }]}>復元</Text>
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
