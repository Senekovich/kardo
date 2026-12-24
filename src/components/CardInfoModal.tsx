import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Group, PageModal, Row, SectionTitle } from '@/components/ui';
import { computeRetrievability, formatInterval, parseFsrsData } from '@/core/scheduler/scheduler';
import type { CardWithNote, RevlogEntry } from '@/core/types';
import { displayName } from '@/core/displayName';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

interface CardInfoModalProps {
  visible: boolean;
  item: CardWithNote | null;
  onClose: () => void;
}

const RATING_NAMES: Record<number, string> = { 1: 'もう一度', 2: '難しい', 3: '正解', 4: '簡単' };
const QUEUE_NAMES: Record<number, string> = {
  [-3]: '明日まで延期',
  [-2]: '延期',
  [-1]: '保留',
  0: '新規',
  1: '習得中',
  2: '復習',
  3: '習得中',
  4: '自習',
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
    ['デッキ', displayName(deck.name)],
    ['ノートタイプ', displayName(noteType.name)],
    ['状態', QUEUE_NAMES[card.queue]],
    ['間隔', card.type === 0 ? 'まだなし' : formatInterval(card.ivl)],
    ['回答数', String(card.reps)],
    ['忘れた回数', String(card.lapses)],
  ];
  if (card.factor > 0) rows.push(['易しさ', `${Math.round(card.factor / 10)}%`]);
  if (stability !== undefined) rows.push(['記憶安定度', `${stability.toFixed(2)}日`]);
  if (difficulty !== undefined) rows.push(['難易度', `${difficulty.toFixed(2)} / 10`]);
  if (retrievability !== null) rows.push(['今思い出せる確率', `${Math.round(retrievability * 1000) / 10}%`]);
  if (note.tags.length > 0) rows.push(['タグ', note.tags.join('、')]);
  rows.push(['カードID', String(card.id)]);

  const ratingColors = [theme.textMuted, theme.againRed, theme.hardAmber, theme.goodGreen, theme.easyViolet];

  return (
    <PageModal visible={visible} title="カードの情報" subtitle={displayName(noteType.name)} onClose={onClose}>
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
          ? `回答の履歴（${revlogs.length}回のうち最新${HISTORY_LIMIT}回）`
          : '回答の履歴'}
      </SectionTitle>
      <Group>
        {revlogs.length === 0 && <Row first label="まだ回答がありません" />}
        {revlogs.slice(0, HISTORY_LIMIT).map((log, i) => (
          <Row
            key={log.id}
            first={i === 0}
            label={new Date(log.id).toLocaleString('ja', { dateStyle: 'medium', timeStyle: 'short' })}
            hint={`次は${formatInterval(log.ivl)}後、回答時間 ${(log.time / 1000).toFixed(1)}秒`}
          >
            <Text style={[styles.rating, { color: ratingColors[log.ease] }]}>
              {RATING_NAMES[log.ease] ?? '手動'}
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
