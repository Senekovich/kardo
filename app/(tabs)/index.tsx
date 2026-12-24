import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Flame,
  FolderPlus,
  Inbox,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
  Sliders,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react-native';
import React, { useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { DeckOptionsModal } from '@/components/DeckOptionsModal';
import { Button, Group, IconButton, ScreenHeader, Sheet, SheetAction, TextField } from '@/components/ui';
import type { AnkiDeck, DeckTreeNode } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { useCollectionActions } from '@/state/useCollectionActions';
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
          accessibilityLabel="Deck name"
          value={name}
          onChangeText={(text) => {
            setName(text);
            setError(null);
          }}
          onSubmitEditing={() => void submit()}
          placeholder="Deck name"
        />
        <Text style={[styles.nameHint, { color: error ? theme.againRed : theme.textMuted }]}>
          {error ?? 'Use :: to nest decks, for example Medicine::Cardiology'}
        </Text>
        <Button label={submitLabel} disabled={!name.trim()} onPress={() => void submit()} />
      </View>
    </Sheet>
  );
}

export default function DecksScreen() {
  const router = useRouter();
  const { repo, theme, preferences, deckTree, stats, refresh, exportDeckApkg, isSyncing, syncProgress } =
    useCollection();
  const { importPackage, sync } = useCollectionActions();

  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [actionDeck, setActionDeck] = useState<AnkiDeck | null>(null);
  const [optionsDeck, setOptionsDeck] = useState<AnkiDeck | null>(null);
  const [renamingDeck, setRenamingDeck] = useState<AnkiDeck | null>(null);

  const queue = [
    { label: 'new', count: deckTree.reduce((n, d) => n + d.counts.newCount, 0), color: theme.newBlue },
    { label: 'learning', count: deckTree.reduce((n, d) => n + d.counts.learnCount, 0), color: theme.learnAmber },
    { label: 'due', count: deckTree.reduce((n, d) => n + d.counts.reviewCount, 0), color: theme.reviewGreen },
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
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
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
      showAlert('Nothing to study', 'This deck has no active cards.');
      return;
    }
    const filtered = await repo.createFilteredDeck(
      `Custom Study · ${deck.name.split('::').pop()}`,
      rows.map((r) => Number(r.id)),
      false
    );
    await refresh();
    router.push(`/study/${filtered.id}`);
  };

  const handleDeleteDeck = (deck: AnkiDeck) => {
    const message =
      deck.dyn === 1
        ? `"${deck.name}" will be removed. Its cards return to their own decks.`
        : `"${deck.name}", its subdecks and all their cards will be deleted.`;
    showAlert('Delete this deck?', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (!repo) return;
          await repo.deleteDeck(deck.id);
          await refresh();
        },
      },
    ]);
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
            accessibilityLabel={`${node.deck.collapsed ? 'Expand' : 'Collapse'} ${node.shortName}`}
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
          accessibilityLabel={`Study ${node.shortName}, ${newCount} new, ${learnCount} learning, ${reviewCount} due`}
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
              {node.shortName}
            </Text>
            <Text style={[styles.deckMeta, { color: theme.textMuted }]}>
              {node.deck.dyn === 1 ? 'Custom study, ' : ''}
              {totalCards} {totalCards === 1 ? 'card' : 'cards'}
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
          label={`Options for ${node.shortName}`}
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
        <View style={styles.headerActions}>
          <IconButton icon={Download} label="Import a deck file" onPress={() => void importPackage()} />
          <IconButton icon={RefreshCw} label="Sync" selected={isSyncing} onPress={() => void sync()} />
        </View>
      </ScreenHeader>

      {syncProgress && (
        <View accessibilityLiveRegion="polite" style={styles.syncStatus}>
          <Text style={[styles.syncText, { color: theme.accent }]}>{syncProgress.message}</Text>
          <View style={[styles.syncTrack, { backgroundColor: theme.accentSoft }]}>
            <View style={{ width: `${syncProgress.percent}%`, height: '100%', backgroundColor: theme.accent }} />
          </View>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={theme.accent} />}
      >
        {!hasCards && (
          <View style={styles.today}>
            <Text style={[styles.todayTitle, { color: theme.text }]}>Add your first cards</Text>
            <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
              Import an Anki deck (.apkg or .colpkg), or write a card yourself.
            </Text>
            <Button icon={Download} label="Import a deck" onPress={() => void importPackage()} />
          </View>
        )}

        {hasCards && (
          <View style={styles.today}>
          <Text style={[styles.todayDate, { color: theme.textMuted }]}>
            {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          </Text>
          <Text style={[styles.todayTitle, { color: theme.text }]}>
            {queueTotal > 0
              ? `${queueTotal} ${queueTotal === 1 ? 'card' : 'cards'} to study`
              : reviewed > 0
                ? 'All done for today'
                : 'Nothing due today'}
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
              {reviewed} {reviewed === 1 ? 'review' : 'reviews'} today
            </Text>
            {streak > 0 && (
              <View style={styles.streak}>
                <Flame size={15} color={theme.learnAmber} />
                <Text style={[styles.legendText, { color: theme.textMuted }]}>{streak}-day streak</Text>
              </View>
            )}
          </View>
        </View>
        )}

        <View style={styles.listHeader}>
          <Text accessibilityRole="header" style={[styles.listTitle, { color: theme.text }]}>
            Decks
          </Text>
          <Text style={[styles.columnLabel, { color: theme.newBlue }]}>New</Text>
          <Text style={[styles.columnLabel, { color: theme.learnAmber }]}>Learn</Text>
          <Text style={[styles.columnLabel, { color: theme.reviewGreen }]}>Due</Text>
          <IconButton icon={FolderPlus} label="Create deck" onPress={() => setCreating(true)} />
        </View>
        <Group>{visibleNodes.map(renderDeck)}</Group>
      </ScrollView>

      <View style={styles.fab}>
        <Button
          icon={Plus}
          label="Add card"
          onPress={() => {
            hapticTap();
            router.push('/editor');
          }}
        />
      </View>

      {creating && (
        <DeckNameSheet
          title="New deck"
          initialName=""
          submitLabel="Create deck"
          onClose={() => setCreating(false)}
          onSubmit={async (name) => {
            await repo?.ensureDeck(name);
            await refresh();
          }}
        />
      )}

      {renamingDeck && (
        <DeckNameSheet
          title="Rename deck"
          initialName={renamingDeck.name}
          submitLabel="Save name"
          onClose={() => setRenamingDeck(null)}
          onSubmit={async (name) => {
            await repo?.renameDeck(renamingDeck.id, name);
            await refresh();
          }}
        />
      )}

      <Sheet
        visible={Boolean(actionDeck)}
        title={actionDeck?.name.split('::').pop() ?? ''}
        onClose={() => setActionDeck(null)}
      >
        {actionDeck?.dyn === 1 ? (
          <SheetAction
            icon={Undo2}
            label="Return cards to their decks"
            onPress={closeThen(async (deck) => {
              await repo?.emptyFilteredDeck(deck.id);
              await refresh();
            })}
          />
        ) : (
          <>
            <SheetAction icon={Sliders} label="Deck options" onPress={closeThen(setOptionsDeck)} />
            <SheetAction
              icon={Sparkles}
              label="Study ahead without rescheduling"
              onPress={closeThen((deck) => void handleCramDeck(deck))}
            />
            <SheetAction
              icon={Inbox}
              label="Unbury cards"
              onPress={closeThen(async (deck) => {
                await repo?.unburyDeck(deck.id);
                await refresh();
              })}
            />
          </>
        )}
        <SheetAction icon={Pencil} label="Rename" onPress={closeThen(setRenamingDeck)} />
        <SheetAction
          icon={Share2}
          label="Export as .apkg"
          onPress={closeThen((deck) => void exportDeckApkg(deck.id, deck.name, true))}
        />
        {actionDeck?.id !== 1 && (
          <SheetAction danger icon={Trash2} label="Delete deck" onPress={closeThen(handleDeleteDeck)} />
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
  headerActions: { flexDirection: 'row' },
  syncStatus: { paddingHorizontal: 20, paddingBottom: 8, gap: 8 },
  syncText: { fontFamily: FONTS.sansMedium, fontSize: 13 },
  syncTrack: { height: 3, borderRadius: 2, overflow: 'hidden' },
  // The bottom space keeps the last deck clear of the Add card button.
  scrollContent: { paddingHorizontal: 16, paddingBottom: 92 },
  today: { paddingHorizontal: 4, paddingTop: 10, paddingBottom: 14 },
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
