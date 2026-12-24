import { useRouter } from 'expo-router';
import Check from 'lucide-react-native/icons/check';
import Flag from 'lucide-react-native/icons/flag';
import PauseCircle from 'lucide-react-native/icons/circle-pause';
import PlayCircle from 'lucide-react-native/icons/circle-play';
import Search from 'lucide-react-native/icons/search';
import Trash2 from 'lucide-react-native/icons/trash-2';
import X from 'lucide-react-native/icons/x';
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { Chip, IconButton, ScreenHeader, TextField } from '@/components/ui';
import { stripHtml } from '@/core/database/repository';
import { formatInterval } from '@/core/scheduler/scheduler';
import { filterCardsByAnkiQuery } from '@/core/search/queryParser';
import type { AnkiCard, CardFlag, CardWithNote } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FLAG_COLORS, FONTS, type ThemePalette } from '@/theme/tokens';

const QUICK_FILTERS = [
  { label: 'Due', token: 'is:due' },
  { label: 'New', token: 'is:new' },
  { label: 'Mature', token: 'is:mature' },
  { label: 'Suspended', token: 'is:suspended' },
  { label: 'Leech', token: 'is:leech' },
  { label: 'Marked', token: 'is:marked' },
  { label: 'Flagged', token: 'flag:any' },
];

function previewText(field = ''): string {
  return stripHtml(
    field
      .replace(/\{\{c\d+::([\s\S]*?)(?:::[^{}]*?)?\}\}/gi, '$1')
      .replace(/\[sound:[^\]]*\]/gi, ' ')
      .replace(/<img[^>]*>/gi, ' (image) ')
      .replace(/\\[()[\]]|\[\/?(?:latex|\$\$?)\]/g, ' ')
  );
}

function cardState(card: AnkiCard, theme: ThemePalette): { label: string; color: string } {
  if (card.queue === -1) return { label: 'Suspended', color: theme.againRed };
  if (card.queue < -1) return { label: 'Buried', color: theme.textMuted };
  if (card.type === 0) return { label: 'New', color: theme.newBlue };
  if (card.type === 2) return { label: formatInterval(card.ivl), color: theme.reviewGreen };
  return { label: 'Learning', color: theme.learnAmber };
}

