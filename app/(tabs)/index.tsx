import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import CloudUpload from 'lucide-react-native/icons/cloud-upload';
import Download from 'lucide-react-native/icons/download';
import Flame from 'lucide-react-native/icons/flame';
import FolderPlus from 'lucide-react-native/icons/folder-plus';
import Inbox from 'lucide-react-native/icons/inbox';
import Library from 'lucide-react-native/icons/library';
import MoreHorizontal from 'lucide-react-native/icons/ellipsis';
import Pencil from 'lucide-react-native/icons/pencil';
import Plus from 'lucide-react-native/icons/plus';
import Share2 from 'lucide-react-native/icons/share-2';
import Sliders from 'lucide-react-native/icons/sliders-vertical';
import Sparkles from 'lucide-react-native/icons/sparkles';
import Trash2 from 'lucide-react-native/icons/trash-2';
import Undo2 from 'lucide-react-native/icons/undo-2';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { DeckOptionsModal } from '@/components/DeckOptionsModal';
import { RefreshScrollView } from '@/components/RefreshScrollView';
import { CAN_DROP_FILES } from '@/components/DropImport';
import { Button, Group, IconButton, ScreenHeader, Sheet, SheetAction, TextField } from '@/components/ui';
import type { AnkiDeck, DeckTreeNode } from '@/core/types';
import { displayName } from '@/core/displayName';
import { useCollection } from '@/state/CollectionContext';
import { useServer } from '@/state/ServerContext';
import { useImportPackage } from '@/state/useImportPackage';
import { FONTS } from '@/theme/tokens';

interface DeckNameSheetProps {
  title: string;
  initialName: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}

function DeckNameSheet({ title, initialName, submitLabel, onSubmit, onClose }: DeckNameSheetProps) {
  const { theme } = useCollection();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    try {
      await onSubmit(name);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Sheet visible title={title} onClose={onClose}>
      <View style={styles.nameForm}>
        <TextField
          autoFocus
          accessibilityLabel="デッキ名"
          value={name}
          onChangeText={(text) => {
            setName(text);
            setError(null);
          }}
          onSubmitEditing={() => void submit()}
          placeholder="デッキ名"
        />
        <Text style={[styles.nameHint, { color: error ? theme.againRed : theme.textMuted }]}>
          {error ?? ':: で区切ると階層にできます（例: 英語::単語）'}
        </Text>
        <Button label={submitLabel} disabled={!name.trim()} onPress={() => void submit()} />
      </View>
    </Sheet>
  );
}

