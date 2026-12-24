import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Group, PageModal, Row, SectionTitle } from '@/components/ui';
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
  [-3]: 'Buried until tomorrow',
  [-2]: 'Buried',
  [-1]: 'Suspended',
  0: 'New',
  1: 'Learning',
  2: 'Review',
  3: 'Learning',
  4: 'Preview',
};
const HISTORY_LIMIT = 40;

export function CardInfoModal({ visible, item, onClose }: CardInfoModalProps) {
  const { repo, theme } = useCollection();
  const [revlogs, setRevlogs] = useState<RevlogEntry[]>([]);
  const [retrievability, setRetrievability] = useState<number | null>(null);

  useEffect(() => {
    if (!visible || !item || !repo) return;
    const { card } = item;
    void repo.getCardRevlog(card.id).then((logs) => {
      setRevlogs(logs);
      setRetrievability(computeRetrievability(card, repo.getDeckConfigForDeck(card.odid || card.did), Date.now()));
    });
  }, [visible, item, repo]);

  if (!item || !repo) return null;

  const { card, note, noteType, deck } = item;
  const { s: stability, d: difficulty } = parseFsrsData(card.data);

  const rows: [string, string][] = [
    ['Deck', deck.name],
    ['Note type', noteType.name],
    ['State', QUEUE_NAMES[card.queue]],
    ['Interval', card.type === 0 ? 'None yet' : formatInterval(card.ivl)],
    ['Reviews', String(card.reps)],
    ['Lapses', String(card.lapses)],
  ];
  if (card.factor > 0) rows.push(['Ease', `${Math.round(card.factor / 10)}%`]);
  if (stability !== undefined) rows.push(['Stability', `${stability.toFixed(2)} days`]);
  if (difficulty !== undefined) rows.push(['Difficulty', `${difficulty.toFixed(2)} of 10`]);
  if (retrievability !== null) rows.push(['Chance of recall now', `${Math.round(retrievability * 1000) / 10}%`]);
  if (note.tags.length > 0) rows.push(['Tags', note.tags.join(', ')]);
  rows.push(['Card ID', String(card.id)]);

  const ratingColors = [theme.textMuted, theme.againRed, theme.hardAmber, theme.goodGreen, theme.easyViolet];

  return (
    <PageModal visible={visible} title="Card info" subtitle={noteType.name} onClose={onClose}>
      <View style={styles.first}>
        <Group>
          {rows.map(([label, value], i) => (
            <Row key={label} first={i === 0} label={label}>
              <Text selectable style={[styles.value, { color: theme.textSecondary }]}>
                {value}
              </Text>
            </Row>
          ))}
        </Group>
      </View>

      <SectionTitle>
        {revlogs.length > HISTORY_LIMIT
          ? `Last ${HISTORY_LIMIT} of ${revlogs.length} reviews`
          : 'Review history'}
      </SectionTitle>
      <Group>
        {revlogs.length === 0 && <Row first label="No reviews yet" />}
        {revlogs.slice(0, HISTORY_LIMIT).map((log, i) => (
          <Row
            key={log.id}
            first={i === 0}
            label={new Date(log.id).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            hint={`Next in ${formatInterval(log.ivl)}, answered in ${(log.time / 1000).toFixed(1)}s`}
          >
            <Text style={[styles.rating, { color: ratingColors[log.ease] }]}>
              {RATING_NAMES[log.ease] ?? 'Manual'}
            </Text>
          </Row>
        ))}
      </Group>
    </PageModal>
  );
}

const styles = StyleSheet.create({
  first: { marginTop: 14 },
  value: {
    flexShrink: 1,
    maxWidth: '62%',
    textAlign: 'right',
    fontFamily: FONTS.sansMedium,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  rating: { fontFamily: FONTS.sansSemi, fontSize: 15 },
});