export default function BrowseScreen() {
  const router = useRouter();
  const { repo, theme, revision, refresh } = useCollection();
  const [query, setQuery] = useState('');
  const [allItems, setAllItems] = useState<CardWithNote[] | null>(null);
  const [loadedAtSec, setLoadedAtSec] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    void repo?.getAllCardsWithNotes().then((items) => {
      setAllItems(items);
      setLoadedAtSec(Math.floor(Date.now() / 1000));
    });
  }, [repo, revision]);

  const filtered = useMemo(() => {
    if (!repo || !allItems) return [];
    return filterCardsByAnkiQuery(allItems, query, {
      todayDayIndex: repo.getTodayDayIndex(),
      nowSec: loadedAtSec,
    });
  }, [allItems, loadedAtSec, query, repo]);

  const queryTokens = query.split(/\s+/).filter(Boolean);

  const toggleFilter = (token: string) => {
    const next = queryTokens.includes(token) ? queryTokens.filter((t) => t !== token) : [...queryTokens, token];
    setQuery(next.join(' '));
  };

  const toggleSelect = (cid: number) => {
    setSelecting(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(cid)) next.add(cid);
      return next;
    });
  };

  const endSelection = () => {
    setSelecting(false);
    setSelectedIds(new Set());
  };

  const bulkSuspend = async (suspend: boolean) => {
    await repo?.suspendCards([...selectedIds], suspend);
    endSelection();
    await refresh();
  };

  const bulkFlag = async (flag: CardFlag) => {
    for (const cid of selectedIds) await repo?.setCardFlag(cid, flag);
    endSelection();
    await refresh();
  };

  const bulkDelete = () => {
    const items = allItems?.filter((i) => selectedIds.has(i.card.id)) ?? [];
    const noteIds = [...new Set(items.map((i) => i.note.id))];
    const notes = noteIds.length === 1 ? 'this note' : `${noteIds.length} notes`;
    showAlert(`Delete ${notes}?`, 'Every card made from the selected notes is deleted too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await repo?.deleteNotes(noteIds);
          endSelection();
          await refresh();
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <ScreenHeader title="Browse">
        <Pressable
          accessibilityRole="button"
          onPress={() => (selecting ? endSelection() : setSelecting(true))}
          style={({ pressed }) => [styles.selectButton, pressed && { opacity: 0.6 }]}
        >
          <Text style={[styles.selectText, { color: theme.accent }]}>{selecting ? 'Cancel' : 'Select'}</Text>
        </Pressable>
      </ScreenHeader>

      <View style={styles.search}>
        <TextField
          accessibilityLabel="Search cards"
          value={query}
          onChangeText={setQuery}
          placeholder="Search, or try deck: and tag:"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.searchInput}
        />
        <View pointerEvents="none" style={styles.searchIcon}>
          <Search size={18} color={theme.textMuted} />
        </View>
        {query.length > 0 && (
          <View style={styles.searchClear}>
            <IconButton icon={X} label="Clear search" color={theme.textMuted} onPress={() => setQuery('')} />
          </View>
        )}
      </View>

      {selectedIds.size > 0 ? (
        <View style={styles.bulkBar}>
          <Text style={[styles.bulkCount, { color: theme.text }]}>{selectedIds.size} selected</Text>
          <IconButton icon={PauseCircle} label="Suspend" onPress={() => void bulkSuspend(true)} />
          <IconButton icon={PlayCircle} label="Unsuspend" onPress={() => void bulkSuspend(false)} />
          <IconButton icon={Flag} label="Flag red" color={FLAG_COLORS[1].color} onPress={() => void bulkFlag(1)} />
          <IconButton icon={Trash2} label="Delete notes" color={theme.againRed} onPress={bulkDelete} />
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          style={styles.chipsScroll}
        >
          {QUICK_FILTERS.map((f) => (
            <Chip
              key={f.token}
              label={f.label}
              selected={queryTokens.includes(f.token)}
              onPress={() => toggleFilter(f.token)}
            />
          ))}
        </ScrollView>
      )}

      <FlatList
        data={filtered}
        extraData={selectedIds}
        keyExtractor={(item) => String(item.card.id)}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          filtered.length > 0 ? (
            <Text style={[styles.resultCount, { color: theme.textMuted }]}>
              {filtered.length} {filtered.length === 1 ? 'card' : 'cards'}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          allItems ? (
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                {allItems.length === 0 ? 'No cards yet' : 'No matching cards'}
              </Text>
              <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                {allItems.length === 0
                  ? 'Add a card or import a deck from the Decks tab.'
                  : 'Clear the search, or use a filter such as is:due or tag:cardiology.'}
              </Text>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => {
          const selected = selectedIds.has(item.card.id);
          const state = cardState(item.card, theme);
          const back = previewText(item.note.flds[1]);
          const details = [item.deck.name.split('::').pop(), ...item.note.tags.slice(0, 2).map((t) => `#${t}`)];
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => {
                if (selecting) toggleSelect(item.card.id);
                else router.push(`/editor?noteId=${item.note.id}`);
              }}
              onLongPress={() => toggleSelect(item.card.id)}
              style={({ pressed }) => [
                styles.row,
                { borderTopColor: theme.borderStrong },
                selected && { backgroundColor: theme.accentSoft },
                pressed && { backgroundColor: theme.surfaceMuted },
              ]}
            >
              {selecting && (
                <View
                  style={[
                    styles.check,
                    { borderColor: selected ? theme.accent : theme.textMuted },
                    selected && { backgroundColor: theme.accent },
                  ]}
                >
                  {selected && <Check size={14} color={theme.accentText} strokeWidth={3} />}
                </View>
              )}
              <View style={styles.rowBody}>
                <Text style={[styles.front, { color: theme.text }]} numberOfLines={2}>
                  {previewText(item.note.flds[0]) || 'Empty front'}
                </Text>
                {back.length > 0 && (
                  <Text style={[styles.back, { color: theme.textSecondary }]} numberOfLines={1}>
                    {back}
                  </Text>
                )}
                <Text style={[styles.details, { color: theme.textMuted }]} numberOfLines={1}>
                  {details.join('  ')}
                </Text>
              </View>
              <View style={styles.rowState}>
                <Text style={[styles.state, { color: state.color }]}>{state.label}</Text>
                {item.card.flags > 0 && (
                  <Flag
                    accessibilityLabel={`${FLAG_COLORS[item.card.flags].name} flag`}
                    size={14}
                    color={FLAG_COLORS[item.card.flags].color}
                    fill={FLAG_COLORS[item.card.flags].color}
                  />
                )}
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
  selectButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  selectText: { fontFamily: FONTS.sansSemi, fontSize: 15 },
  search: { marginHorizontal: 16, marginTop: 6 },
  searchInput: { paddingLeft: 42, paddingRight: 44 },
  searchIcon: { position: 'absolute', left: 14, top: 14 },
  searchClear: { position: 'absolute', right: 1, top: 1 },
  chipsScroll: { height: 56, flexGrow: 0, flexShrink: 0 },
  chips: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  bulkBar: { height: 56, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 12 },
  bulkCount: { flex: 1, fontFamily: FONTS.sansSemi, fontSize: 15, fontVariant: ['tabular-nums'] },
  list: { paddingBottom: 32 },
  resultCount: { fontFamily: FONTS.sansMedium, fontSize: 13, paddingHorizontal: 20, paddingBottom: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  check: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
  front: { fontFamily: FONTS.sansSemi, fontSize: 16, lineHeight: 22 },
  back: { fontFamily: FONTS.sans, fontSize: 14, lineHeight: 20 },
  details: { fontFamily: FONTS.sans, fontSize: 13, lineHeight: 18 },
  rowState: { alignItems: 'flex-end', gap: 6, paddingTop: 2 },
  state: { fontFamily: FONTS.sansSemi, fontSize: 13, fontVariant: ['tabular-nums'] },
  empty: { paddingVertical: 72, paddingHorizontal: 40, alignItems: 'center', gap: 6 },
  emptyTitle: { fontFamily: FONTS.sansBold, fontSize: 18 },
  emptyText: { fontFamily: FONTS.sans, fontSize: 15, lineHeight: 22, textAlign: 'center' },
});
