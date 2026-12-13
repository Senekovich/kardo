import { X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { computeRetrievability, formatInterval, parseFsrsData } from '@/core/scheduler/scheduler';
import type { CardWithNote, RevlogEntry } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

interface CardInfoModalProps {
  visible: boolean;
  item: CardWithNote | null;
  onClose: () => void;
}

const RATING_NAMES: Record<number, string> = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };
const QUEUE_NAMES: Record<number, string> = {
  [-3]: 'Sched Buried',
  [-2]: 'User Buried',
  [-1]: 'Suspended',
  0: 'New',
  1: 'Learning',
  2: 'Review',
  3: 'Day Learning',
  4: 'Preview',
};

export function CardInfoModal({ visible, item, onClose }: CardInfoModalProps) {
  const { repo, theme } = useCollection();
  const [revlogs, setRevlogs] = useState<RevlogEntry[]>([]);

  useEffect(() => {
    if (!visible || !item || !repo) return;
    repo.getCardRevlog(item.card.id).then(setRevlogs).catch(() => {});
  }, [visible, item, repo]);

  if (!visible || !item || !repo) return null;

  const { card, note, noteType, deck } = item;
  const config = repo.getDeckConfigForDeck(deck.id);
  const fsrsData = parseFsrsData(card.data);
  const retrievability = computeRetrievability(card, config, Date.now());

  const rows: [string, string][] = [
    ['Deck', deck.name],
    ['Note Type', noteType.name],
    ['Card State', QUEUE_NAMES[card.queue] ?? String(card.queue)],
    ['Current Interval', card.type === 0 ? 'New' : formatInterval(card.ivl)],
    ['Reviews / Lapses', `${card.reps} reps · ${card.lapses} lapses`],
    ['SM-2 Ease Factor', card.factor > 0 ? `${Math.round(card.factor / 10)}%` : '250%'],
    ['FSRS Stability (S)', typeof fsrsData.s === 'number' ? `${fsrsData.s.toFixed(2)} days` : '—'],
    ['FSRS Difficulty (D)', typeof fsrsData.d === 'number' ? `${fsrsData.d.toFixed(2)} / 10` : '—'],
    ['Retrievability (R)', retrievability !== null ? `${Math.round(retrievability * 1000) / 10}%` : '—'],
    ['Tags', note.tags.length > 0 ? note.tags.join(', ') : 'None'],
    ['Card ID', String(card.id)],
  ];

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.container, { backgroundColor: theme.bg }]}>
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>Card Info & Telemetry</Text>
          <Pressable accessibilityLabel="Close card info" hitSlop={5} onPress={onClose} style={[styles.closeBtn, { backgroundColor: theme.surfaceMuted }]}>
            <X size={18} color={theme.text} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            {rows.map(([label, value], i) => (
              <View
                key={label}
                style={[
                  styles.infoRow,
                  i < rows.length - 1 && { borderBottomWidth: 1, borderBottomColor: theme.border },
                ]}
              >
                <Text style={[styles.infoLabel, { color: theme.textMuted }]}>{label}</Text>
                <Text style={[styles.infoValue, { color: label === 'Retrievability (R)' ? theme.accent : theme.text }]} selectable>
                  {value}
                </Text>
              </View>
            ))}
          </View>

          <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>
            REVIEW HISTORY ({revlogs.length > 40 ? '40 of ' : ''}{revlogs.length})
          </Text>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            {revlogs.length === 0 ? (
              <Text style={[styles.empty, { color: theme.textMuted }]}>No reviews recorded yet.</Text>
            ) : (
              revlogs.slice(0, 40).map((log, i) => {
                const dateStr = new Date(log.id).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
                const ratingColor =
                  log.ease === 1
                    ? theme.againRed
                    : log.ease === 2
                      ? theme.hardAmber
                      : log.ease === 3
                        ? theme.goodGreen
                        : theme.easyViolet;
                return (
                  <View
                    key={log.id}
                    style={[
                      styles.logRow,
                      i < Math.min(40, revlogs.length) - 1 && { borderBottomWidth: 1, borderBottomColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.logDate, { color: theme.textSecondary }]}>{dateStr}</Text>
                    <Text style={[styles.logRating, { color: ratingColor, backgroundColor: `${ratingColor}18` }]}>
                      {RATING_NAMES[log.ease] ?? log.ease}
                    </Text>
                    <Text style={[styles.logMono, { color: theme.text }]}>{formatInterval(log.ivl)}</Text>
                    <Text style={[styles.logMono, { color: theme.textMuted }]}>
                      {(log.time / 1000).toFixed(1)}s
                    </Text>
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  title: { fontFamily: FONTS.serif, fontSize: 28 },
  closeBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  body: { padding: 20, paddingBottom: 40 },
  card: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  infoLabel: { fontFamily: FONTS.sansMedium, fontSize: 13 },
  infoValue: { fontFamily: FONTS.mono, fontSize: 13, textAlign: 'right', flexShrink: 1 },
  sectionTitle: {
    fontFamily: FONTS.sansBold,
    fontSize: 11,
    letterSpacing: 0.9,
    marginTop: 22,
    marginBottom: 8,
  },
  empty: { padding: 20, textAlign: 'center', fontFamily: FONTS.sans, fontSize: 14 },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  logDate: { fontFamily: FONTS.sans, fontSize: 12, flex: 1, marginRight: 8 },
  logRating: { fontFamily: FONTS.sansBold, fontSize: 12, width: 54, textAlign: 'center', paddingVertical: 4, borderRadius: 7, overflow: 'hidden' },
  logMono: { fontFamily: FONTS.mono, fontSize: 12, width: 54, textAlign: 'right' },
});
