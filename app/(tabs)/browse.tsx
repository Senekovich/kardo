import { useRouter } from 'expo-router';
import {
  CheckSquare,
  Flag,
  PauseCircle,
  PlayCircle,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { stripHtml } from '@/core/database/repository';
import { formatInterval } from '@/core/scheduler/scheduler';
import { filterCardsByAnkiQuery } from '@/core/search/queryParser';
import type { CardFlag, CardWithNote } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FLAG_COLORS, FONTS } from '@/theme/tokens';

const QUICK_FILTERS = [
  { label: 'Due', token: 'is:due' },
  { label: 'New', token: 'is:new' },
  { label: 'Mature', token: 'is:mature' },
  { label: 'Suspended', token: 'is:suspended' },
  { label: 'Leech', token: 'is:leech' },
  { label: 'Marked', token: 'is:marked' },
  { label: 'Flagged', token: 'flag:1' },
];

export default function BrowseScreen() {
  const router = useRouter();
  const { repo, theme, revision, refresh } = useCollection();
  const [searchFocused, setSearchFocused] = useState(false);
  const [query, setQuery] = useState('');
  const [allItems, setAllItems] = useState<CardWithNote[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!repo) return;
    repo.getAllCardsWithNotes().then(setAllItems).catch(() => {});
  }, [repo, revision]);

  const filtered = useMemo(() => {
    if (!repo) return allItems;
    return filterCardsByAnkiQuery(allItems, query, {
      todayDayIndex: repo.getTodayDayIndex(),
      nowSec: Math.floor(Date.now() / 1000),
    });
  }, [allItems, query, repo]);

  const [startingSelection, setStartingSelection] = useState(false);
  const selectMode = startingSelection || selectedIds.size > 0;

  const toggleSelect = (cid: number) => {
    setStartingSelection(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(cid)) next.delete(cid);
      else next.add(cid);
      return next;
    });
  };

  const toggleFilterChip = (token: string) => {
    setQuery((prev) => {
      if (prev.includes(token)) {
        return prev.replace(token, '').replace(/\s+/g, ' ').trim();
      }
      return `${prev} ${token}`.trim();
    });
  };

  const bulkSuspend = async (suspend: boolean) => {
    if (!repo || selectedIds.size === 0) return;
    await repo.suspendCards(Array.from(selectedIds), suspend);
    setSelectedIds(new Set());
    await refresh();
  };

  const bulkFlag = async (flag: CardFlag) => {
    if (!repo || selectedIds.size === 0) return;
    for (const cid of selectedIds) {
      await repo.setCardFlag(cid, flag);
    }
    setSelectedIds(new Set());
    await refresh();
  };

  const bulkDelete = () => {
    if (!repo || selectedIds.size === 0) return;
    const selectedNotes = Array.from(
      new Set(allItems.filter((i) => selectedIds.has(i.card.id)).map((i) => i.note.id))
    );
    Alert.alert(
      'Delete Notes?',
      `Delete ${selectedNotes.length} note(s) and all associated cards?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await repo.deleteNotes(selectedNotes);
            setSelectedIds(new Set());
            await refresh();
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Browse</Text>
        <View style={styles.headerActions}>
          <Text style={[styles.countBadge, { color: theme.textMuted }]} numberOfLines={1}>
            {filtered.length} / {allItems.length}
          </Text>
          <Pressable
            hitSlop={5}
            onPress={() => {
              setStartingSelection(!selectMode);
              setSelectedIds(new Set());
            }}
            style={({ pressed }) => [styles.selectButton, { backgroundColor: pressed ? theme.surfaceMuted : theme.accentSoft }]}
          >
            <Text style={[styles.chipText, { color: theme.accent }]}>{selectMode ? 'Cancel' : 'Select'}</Text>
          </Pressable>
        </View>
      </View>

      {/* Search Bar */}
      <View style={[styles.searchBox, { backgroundColor: theme.surface, borderColor: searchFocused ? theme.accent : theme.borderStrong }]}>
        <Search size={18} color={searchFocused ? theme.accent : theme.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          accessibilityLabel="Search cards"
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder="Search cards, deck: or tag:"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.searchInput, { color: theme.text }]}
        />
        {query.length > 0 && (
          <Pressable onPress={() => setQuery('')} hitSlop={8}>
            <X size={16} color={theme.textMuted} />
          </Pressable>
        )}
      </View>

      {/* Quick Filter Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}
        style={styles.chipsScroll}
      >
        {QUICK_FILTERS.map((f) => {
          const active = query.includes(f.token);
          return (
            <Pressable
              key={f.token}
              accessibilityState={{ selected: active }}
              onPress={() => toggleFilterChip(f.token)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? theme.accent : theme.surface,
                  borderColor: active ? theme.accent : theme.border,
                },
              ]}
            >
              <Text style={[styles.chipText, { color: active ? theme.accentText : theme.textSecondary }]}>
                {f.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <View style={[styles.bulkBar, { backgroundColor: theme.surfaceElevated, borderColor: theme.borderStrong }]}>
          <Text style={[styles.bulkCount, { color: theme.text }]}>{selectedIds.size} selected</Text>
          <View style={styles.bulkActions}>
            <Pressable accessibilityLabel="Suspend cards" hitSlop={2} onPress={() => bulkSuspend(true)} style={[styles.bulkBtn, { backgroundColor: theme.surfaceMuted }]}>
              <PauseCircle size={16} color={theme.learnAmber} />
            </Pressable>
            <Pressable accessibilityLabel="Unsuspend cards" hitSlop={2} onPress={() => bulkSuspend(false)} style={[styles.bulkBtn, { backgroundColor: theme.surfaceMuted }]}>
              <PlayCircle size={16} color={theme.reviewGreen} />
            </Pressable>
            <Pressable accessibilityLabel="Flag red" hitSlop={2} onPress={() => bulkFlag(1)} style={[styles.bulkBtn, { backgroundColor: theme.surfaceMuted }]}>
              <Flag size={16} color={FLAG_COLORS[1].color} />
            </Pressable>
            <Pressable accessibilityLabel="Delete notes" hitSlop={2} onPress={bulkDelete} style={[styles.bulkBtn, { backgroundColor: theme.againRedSoft }]}>
              <Trash2 size={16} color={theme.againRed} />
            </Pressable>
          </View>
        </View>
      )}

      {/* Cards List */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.card.id)}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>No matching cards</Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Try clearing your search or using Anki filters like is:due or tag:cardiology
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isSelected = selectedIds.has(item.card.id);
          const isSuspended = item.card.queue === -1;
          const isBuried = item.card.queue === -2 || item.card.queue === -3;
          const statusColor = isSuspended ? theme.againRed : isBuried ? theme.textMuted
            : item.card.type === 0 ? theme.newBlue : item.card.type === 2 ? theme.reviewGreen : theme.learnAmber;
          const flagColor = FLAG_COLORS[item.card.flags]?.color;
          const preview = stripHtml(item.note.flds[0] ?? '') || '(Empty front)';
          const subPreview = stripHtml(item.note.flds[1] ?? '');

          return (
            <Pressable
              onPress={() => {
                if (selectMode) toggleSelect(item.card.id);
                else router.push(`/editor?noteId=${item.note.id}`);
              }}
              onLongPress={() => toggleSelect(item.card.id)}
              accessibilityState={{ selected: isSelected }}
              style={({ pressed }) => [
                styles.row,
                {
                  backgroundColor: pressed ? theme.surfaceMuted : isSelected ? theme.accentSoft : theme.surface,
                  borderColor: isSelected ? theme.accent : theme.border,
                  borderLeftColor: isSelected ? theme.accent : statusColor,
                },
              ]}
            >
              {selectMode && (
                <View style={styles.checkWrap}>
                  {isSelected ? (
                    <CheckSquare size={18} color={theme.accent} />
                  ) : (
                    <Square size={18} color={theme.textMuted} />
                  )}
                </View>
              )}

              <View style={styles.rowBody}>
                <View style={styles.rowTop}>
                  <Text style={[styles.rowFront, { color: theme.text }]} numberOfLines={2}>
                    {preview}
                  </Text>
                  {item.card.flags > 0 && (
                    <View style={[styles.flagDot, { backgroundColor: flagColor }]} />
                  )}
                </View>

                {subPreview.length > 0 && (
                  <Text style={[styles.rowBack, { color: theme.textMuted }]} numberOfLines={1}>
                    {subPreview}
                  </Text>
                )}

                <View style={styles.rowMeta}>
                  <Text style={[styles.metaDeck, { color: theme.textSecondary }]} numberOfLines={1}>
                    {item.deck.name}
                  </Text>
                  <Text style={[styles.metaDot, { color: theme.textMuted }]}>·</Text>
                  <Text style={[styles.metaIvl, { color: statusColor }]}>
                    {isSuspended
                      ? 'Suspended'
                      : isBuried
                        ? 'Buried'
                        : item.card.type === 0
                          ? 'New'
                          : formatInterval(item.card.ivl)}
                  </Text>
                  {item.note.tags.slice(0, 2).map((t) => (
                    <View key={t} style={[styles.tagPill, { backgroundColor: theme.surfaceMuted }]}>
                      <Text style={[styles.tagText, { color: theme.textMuted }]} numberOfLines={1}>#{t}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  title: { fontFamily: FONTS.serif, fontSize: 36 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 },
  selectButton: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20 },
  countBadge: { flexShrink: 1, fontFamily: FONTS.mono, fontSize: 12 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 20,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontFamily: FONTS.sans,
    fontSize: 14,
    padding: 0,
  },
  chipsScroll: { height: 44, flexGrow: 0, flexShrink: 0, marginTop: 6 },
  chipsRow: { paddingHorizontal: 20, gap: 8, alignItems: 'center' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: { fontFamily: FONTS.sansSemi, fontSize: 12 },
  bulkBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 20,
    marginTop: 6,
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
  },
  bulkCount: { fontFamily: FONTS.sansBold, fontSize: 13 },
  bulkActions: { flexDirection: 'row', gap: 7 },
  bulkBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: { padding: 20, paddingTop: 12, gap: 8, paddingBottom: 40 },
  row: {
    borderLeftWidth: 3,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
  },
  checkWrap: { marginRight: 2 },
  rowBody: { flex: 1 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowFront: { fontFamily: FONTS.sansSemi, fontSize: 15, lineHeight: 21, flex: 1 },
  flagDot: { width: 9, height: 9, borderRadius: 4.5 },
  rowBack: { fontFamily: FONTS.sans, fontSize: 13, marginTop: 3 },
  rowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 7,
  },
  metaDeck: { fontFamily: FONTS.sansMedium, fontSize: 11, maxWidth: 150 },
  metaDot: { fontSize: 11 },
  metaIvl: { fontFamily: FONTS.monoSemi, fontSize: 11 },
  tagPill: { maxWidth: '100%', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  tagText: { fontFamily: FONTS.mono, fontSize: 10 },
  emptyBox: { paddingVertical: 64, alignItems: 'center', paddingHorizontal: 32 },
  emptyTitle: { fontFamily: FONTS.sansBold, fontSize: 16 },
  emptySub: { fontFamily: FONTS.sans, fontSize: 13, textAlign: 'center', marginTop: 6 },
});