export default function DecksScreen() {
  const router = useRouter();
  const { repo, theme, preferences, deckTree, stats, refresh, exportDeckApkg } = useCollection();
  const importPackage = useImportPackage();
  const { account, linkedDecks, transfer, syncNow, share } = useServer();

  const [creating, setCreating] = useState(false);
  const [actionDeck, setActionDeck] = useState<AnkiDeck | null>(null);
  const [optionsDeck, setOptionsDeck] = useState<AnkiDeck | null>(null);
  const [renamingDeck, setRenamingDeck] = useState<AnkiDeck | null>(null);

  const queue = [
    { label: '新規', count: deckTree.reduce((n, d) => n + d.counts.newCount, 0), color: theme.newBlue },
    { label: '習得中', count: deckTree.reduce((n, d) => n + d.counts.learnCount, 0), color: theme.learnAmber },
    { label: '復習', count: deckTree.reduce((n, d) => n + d.counts.reviewCount, 0), color: theme.reviewGreen },
  ];
  const queueTotal = queue.reduce((n, part) => n + part.count, 0);
  const hasCards = deckTree.some((d) => d.counts.totalCards > 0);
  const reviewed = stats?.reviewedToday ?? 0;
  const streak = stats?.currentStreakDays ?? 0;

  const hapticTap = () => {
    if (preferences.hapticsEnabled && Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  };

  const handleRefresh = async () => {
    await refresh();
    await syncNow();
  };

  const handleToggleCollapse = async (node: DeckTreeNode) => {
    if (!repo) return;
    hapticTap();
    await repo.setDeckCollapsed(node.deck.id, !node.deck.collapsed);
    await refresh();
  };

  const handleCramDeck = async (deck: AnkiDeck) => {
    if (!repo) return;
    const ids = repo.getDeckAndSubdeckIds(deck.id);
    const placeholders = ids.map(() => '?').join(',');
    const rows = await repo.db.getAll<{ id: number }>(
      `SELECT id FROM cards WHERE (did IN (${placeholders}) OR odid IN (${placeholders})) AND queue >= 0 LIMIT 100`,
      [...ids, ...ids]
    );
    if (rows.length === 0) {
      showAlert('学習できるカードがありません', 'このデッキには有効なカードがありません。');
      return;
    }
    const filtered = await repo.createFilteredDeck(
      `自習 · ${deck.name.split('::').pop()}`,
      rows.map((r) => Number(r.id)),
      false
    );
    await refresh();
    router.push(`/study/${filtered.id}`);
  };

  const handleDeleteDeck = (deck: AnkiDeck) => {
    const message =
      deck.dyn === 1
        ? `「${deck.name}」を削除します。中のカードは元のデッキに戻ります。`
        : `「${deck.name}」と、その下のデッキ、中のカードをすべて削除します。`;
    showAlert('このデッキを削除しますか？', message, [
      { text: 'キャンセル', style: 'cancel' },
      {
        text: '削除',
        style: 'destructive',
        onPress: async () => {
          if (!repo) return;
          await repo.deleteDeck(deck.id);
          await refresh();
        },
      },
    ]);
  };

  const isShared = (deck: AnkiDeck) => Object.values(linkedDecks).some((link) => link.localDeckId === deck.id);

  const handleShareDeck = (deck: AnkiDeck) => {
    if (!account) {
      router.push('/shared');
      return;
    }
    showAlert(
      isShared(deck) ? '共有中のデッキを更新しますか？' : 'このデッキを共有しますか？',
      `「${deck.name}」が画像と音声ごと、参加者全員の端末に自動でダウンロードされます。あなたの学習記録は含まれません。`,
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: isShared(deck) ? '更新' : '共有',
          onPress: () => {
            router.push('/shared');
            void share(deck.id);
          },
        },
      ]
    );
  };

  const closeThen = (action: (deck: AnkiDeck) => void) => () => {
    if (!actionDeck) return;
    setActionDeck(null);
    action(actionDeck);
  };

  const visibleNodes: DeckTreeNode[] = [];
  const collectVisible = (nodes: DeckTreeNode[]) => {
    for (const node of nodes) {
      visibleNodes.push(node);
      if (!node.deck.collapsed) collectVisible(node.children);
    }
  };
  collectVisible(deckTree);

  const renderDeck = (node: DeckTreeNode, index: number) => {
    const { newCount, learnCount, reviewCount, totalCards } = node.counts;
    const Chevron = node.deck.collapsed ? ChevronRight : ChevronDown;
    return (
      <View
        key={node.deck.id}
        style={[
          styles.deckRow,
          { paddingLeft: 4 + Math.min(node.depth, 4) * 16 },
          index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderStrong },
        ]}
      >
        {node.children.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${displayName(node.shortName)}を${node.deck.collapsed ? '開く' : '閉じる'}`}
            onPress={() => void handleToggleCollapse(node)}
            style={styles.chevron}
          >
            <Chevron size={18} color={theme.textMuted} />
          </Pressable>
        ) : (
          <View style={{ width: node.depth === 0 ? 12 : 36 }} />
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${displayName(node.shortName)}を学習、新規${newCount}、習得中${learnCount}、復習${reviewCount}`}
          onPress={() => {
            hapticTap();
            router.push(`/study/${node.deck.id}`);
          }}
          onLongPress={() => {
            hapticTap();
            setActionDeck(node.deck);
          }}
          style={({ pressed }) => [styles.deckMain, pressed && { opacity: 0.55 }]}
        >
          <View style={styles.deckTitle}>
            <Text
              numberOfLines={2}
              style={[styles.deckName, { color: node.deck.dyn === 1 ? theme.easyViolet : theme.text }]}
            >
              {displayName(node.shortName)}
            </Text>
            <Text style={[styles.deckMeta, { color: theme.textMuted }]}>
              {node.deck.dyn === 1 ? '自習、' : ''}
              {totalCards}枚
            </Text>
          </View>
          {(
            [
              [newCount, theme.newBlue],
              [learnCount, theme.learnAmber],
              [reviewCount, theme.reviewGreen],
            ] as const
          ).map(([count, color], i) => (
            <Text key={i} numberOfLines={1} style={[styles.count, { color: count ? color : theme.textMuted }]}>
              {count >= 10000 ? `${Math.floor(count / 1000)}k` : count}
            </Text>
          ))}
        </Pressable>

        <IconButton
          icon={MoreHorizontal}
          label={`${displayName(node.shortName)}のメニュー`}
          color={theme.textMuted}
          onPress={() => {
            hapticTap();
            setActionDeck(node.deck);
          }}
        />
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <ScreenHeader title="Kardo">
        <IconButton icon={Library} label="共有デッキ" onPress={() => router.push('/shared')} />
        <IconButton icon={Download} label="デッキファイルを読み込む" onPress={() => void importPackage()} />
      </ScreenHeader>

      <RefreshScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        onRefresh={handleRefresh}
      >
        {transfer && (
          <Text style={[styles.transfer, { color: theme.accent }]}>
            「{transfer.name}」を{transfer.label}
          </Text>
        )}
        {!hasCards && (
          <View style={styles.today}>
            <Text style={[styles.todayTitle, { color: theme.text }]}>最初のカードを追加しましょう</Text>
            <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
              Ankiのデッキ（.apkg / .colpkg）を読み込む{CAN_DROP_FILES ? 'かここにドロップする' : ''}か、自分でカードを作れます。
            </Text>
            <Button icon={Download} label="デッキを読み込む" onPress={() => void importPackage()} />
          </View>
        )}

        {hasCards && (
          <View style={styles.today}>
          <Text style={[styles.todayDate, { color: theme.textMuted }]}>
            {new Date().toLocaleDateString('ja', { weekday: 'long', month: 'long', day: 'numeric' })}
          </Text>
          <Text style={[styles.todayTitle, { color: theme.text }]}>
            {queueTotal > 0
              ? `今日の学習は${queueTotal}枚`
              : reviewed > 0
                ? '今日の学習は完了です'
                : '今日の学習はありません'}
          </Text>

          {queueTotal > 0 && (
            <>
              <View style={styles.queueBar}>
                {queue.map(
                  (part) =>
                    part.count > 0 && (
                      <View key={part.label} style={{ flex: part.count, minWidth: 6, backgroundColor: part.color }} />
                    )
                )}
              </View>
              <View style={styles.queueLegend}>
                {queue.map((part) => (
                  <Text key={part.label} style={[styles.legendText, { color: theme.textSecondary }]}>
                    <Text style={[styles.legendCount, { color: part.color }]}>{part.count}</Text> {part.label}
                  </Text>
                ))}
              </View>
            </>
          )}

          <View style={styles.todayFooter}>
            <Text style={[styles.legendText, { color: theme.textMuted }]}>
              今日の回答 {reviewed}回
            </Text>
            {streak > 0 && (
              <View style={styles.streak}>
                <Flame size={15} color={theme.learnAmber} />
                <Text style={[styles.legendText, { color: theme.textMuted }]}>{streak}日連続</Text>
              </View>
            )}
          </View>
        </View>
        )}

        <View style={styles.listHeader}>
          <Text accessibilityRole="header" style={[styles.listTitle, { color: theme.text }]}>
            デッキ
          </Text>
          <Text style={[styles.columnLabel, { color: theme.newBlue }]}>新規</Text>
          <Text style={[styles.columnLabel, { color: theme.learnAmber }]}>習得中</Text>
          <Text style={[styles.columnLabel, { color: theme.reviewGreen }]}>復習</Text>
          <IconButton icon={FolderPlus} label="デッキを作成" onPress={() => setCreating(true)} />
        </View>
        <Group>{visibleNodes.map(renderDeck)}</Group>
      </RefreshScrollView>

      <View style={styles.fab}>
        <Button
          icon={Plus}
          label="カードを追加"
          onPress={() => {
            hapticTap();
            router.push('/editor');
          }}
        />
      </View>

      {creating && (
        <DeckNameSheet
          title="新しいデッキ"
          initialName=""
          submitLabel="作成"
          onClose={() => setCreating(false)}
          onSubmit={async (name) => {
            await repo?.ensureDeck(name);
            await refresh();
          }}
        />
      )}

      {renamingDeck && (
        <DeckNameSheet
          title="デッキ名を変更"
          initialName={renamingDeck.name}
          submitLabel="保存"
          onClose={() => setRenamingDeck(null)}
          onSubmit={async (name) => {
            await repo?.renameDeck(renamingDeck.id, name);
            await refresh();
          }}
        />
      )}

      <Sheet
        visible={Boolean(actionDeck)}
        title={displayName(actionDeck?.name.split('::').pop() ?? '')}
        onClose={() => setActionDeck(null)}
      >
        {actionDeck?.dyn === 1 ? (
          <SheetAction
            icon={Undo2}
            label="カードを元のデッキに戻す"
            onPress={closeThen(async (deck) => {
              await repo?.emptyFilteredDeck(deck.id);
              await refresh();
            })}
          />
        ) : (
          <>
            <SheetAction icon={Sliders} label="デッキの設定" onPress={closeThen(setOptionsDeck)} />
            <SheetAction
              icon={Sparkles}
              label="予定を変えずに自習する"
              onPress={closeThen((deck) => void handleCramDeck(deck))}
            />
            <SheetAction
              icon={Inbox}
              label="延期したカードを戻す"
              onPress={closeThen(async (deck) => {
                await repo?.unburyDeck(deck.id);
                await refresh();
              })}
            />
          </>
        )}
        <SheetAction icon={Pencil} label="名前を変更" onPress={closeThen(setRenamingDeck)} />
        <SheetAction
          icon={Share2}
          label=".apkgで書き出す"
          onPress={closeThen((deck) => void exportDeckApkg(deck.id, deck.name, true))}
        />
        {actionDeck?.dyn === 0 && (
          <SheetAction
            icon={CloudUpload}
            label={isShared(actionDeck) ? '共有中のデッキを更新' : 'みんなに共有'}
            onPress={closeThen(handleShareDeck)}
          />
        )}
        {actionDeck?.id !== 1 && (
          <SheetAction danger icon={Trash2} label="デッキを削除" onPress={closeThen(handleDeleteDeck)} />
        )}
      </Sheet>

      {repo && optionsDeck && (
        <DeckOptionsModal repo={repo} deck={optionsDeck} onClose={() => setOptionsDeck(null)} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  // The bottom space keeps the last deck clear of the button.
  scrollContent: { paddingHorizontal: 16, paddingBottom: 92 },
  today: { paddingHorizontal: 4, paddingTop: 10, paddingBottom: 14 },
  transfer: { paddingHorizontal: 4, paddingTop: 10, fontFamily: FONTS.sansMedium, fontSize: 14, lineHeight: 20 },
  todayDate: { fontFamily: FONTS.sansMedium, fontSize: 14 },
  todayTitle: { fontFamily: FONTS.sansBold, fontSize: 25, lineHeight: 32, letterSpacing: -0.5, marginTop: 2 },
  emptyText: { fontFamily: FONTS.sans, fontSize: 15, lineHeight: 22, marginTop: 6, marginBottom: 18 },
  queueBar: { flexDirection: 'row', gap: 3, height: 10, borderRadius: 5, overflow: 'hidden', marginTop: 16 },
  queueLegend: { flexDirection: 'row', flexWrap: 'wrap', gap: 18, marginTop: 10 },
  legendText: { fontFamily: FONTS.sansMedium, fontSize: 14, fontVariant: ['tabular-nums'] },
  legendCount: { fontFamily: FONTS.sansBold },
  todayFooter: { flexDirection: 'row', flexWrap: 'wrap', gap: 18, marginTop: 12 },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  listHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: 4, paddingRight: 4 },
  listTitle: { flex: 1, fontFamily: FONTS.sansBold, fontSize: 17 },
  columnLabel: { width: 42, textAlign: 'right', fontFamily: FONTS.sansSemi, fontSize: 12 },
  deckRow: { flexDirection: 'row', alignItems: 'center', paddingRight: 4 },
  deckMain: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 62 },
  chevron: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  deckTitle: { flex: 1, paddingVertical: 10 },
  deckName: { fontFamily: FONTS.sansSemi, fontSize: 16, lineHeight: 21 },
  deckMeta: { fontFamily: FONTS.sans, fontSize: 13, marginTop: 1 },
  count: {
    width: 42,
    textAlign: 'right',
    fontFamily: FONTS.sansSemi,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  fab: { position: 'absolute', right: 16, bottom: 16 },
  nameForm: { gap: 12, paddingHorizontal: 22, paddingTop: 8, paddingBottom: 8 },
  nameHint: { fontFamily: FONTS.sans, fontSize: 14, lineHeight: 20 },
});
