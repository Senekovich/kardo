import React, { useState } from 'react';
import { StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6';
import { showAlert } from '@/components/AppAlert';
import { Button, Group, PageModal, Row, SectionTitle, Stepper, TextField, Toggle } from '@/components/ui';
import type { AnkiRepository } from '@/core/database/repository';
import type { AnkiDeck, DeckConfig } from '@/core/types';
import { displayName } from '@/core/displayName';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

interface DeckOptionsModalProps {
  repo: AnkiRepository;
  deck: AnkiDeck;
  onClose: () => void;
}

interface TextDrafts {
  newPerDay: string;
  reviewsPerDay: string;
  learnSteps: string;
  relearnSteps: string;
  maxInterval: string;
  leechFails: string;
  weights: string;
}

const numbersIn = (text: string) => text.split(/[\s,]+/).filter(Boolean).map(Number);
const formatWeights = (weights: readonly number[]) => weights.map((w) => w.toFixed(4)).join(', ');

/** Returns the edited config, or a message naming the first field that cannot be saved. */
function applyDrafts(config: DeckConfig, drafts: TextDrafts): DeckConfig | string {
  const whole = (text: string, min: number) => (/^\d+$/.test(text.trim()) && Number(text) >= min ? Number(text) : null);
  const steps = (text: string) => {
    const values = numbersIn(text);
    return values.every((n) => n > 0) ? values : null;
  };

  const newPerDay = whole(drafts.newPerDay, 0);
  const reviewsPerDay = whole(drafts.reviewsPerDay, 0);
  const learnSteps = steps(drafts.learnSteps);
  const relearnSteps = steps(drafts.relearnSteps);
  const maximumInterval = whole(drafts.maxInterval, 1);
  const leechFails = whole(drafts.leechFails, 0);
  const weights = numbersIn(drafts.weights);

  if (newPerDay === null) return '1日の新規カード数は整数で入力してください。';
  if (reviewsPerDay === null) return '1日の復習数は整数で入力してください。';
  if (!learnSteps) return '学習ステップは「1 10」のように、分をスペースで区切って入力してください。';
  if (!relearnSteps) return '再学習ステップは「10」のように、分をスペースで区切って入力してください。';
  if (maximumInterval === null) return '最長の間隔は1日以上にしてください。';
  if (leechFails === null) return '苦手カードになるまでの回数は整数で入力してください。';
  if (weights.some(Number.isNaN) || (weights.length !== 19 && weights.length !== 21)) {
    return `FSRSには21個（FSRS-5なら19個）の数値が必要です。今は${weights.length}個です。`;
  }

  return {
    ...config,
    new: { ...config.new, perDay: newPerDay, delays: learnSteps },
    rev: { ...config.rev, perDay: reviewsPerDay },
    lapse: { ...config.lapse, delays: relearnSteps, leechFails },
    fsrs: { ...config.fsrs, maximumInterval, weights },
  };
}

export function DeckOptionsModal({ repo, deck, onClose }: DeckOptionsModalProps) {
  const { theme, refresh } = useCollection();
  const [config, setConfig] = useState<DeckConfig>(() => repo.getDeckConfigForDeck(deck.id));
  const [drafts, setDrafts] = useState<TextDrafts>(() => ({
    newPerDay: String(config.new.perDay),
    reviewsPerDay: String(config.rev.perDay),
    learnSteps: config.new.delays.join(' '),
    relearnSteps: config.lapse.delays.join(' '),
    maxInterval: String(config.fsrs.maximumInterval),
    leechFails: String(config.lapse.leechFails),
    weights: formatWeights(config.fsrs.weights),
  }));
  const [error, setError] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState(false);

  const setDraft = (key: keyof TextDrafts, text: string) => {
    setDrafts({ ...drafts, [key]: text });
    setError(null);
  };

  const save = async (): Promise<boolean> => {
    const updated = applyDrafts(config, drafts);
    if (typeof updated === 'string') {
      setError(updated);
      return false;
    }
    await repo.saveDeckConfig(updated);
    await refresh();
    return true;
  };

  const reschedule = async () => {
    setRescheduling(true);
    try {
      if (!(await save())) return;
      const count = await repo.rescheduleDeckFsrs(deck.id);
      await refresh();
      showAlert('予定を組み直しました', `復習カード${count}枚の予定日を更新しました。`);
    } catch (err) {
      showAlert('予定を組み直せませんでした', err instanceof Error ? err.message : String(err));
    } finally {
      setRescheduling(false);
    }
  };

  const confirmReschedule = () =>
    showAlert('予定を組み直しますか？', '復習カードの予定日をFSRSで計算し直します。元には戻せません。', [
      { text: 'キャンセル', style: 'cancel' },
      { text: '組み直す', onPress: () => void reschedule() },
    ]);

  const input = (key: keyof TextDrafts, label: string, keyboardType: TextInputProps['keyboardType']) => (
    <TextField
      accessibilityLabel={label}
      keyboardType={keyboardType}
      value={drafts[key]}
      onChangeText={(text) => setDraft(key, text)}
      style={[styles.input, key.endsWith('Steps') && styles.steps]}
    />
  );

  const sharing = repo.getDecks().filter((d) => d.dyn === 0 && d.conf === config.id).length;

  return (
    <PageModal
      visible
      title="デッキの設定"
      subtitle={
        sharing > 1
          ? `${displayName(deck.name)}。この設定は${sharing}個のデッキで共通です。`
          : displayName(deck.name)
      }
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          {error && (
            <Text accessibilityRole="alert" style={[styles.error, { color: theme.againRed }]}>
              {error}
            </Text>
          )}
          <Button
            label="保存"
            onPress={() => {
              void save().then((ok) => ok && onClose());
            }}
          />
        </View>
      }
    >
      <SectionTitle>1日の上限</SectionTitle>
      <Group>
        <Row first label="新規カード">
          {input('newPerDay', '1日の新規カード数', 'number-pad')}
        </Row>
        <Row label="復習">{input('reviewsPerDay', '1日の復習数', 'number-pad')}</Row>
      </Group>

      <SectionTitle>習得</SectionTitle>
      <Group>
        <Row first label="学習ステップ" hint="分単位、スペース区切り">
          {input('learnSteps', '学習ステップ', 'numbers-and-punctuation')}
        </Row>
        <Row label="再学習ステップ" hint="忘れたとき、分単位">
          {input('relearnSteps', '再学習ステップ', 'numbers-and-punctuation')}
        </Row>
        <Row label="同じノートの新規カードを延期" hint="翌日に回します">
          <Toggle
            label="同じノートの新規カードを延期"
            value={config.new.bury}
            onChange={(bury) => setConfig({ ...config, new: { ...config.new, bury } })}
          />
        </Row>
        <Row label="同じノートの復習カードを延期" hint="翌日に回します">
          <Toggle
            label="同じノートの復習カードを延期"
            value={config.rev.bury}
            onChange={(bury) => setConfig({ ...config, rev: { ...config.rev, bury } })}
          />
        </Row>
      </Group>

      <SectionTitle>スケジューラー</SectionTitle>
      <Group>
        <Row first label="FSRS-6" hint="オフにすると以前のSM-2を使います">
          <Toggle
            label="FSRS-6"
            value={config.fsrs.enabled}
            onChange={(enabled) => setConfig({ ...config, fsrs: { ...config.fsrs, enabled } })}
          />
        </Row>
        {config.fsrs.enabled && (
          <>
            <Row label="目標の記憶率" hint="85〜92%がおすすめです">
              <Stepper
                label="目標の記憶率"
                value={`${Math.round(config.fsrs.desiredRetention * 100)}%`}
                onStep={(direction) => {
                  const percent = Math.round(config.fsrs.desiredRetention * 100) + direction;
                  const desiredRetention = Math.min(97, Math.max(70, percent)) / 100;
                  setConfig({ ...config, fsrs: { ...config.fsrs, desiredRetention } });
                }}
              />
            </Row>
            <Row label="間隔を少しばらけさせる" hint="同じ日への集中を防ぎます">
              <Toggle
                label="間隔を少しばらけさせる"
                value={config.fsrs.enableFuzz}
                onChange={(enableFuzz) => setConfig({ ...config, fsrs: { ...config.fsrs, enableFuzz } })}
              />
            </Row>
            <Row label="最長の間隔" hint="日">
              {input('maxInterval', '最長の間隔', 'number-pad')}
            </Row>
          </>
        )}
      </Group>

      {config.fsrs.enabled && (
        <>
          <SectionTitle>FSRSのパラメーター</SectionTitle>
          <TextField
            multiline
            accessibilityLabel="FSRSのパラメーター"
            value={drafts.weights}
            onChangeText={(text) => setDraft('weights', text)}
            style={styles.weights}
          />
          <View style={styles.actions}>
            <Button
              kind="secondary"
              label="初期値に戻す"
              onPress={() => setDraft('weights', formatWeights(FSRS6_DEFAULT_WEIGHTS))}
            />
            <Button
              kind="secondary"
              disabled={rescheduling}
              label={rescheduling ? '組み直し中' : '保存して予定を組み直す'}
              onPress={confirmReschedule}
            />
          </View>
        </>
      )}

      <SectionTitle>苦手カード</SectionTitle>
      <Group>
        <Row first label="苦手カードになるまでの回数">
          {input('leechFails', '苦手カードになるまでの回数', 'number-pad')}
        </Row>
        <Row label="苦手カードを保留にする">
          <Toggle
            label="苦手カードを保留にする"
            value={config.lapse.leechAction === 0}
            onChange={(suspend) =>
              setConfig({ ...config, lapse: { ...config.lapse, leechAction: suspend ? 0 : 1 } })
            }
          />
        </Row>
      </Group>
    </PageModal>
  );
}

const styles = StyleSheet.create({
  input: { width: 104, minHeight: 44, textAlign: 'right', fontFamily: FONTS.sansMedium, fontVariant: ['tabular-nums'] },
  // The space between steps is too thin to see in the body font.
  steps: { fontFamily: FONTS.mono },
  weights: { minHeight: 150, lineHeight: 23, textAlignVertical: 'top', fontVariant: ['tabular-nums'] },
  actions: { gap: 10, marginTop: 12 },
  footer: { gap: 10 },
  error: { fontFamily: FONTS.sansMedium, fontSize: 14, lineHeight: 20 },
});
