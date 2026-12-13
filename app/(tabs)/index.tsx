import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Flame,
  FolderPlus,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Share2,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DeckOptionsModal } from '@/components/DeckOptionsModal';
import type { AnkiDeck, DeckTreeNode } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

export default function DecksScreen() {
  const router = useRouter();
  const {
    repo,
    theme,
    preferences,
    deckTree,
    stats,
    refresh,
    importApkgFromPicker,
    exportDeckApkg,
    isSyncing,
    syncProgress,
    isSyncLoggedIn,
    triggerSync,
  } = useCollection();

  const [refreshing, setRefreshing] = useState(false);
  const [newDeckModal, setNewDeckModal] = useState(false);
  const [newDeckName, setNewDeckName] = useState('');
  const [actionDeck, setActionDeck] = useState<AnkiDeck | null>(null);
  const [optionsDeck, setOptionsDeck] = useState<AnkiDeck | null>(null);
  const [renameDeckTarget, setRenameDeckTarget] = useState<AnkiDeck | null>(null);
  const [renameText, setRenameText] = useState('');

  const totalDueSummary = useMemo(() => {
    let n = 0;
    let l = 0;
    let r = 0;
    for (const root of deckTree) {
      n += root.counts.newCount;
      l += root.counts.learnCount;
      r += root.counts.reviewCount;
    }
    return { newCount: n, learnCount: l, reviewCount: r, total: n + l + r };
  }, [deckTree]);

  const reviewed = stats?.reviewedToday ?? 0;
  const queueProgress = reviewed / Math.max(1, reviewed + totalDueSummary.total);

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

  const handleSyncPress = async () => {
    hapticTap();
    if (!isSyncLoggedIn) {
      router.push('/(tabs)/settings');
      return;
    }
    const res = await triggerSync();
    if (res?.status === 'conflict') {
      Alert.alert('Sync Conflict', res.reason, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Download from Server', onPress: () => void triggerSync('download') },
        { text: 'Upload This iPhone', onPress: () => void triggerSync('upload') },
      ]);
    } else if (res?.status === 'success') {
      Alert.alert(
        'Synced',
        `Sync complete (${res.mode.replace('_', ' ')}). Media downloaded: ${res.mediaDownloaded}.`
      );
    }
  };

  const handleImport = async () => {
    hapticTap();
    const res = await importApkgFromPicker(false);
    if (res) {
      Alert.alert(
        'Package Imported',
        `Imported ${res.notesImported} notes (${res.cardsImported} cards) and ${res.mediaFilesImported} media files from .${res.sourceFormat}.`
      );
    }
  };

  const handleCreateDeck = async () => {
    if (!repo || !newDeckName.trim()) return;
    await repo.ensureDeck(newDeckName.trim());
    setNewDeckName('');
    setNewDeckModal(false);
    await refresh();
  };

  const handleRenameSubmit = async () => {
    if (!repo || !renameDeckTarget || !renameText.trim()) return;
    await repo.renameDeck(renameDeckTarget.id, renameText.trim());
    setRenameDeckTarget(null);
    await refresh();
  };

  const handleToggleCollapse = async (node: DeckTreeNode) => {
    if (!repo) return;
    hapticTap();
    await repo.setDeckCollapsed(node.deck.id, !node.deck.collapsed);
    await refresh();
  };

  const handleCramDeck = async (deck: AnkiDeck) => {
    if (!repo) return;
    setActionDeck(null);
    const ids = repo.getDeckAndSubdeckIds(deck.id);
    const placeholders = ids.map(() => '?').join(',');
    const rows = await repo.db.getAll<{ id: number }>(
      `SELECT id FROM cards WHERE did IN (${placeholders}) AND queue >= 0 LIMIT 100`,
      ids
    );
    if (rows.length === 0) {
      Alert.alert('No Cards', 'This deck has no active cards to cram.');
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
    setActionDeck(null);
    Alert.alert(
      'Delete Deck?',
      `Delete "${deck.name}" and all cards inside it?`,
      [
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
      ]
    );
  };

  const renderNode = (node: DeckTreeNode): React.ReactNode => {
    const hasChildren = node.children.length > 0;
    const isFiltered = node.deck.dyn === 1;
    const isDueZero =
      node.counts.newCount === 0 && node.counts.learnCount === 0 && node.counts.reviewCount === 0;

    return (
      <View key={node.deck.id}>
        <Pressable
          onPress={() => {
            hapticTap();
            router.push(`/study/${node.deck.id}`);
          }}
          onLongPress={() => {
            hapticTap();
            setActionDeck(node.deck);
          }}
          style={({ pressed }) => [
            styles.deckRow,
            {
              backgroundColor: pressed ? theme.surfaceMuted : theme.surface,
              borderColor: pressed ? theme.borderStrong : theme.border,
              transform: [{ scale: pressed ? 0.986 : 1 }],
            },
          ]}
        >
          <View style={styles.deckLeft}>
            {hasChildren ? (
              <Pressable
                accessibilityLabel={node.deck.collapsed ? 'Expand deck' : 'Collapse deck'}
                onPress={() => handleToggleCollapse(node)}
                hitSlop={10}
                style={[styles.chevronBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                {node.deck.collapsed ? (
                  <ChevronRight size={14} color={theme.textSecondary} />
                ) : (
                  <ChevronDown size={14} color={theme.textSecondary} />
                )}
              </Pressable>
            ) : (
              <View
                style={[
                  styles.dotIndicator,
                  {
                    backgroundColor: isFiltered
                      ? theme.easyViolet
                      : isDueZero
                        ? theme.borderStrong
                        : theme.accent,
                  },
                ]}
              />
            )}

            <View style={styles.deckTitleWrap}>
              <Text
                style={[
                  styles.deckName,
                  {
                    color: isFiltered ? theme.easyViolet : theme.text,
                    opacity: isDueZero ? 0.68 : 1,
                  },
                ]}
                numberOfLines={2}
              >
                {node.shortName}
              </Text>
              <Text style={[styles.deckMeta, { color: theme.textMuted }]}>
                {node.counts.totalCards} {node.counts.totalCards === 1 ? 'card' : 'cards'}{isFiltered ? ' · Filtered' : ''}
              </Text>
            </View>
          </View>

          <View style={styles.deckRight}>
            <View style={styles.countsRow}>
              {([
                [node.counts.newCount, theme.newBlue, 'new'],
                [node.counts.learnCount, theme.learnAmber, 'learning'],
                [node.counts.reviewCount, theme.reviewGreen, 'due'],
              ] as const).map(([count, color, label]) => (
                <Text
                  key={label}
                  accessibilityLabel={`${count} ${label}`}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={[styles.countNum, {
                    color: count ? color : theme.textMuted,
                    fontSize: count > 999 ? 10 : 13,
                    opacity: count ? 1 : 0.6,
                  }]}
                >
                  {count >= 10000 ? `${Math.floor(count / 1000)}k` : count}
                </Text>
              ))}
            </View>

            <Pressable
              onPress={() => {
                hapticTap();
                setActionDeck(node.deck);
              }}
              hitSlop={10}
              accessibilityLabel={`Options for ${node.shortName}`}
              style={styles.moreBtn}
            >
              <MoreHorizontal size={17} color={theme.textMuted} />
            </Pressable>
          </View>
        </Pressable>

        {hasChildren && !node.deck.collapsed && (
          <View style={[styles.childrenWrap, node.depth < 4 && {
            marginLeft: node.depth === 0 ? 20 : 9,
            paddingLeft: 6, borderLeftWidth: 1, borderLeftColor: theme.borderStrong,
          }]}>
            {node.children.map(renderNode)}
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      {/* Editorial Top Header */}
      <View style={styles.topBar}>
        <View>
          <Text style={[styles.brandWordmark, { color: theme.text }]}>Kardo</Text>
          <Text style={[styles.dateSub, { color: theme.textMuted }]}>
            {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={handleImport}
            style={[styles.iconPill, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <Download size={15} color={theme.text} />
            <Text style={[styles.iconPillText, { color: theme.text }]}>.apkg</Text>
          </Pressable>

          <Pressable
            onPress={handleSyncPress}
            disabled={isSyncing}
            style={[
              styles.syncPill,
              {
                backgroundColor: isSyncLoggedIn ? theme.accentSoft : theme.surface,
                borderColor: isSyncLoggedIn ? theme.accent : theme.border,
              },
            ]}
          >
            <RefreshCw size={14} color={isSyncLoggedIn ? theme.accent : theme.textSecondary} />
            <Text
              style={[
                styles.syncPillText,
                { color: isSyncLoggedIn ? theme.accent : theme.textSecondary },
              ]}
            >
              {isSyncing ? `${syncProgress?.percent ?? 10}%` : 'Sync'}
            </Text>
          </Pressable>
        </View>
      </View>

      {syncProgress && (
        <View style={[styles.syncBanner, { backgroundColor: theme.accentSoft, borderColor: theme.accent }]}>
          <Text style={[styles.syncBannerText, { color: theme.accent }]}>{syncProgress.message}</Text>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={theme.accent} />}
      >
        {/* Today's Study Brief Strip */}
        <View style={[styles.briefCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.briefRow}>
            <View style={styles.briefLeft}>
              <Text style={[styles.briefEyebrow, { color: theme.textMuted }]}>TODAY&apos;S QUEUE</Text>
              <View style={styles.briefNumbers}>
                <Text style={[styles.briefHeroNum, { color: theme.text }]}>{totalDueSummary.total}</Text>
                <Text style={[styles.briefHeroUnit, { color: theme.textMuted }]}>{totalDueSummary.total === 1 ? 'card ready' : 'cards ready'}</Text>
              </View>
              <View style={styles.briefPillRow}>
                <View style={[styles.miniBadge, { backgroundColor: theme.newBlueSoft }]}>
                  <Text style={[styles.miniBadgeText, { color: theme.newBlue }]}>
                    {totalDueSummary.newCount} new
                  </Text>
                </View>
                <View style={[styles.miniBadge, { backgroundColor: theme.learnAmberSoft }]}>
                  <Text style={[styles.miniBadgeText, { color: theme.learnAmber }]}>
                    {totalDueSummary.learnCount} learn
                  </Text>
                </View>
                <View style={[styles.miniBadge, { backgroundColor: theme.reviewGreenSoft }]}>
                  <Text style={[styles.miniBadgeText, { color: theme.reviewGreen }]}>
                    {totalDueSummary.reviewCount} due
                  </Text>
                </View>
              </View>
            </View>

            <View style={[styles.streakBox, { backgroundColor: theme.learnAmberSoft }]}>
              <Flame size={18} color={theme.learnAmber} />
              <Text style={[styles.streakVal, { color: theme.text }]}>{stats?.currentStreakDays ?? 0}</Text>
              <Text style={[styles.streakSub, { color: theme.textMuted }]}>
                day streak
              </Text>
            </View>
          </View>
          <View style={styles.progressRow}>
            <View style={[styles.track, { backgroundColor: theme.surfaceMuted }]}>
              <View style={{ width: `${queueProgress * 100}%`, height: '100%', backgroundColor: theme.reviewGreen }} />
            </View>
            <Text style={[styles.progressText, { color: theme.textSecondary }]}>{reviewed} done</Text>
          </View>
        </View>

        {/* Deck List Header */}
        <View style={styles.listHeader}>
          <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>DECKS</Text>
          <View style={styles.listHeaderRight}>
            <Text style={[styles.colLegend, { color: theme.newBlue }]}>NEW</Text>
            <Text style={[styles.colLegend, { color: theme.learnAmber }]}>LRN</Text>
            <Text style={[styles.colLegend, { color: theme.reviewGreen }]}>DUE</Text>
            <Pressable
              accessibilityLabel="Create deck"
              hitSlop={7}
              onPress={() => setNewDeckModal(true)}
              style={[styles.newDeckBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <FolderPlus size={14} color={theme.text} />
            </Pressable>
          </View>
        </View>

        {/* Hierarchical Deck Tree */}
        <View style={styles.deckList}>{deckTree.map((root) => renderNode(root))}</View>


      </ScrollView>

      {/* Floating Add Note FAB */}
      <Pressable
        onPress={() => {
          hapticTap();
          router.push('/editor');
        }}
        style={({ pressed }) => [
          styles.fab,
          {
            backgroundColor: theme.accent,
            transform: [{ scale: pressed ? 0.95 : 1 }],
          },
        ]}
      >
        <Plus size={22} color={theme.accentText} strokeWidth={2.5} />
        <Text style={[styles.fabLabel, { color: theme.accentText }]}>Add Card</Text>
      </Pressable>

      {/* Create Deck Modal */}
      <Modal visible={newDeckModal} transparent animationType="fade" onRequestClose={() => setNewDeckModal(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setNewDeckModal(false)}>
          <Pressable
            style={[styles.dialog, { backgroundColor: theme.surfaceElevated, borderColor: theme.borderStrong }]}
            onPress={() => {}}
          >
            <Text style={[styles.dialogTitle, { color: theme.text }]}>Create Deck</Text>
            <Text style={[styles.dialogHint, { color: theme.textMuted }]}>
              Use :: for nested subdecks (e.g. Medicine::Cardiology)
            </Text>
            <TextInput
              autoFocus
              value={newDeckName}
              onChangeText={setNewDeckName}
              placeholder="Deck name..."
              placeholderTextColor={theme.textMuted}
              onSubmitEditing={handleCreateDeck}
              style={[styles.dialogInput, { color: theme.text, backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
            />
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setNewDeckModal(false)} style={styles.dialogCancel}>
                <Text style={[styles.dialogCancelText, { color: theme.textMuted }]}>Cancel</Text>
              </Pressable>
              <Pressable onPress={handleCreateDeck} style={[styles.dialogConfirm, { backgroundColor: theme.accent }]}>
                <Text style={[styles.dialogConfirmText, { color: theme.accentText }]}>Create</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Rename Deck Modal */}
      <Modal
        visible={Boolean(renameDeckTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameDeckTarget(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setRenameDeckTarget(null)}>
          <Pressable
            style={[styles.dialog, { backgroundColor: theme.surfaceElevated, borderColor: theme.borderStrong }]}
            onPress={() => {}}
          >
            <Text style={[styles.dialogTitle, { color: theme.text }]}>Rename Deck</Text>
            <TextInput
              autoFocus
              value={renameText}
              onChangeText={setRenameText}
              onSubmitEditing={handleRenameSubmit}
              style={[styles.dialogInput, { color: theme.text, backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
            />
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setRenameDeckTarget(null)} style={styles.dialogCancel}>
                <Text style={[styles.dialogCancelText, { color: theme.textMuted }]}>Cancel</Text>
              </Pressable>
              <Pressable onPress={handleRenameSubmit} style={[styles.dialogConfirm, { backgroundColor: theme.accent }]}>
                <Text style={[styles.dialogConfirmText, { color: theme.accentText }]}>Save</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Deck Actions Bottom Sheet */}
      <Modal visible={Boolean(actionDeck)} transparent animationType="slide" onRequestClose={() => setActionDeck(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setActionDeck(null)}>
          {actionDeck && (
            <Pressable
              style={[styles.sheet, { backgroundColor: theme.surfaceElevated, borderColor: theme.borderStrong }]}
              onPress={() => {}}
            >
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.borderStrong }]} />
                <Text style={[styles.sheetTitle, { color: theme.text }]} numberOfLines={1}>
                  {actionDeck.name}
                </Text>

                <Pressable
                  onPress={() => {
                    const target = actionDeck;
                    setActionDeck(null);
                    setOptionsDeck(target);
                  }}
                  style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                >
                  <Sliders size={18} color={theme.accent} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Deck Options (FSRS-6 / SM-2)</Text>
                </Pressable>

                <Pressable
                  onPress={() => handleCramDeck(actionDeck)}
                  style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                >
                  <Sparkles size={18} color={theme.easyViolet} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Custom Study / Cram Ahead</Text>
                </Pressable>

                <Pressable
                  onPress={async () => {
                    const target = actionDeck;
                    setActionDeck(null);
                    await exportDeckApkg(target.id, target.name, true);
                  }}
                  style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                >
                  <Share2 size={18} color={theme.reviewGreen} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Export & Share .apkg (AirDrop)</Text>
                </Pressable>

                <Pressable
                  onPress={async () => {
                    if (!repo) return;
                    const target = actionDeck;
                    setActionDeck(null);
                    await repo.unburyDeck(target.id);
                    await refresh();
                  }}
                  style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                >
                  <RefreshCw size={18} color={theme.learnAmber} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Unbury Buried Cards</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const target = actionDeck;
                    setActionDeck(null);
                    setRenameText(target.name);
                    setRenameDeckTarget(target);
                  }}
                  style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                >
                  <FolderPlus size={18} color={theme.textSecondary} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Rename Deck</Text>
                </Pressable>

                {actionDeck.dyn === 1 && (
                  <Pressable
                    onPress={async () => {
                      if (!repo) return;
                      const target = actionDeck;
                      setActionDeck(null);
                      await repo.emptyFilteredDeck(target.id);
                      await refresh();
                    }}
                    style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                  >
                    <RefreshCw size={18} color={theme.textSecondary} />
                    <Text style={[styles.sheetItemText, { color: theme.text }]}>Empty Filtered Deck</Text>
                  </Pressable>
                )}

                {actionDeck.id !== 1 && (
                  <Pressable onPress={() => handleDeleteDeck(actionDeck)} style={[styles.sheetItem, { borderBottomWidth: 0 }]}>
                    <Trash2 size={18} color={theme.againRed} />
                    <Text style={[styles.sheetItemText, { color: theme.againRed }]}>Delete Deck</Text>
                  </Pressable>
                )}
              </ScrollView>
            </Pressable>
          )}
        </Pressable>
      </Modal>

      <DeckOptionsModal
        visible={Boolean(optionsDeck)}
        deck={optionsDeck}
        onClose={() => setOptionsDeck(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 12,
  },
  brandWordmark: {
    fontFamily: FONTS.serif,
    fontSize: 34,
    lineHeight: 38,
    letterSpacing: -0.4,
  },
  dateSub: {
    fontFamily: FONTS.sansMedium,
    fontSize: 12,
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  iconPillText: {
    fontFamily: FONTS.monoSemi,
    fontSize: 12,
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  syncPillText: {
    fontFamily: FONTS.sansSemi,
    fontSize: 13,
  },
  syncBanner: {
    marginHorizontal: 20,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  syncBannerText: { fontFamily: FONTS.sansMedium, fontSize: 12 },
  scrollContent: { paddingHorizontal: 18, paddingTop: 4, paddingBottom: 6 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 },
  progressText: { fontFamily: FONTS.mono, fontSize: 11 },
  track: { flex: 1, height: 5, borderRadius: 3, overflow: 'hidden' },
  briefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  briefCard: {
    padding: 17,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 16,
  },
  briefLeft: { flex: 1 },
  briefEyebrow: {
    fontFamily: FONTS.sansBold,
    fontSize: 10,
    letterSpacing: 1.1,
  },
  briefNumbers: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 4,
  },
  briefHeroNum: {
    fontFamily: FONTS.monoSemi,
    fontSize: 40,
    letterSpacing: -1.6,
  },
  briefHeroUnit: {
    flexShrink: 1,
    fontFamily: FONTS.sansMedium,
    fontSize: 14,
  },
  briefPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  miniBadge: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 99,
  },
  miniBadgeText: {
    fontFamily: FONTS.mono,
    fontSize: 11,
  },
  streakBox: {
    width: 74,
    paddingVertical: 12,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  streakVal: { fontFamily: FONTS.monoSemi, fontSize: 22, marginTop: 2 },
  streakSub: { fontFamily: FONTS.sans, fontSize: 11 },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingLeft: 4,
    paddingRight: 7,
  },
  sectionTitle: {
    fontFamily: FONTS.sansBold,
    fontSize: 11,
    letterSpacing: 1,
  },
  listHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  colLegend: {
    fontFamily: FONTS.monoSemi,
    fontSize: 10,
    width: 25,
    textAlign: 'center',
  },
  newDeckBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 0,
  },
  deckList: { gap: 8 },
  childrenWrap: { gap: 6, marginTop: 6 },
  deckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  deckLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    paddingRight: 3,
  },
  chevronBtn: {
    width: 24,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotIndicator: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    marginHorizontal: 5,
  },
  deckTitleWrap: { flex: 1, minWidth: 0 },
  deckName: {
    fontFamily: FONTS.sansSemi,
    fontSize: 15,
  },
  deckMeta: {
    fontFamily: FONTS.sans,
    fontSize: 12,
    marginTop: 2,
  },
  deckRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  countsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  countNum: {
    fontFamily: FONTS.monoSemi,
    fontSize: 13,
    width: 25,
    textAlign: 'center',
  },
  moreBtn: {
    width: 28, height: 32, alignItems: 'center', justifyContent: 'center',
  },
  fab: {
    alignSelf: 'flex-end',
    marginRight: 18,
    marginVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 6,
  },
  fabLabel: {
    fontFamily: FONTS.sansBold,
    fontSize: 14,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  dialog: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
  },
  dialogTitle: { fontFamily: FONTS.sansBold, fontSize: 18 },
  dialogHint: { fontFamily: FONTS.sans, fontSize: 13, marginTop: 4, marginBottom: 14 },
  dialogInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: FONTS.sans,
    fontSize: 15,
    marginTop: 8,
  },
  dialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  dialogCancel: { paddingHorizontal: 14, paddingVertical: 10 },
  dialogCancelText: { fontFamily: FONTS.sansSemi, fontSize: 14 },
  dialogConfirm: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 11 },
  dialogConfirmText: { fontFamily: FONTS.sansBold, fontSize: 14 },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '95%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 34,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetTitle: {
    fontFamily: FONTS.sansBold,
    fontSize: 17,
    marginBottom: 12,
  },
  sheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetItemText: {
    flexShrink: 1,
    fontFamily: FONTS.sansSemi,
    fontSize: 15,
  },
});
