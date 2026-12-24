import React, { useState } from 'react';
import { StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6';
import { showAlert } from '@/components/AppAlert';
import { Button, Group, PageModal, Row, SectionTitle, Stepper, TextField, Toggle } from '@/components/ui';
import type { AnkiRepository } from '@/core/database/repository';
import type { AnkiDeck, DeckConfig } from '@/core/types';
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

  if (newPerDay === null) return 'New cards a day must be a whole number.';
  if (reviewsPerDay === null) return 'Reviews a day must be a whole number.';
  if (!learnSteps) return 'Learning steps must be minutes separated by spaces, such as 1 10.';
  if (!relearnSteps) return 'Relearning steps must be minutes separated by spaces, such as 10.';
  if (maximumInterval === null) return 'The longest interval must be at least 1 day.';
  if (leechFails === null) return 'Lapses before a leech must be a whole number.';
  if (weights.some(Number.isNaN) || (weights.length !== 19 && weights.length !== 21)) {
    return `FSRS needs 21 numbers (or 19 from FSRS-5). There are ${weights.length} here.`;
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
      showAlert('Cards rescheduled', `${count} review ${count === 1 ? 'card has' : 'cards have'} new due dates.`);
    } catch (err) {
      showAlert('Rescheduling failed', err instanceof Error ? err.message : String(err));
    } finally {
      setRescheduling(false);
    }
  };

  const confirmReschedule = () =>
    showAlert('Reschedule this deck?', 'FSRS works out new due dates for its review cards. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reschedule', onPress: () => void reschedule() },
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
      title="Deck options"
      subtitle={
        sharing > 1
          ? `${deck.name}. These options are shared by ${sharing} decks using "${config.name}".`
          : deck.name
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
            label="Save options"
            onPress={() => {
              void save().then((ok) => ok && onClose());
            }}
          />
        </View>
      }
    >
      <SectionTitle>Daily limits</SectionTitle>
      <Group>
        <Row first label="New cards a day">
          {input('newPerDay', 'New cards a day', 'number-pad')}
        </Row>
        <Row label="Reviews a day">{input('reviewsPerDay', 'Reviews a day', 'number-pad')}</Row>
      </Group>

      <SectionTitle>Learning</SectionTitle>
      <Group>
        <Row first label="Learning steps" hint="Minutes, separated by spaces">
          {input('learnSteps', 'Learning steps', 'numbers-and-punctuation')}
        </Row>
        <Row label="Relearning steps" hint="Minutes, after a lapse">
          {input('relearnSteps', 'Relearning steps', 'numbers-and-punctuation')}
        </Row>
        <Row label="Bury new siblings" hint="Until the next day">
          <Toggle
            label="Bury new siblings"
            value={config.new.bury}
            onChange={(bury) => setConfig({ ...config, new: { ...config.new, bury } })}
          />
        </Row>
        <Row label="Bury review siblings" hint="Until the next day">
          <Toggle
            label="Bury review siblings"
            value={config.rev.bury}
            onChange={(bury) => setConfig({ ...config, rev: { ...config.rev, bury } })}
          />
        </Row>
      </Group>

      <SectionTitle>Scheduler</SectionTitle>
      <Group>
        <Row first label="FSRS-6" hint="Turn off to use the older SM-2 scheduler">
          <Toggle
            label="FSRS-6"
            value={config.fsrs.enabled}
            onChange={(enabled) => setConfig({ ...config, fsrs: { ...config.fsrs, enabled } })}
          />
        </Row>
        {config.fsrs.enabled && (
          <>
            <Row label="Desired retention" hint="85% to 92% suits most people">
              <Stepper
                label="desired retention"
                value={`${Math.round(config.fsrs.desiredRetention * 100)}%`}
                onStep={(direction) => {
                  const percent = Math.round(config.fsrs.desiredRetention * 100) + direction;
                  const desiredRetention = Math.min(97, Math.max(70, percent)) / 100;
                  setConfig({ ...config, fsrs: { ...config.fsrs, desiredRetention } });
                }}
              />
            </Row>
            <Row label="Vary intervals slightly" hint="Keeps cards from bunching on one day">
              <Toggle
                label="Vary intervals slightly"
                value={config.fsrs.enableFuzz}
                onChange={(enableFuzz) => setConfig({ ...config, fsrs: { ...config.fsrs, enableFuzz } })}
              />
            </Row>
            <Row label="Longest interval" hint="Days">
              {input('maxInterval', 'Longest interval', 'number-pad')}
            </Row>
          </>
        )}
      </Group>

      {config.fsrs.enabled && (
        <>
          <SectionTitle>FSRS parameters</SectionTitle>
          <TextField
            multiline
            accessibilityLabel="FSRS parameters"
            value={drafts.weights}
            onChangeText={(text) => setDraft('weights', text)}
            style={styles.weights}
          />
          <View style={styles.actions}>
            <Button
              kind="secondary"
              label="Use default parameters"
              onPress={() => setDraft('weights', formatWeights(FSRS6_DEFAULT_WEIGHTS))}
            />
            <Button
              kind="secondary"
              disabled={rescheduling}
              label={rescheduling ? 'Rescheduling' : 'Save and reschedule this deck'}
              onPress={confirmReschedule}
            />
          </View>
        </>
      )}

      <SectionTitle>Leeches</SectionTitle>
      <Group>
        <Row first label="Lapses before a leech">
          {input('leechFails', 'Lapses before a leech', 'number-pad')}
        </Row>
        <Row label="Suspend leeches">
          <Toggle
            label="Suspend leeches"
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
