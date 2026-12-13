import { RefreshCw, Sparkles, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6';
import type { AnkiDeck, DeckConfig } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

interface DeckOptionsModalProps {
  visible: boolean;
  deck: AnkiDeck | null;
  onClose: () => void;
}

export function DeckOptionsModal({ visible, deck, onClose }: DeckOptionsModalProps) {
  const { repo, theme, refresh } = useCollection();
  const [focused, setFocused] = useState<string | null>(null);
  const [config, setConfig] = useState<DeckConfig | null>(null);
  const [learnStepsText, setLearnStepsText] = useState('1 10');
  const [relearnStepsText, setRelearnStepsText] = useState('10');
  const [weightsText, setWeightsText] = useState('');
  const [rescheduling, setRescheduling] = useState(false);

  useEffect(() => {
    if (!visible || !deck || !repo) return;
    const dc = JSON.parse(JSON.stringify(repo.getDeckConfigForDeck(deck.id))) as DeckConfig;
    setConfig(dc);
    setLearnStepsText(dc.new.delays.join(' '));
    setRelearnStepsText(dc.lapse.delays.join(' '));
    setWeightsText(dc.fsrs.weights.map((w) => w.toFixed(4)).join(', '));
  }, [visible, deck, repo]);

  if (!visible || !deck || !config) return null;

  const parseSteps = (text: string): number[] =>
    text
      .split(/[\s,]+/)
      .map((s) => parseFloat(s))
      .filter((n) => !Number.isNaN(n) && n > 0);

  const handleSave = async () => {
    if (!repo) return;
    const parsedWeights = weightsText
      .split(/[\s,]+/)
      .map((s) => parseFloat(s))
      .filter((n) => !Number.isNaN(n));

    const updated: DeckConfig = {
      ...config,
      new: { ...config.new, delays: parseSteps(learnStepsText) },
      lapse: { ...config.lapse, delays: parseSteps(relearnStepsText) },
      fsrs: {
        ...config.fsrs,
        weights:
          parsedWeights.length === 19 || parsedWeights.length === 21
            ? parsedWeights
            : [...FSRS6_DEFAULT_WEIGHTS],
      },
    };
    await repo.saveDeckConfig(updated);
    await refresh();
    onClose();
  };

  const handleReschedule = async () => {
    if (!repo) return;
    setRescheduling(true);
    try {
      await handleSave();
      const count = await repo.rescheduleDeckFsrs(deck.id);
      await refresh();
      Alert.alert('FSRS-6 Reschedule Complete', `Updated intervals and memory states for ${count} review cards.`);
    } finally {
      setRescheduling(false);
    }
  };

  const adjustRetention = (delta: number) => {
    setConfig((prev) => {
      if (!prev) return prev;
      const nextVal = Math.round(Math.min(0.97, Math.max(0.7, prev.fsrs.desiredRetention + delta)) * 100) / 100;
      return { ...prev, fsrs: { ...prev.fsrs, desiredRetention: nextVal } };
    });
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.container, { backgroundColor: theme.bg }]}>
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={[styles.title, { color: theme.text }]}>Deck Options</Text>
            <Text style={[styles.subtitle, { color: theme.textMuted }]} numberOfLines={1}>
              {deck.name} · Preset: {config.name}
            </Text>
          </View>
          <Pressable accessibilityLabel="Close deck options" hitSlop={5} onPress={onClose} style={[styles.closeBtn, { backgroundColor: theme.surfaceMuted }]}>
            <X size={18} color={theme.text} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {/* Daily Limits */}
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>DAILY LIMITS</Text>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>New cards / day</Text>
              <TextInput
                accessibilityLabel="New cards per day"
                onFocus={() => setFocused('New cards per day')}
                onBlur={() => setFocused(null)}
                keyboardType="number-pad"
                value={String(config.new.perDay)}
                onChangeText={(t) =>
                  setConfig({ ...config, new: { ...config.new, perDay: Math.max(0, parseInt(t || '0', 10)) } })
                }
                style={[styles.numInput, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'New cards per day' ? theme.accent : theme.border }]}
              />
            </View>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>Maximum reviews / day</Text>
              <TextInput
                accessibilityLabel="Maximum reviews per day"
                onFocus={() => setFocused('Maximum reviews per day')}
                onBlur={() => setFocused(null)}
                keyboardType="number-pad"
                value={String(config.rev.perDay)}
                onChangeText={(t) =>
                  setConfig({ ...config, rev: { ...config.rev, perDay: Math.max(0, parseInt(t || '0', 10)) } })
                }
                style={[styles.numInput, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'Maximum reviews per day' ? theme.accent : theme.border }]}
              />
            </View>
          </View>

          {/* Learning Steps & Burying */}
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>LEARNING & SIBLING BURYING</Text>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>Learning steps (min)</Text>
              <TextInput
                accessibilityLabel="Learning steps"
                onFocus={() => setFocused('Learning steps')}
                onBlur={() => setFocused(null)}
                value={learnStepsText}
                onChangeText={setLearnStepsText}
                placeholder="1 10"
                placeholderTextColor={theme.textMuted}
                style={[styles.strInput, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'Learning steps' ? theme.accent : theme.border }]}
              />
            </View>
            <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>Relearning steps (min)</Text>
              <TextInput
                accessibilityLabel="Relearning steps"
                onFocus={() => setFocused('Relearning steps')}
                onBlur={() => setFocused(null)}
                value={relearnStepsText}
                onChangeText={setRelearnStepsText}
                placeholder="10"
                placeholderTextColor={theme.textMuted}
                style={[styles.strInput, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'Relearning steps' ? theme.accent : theme.border }]}
              />
            </View>
            <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>Bury new siblings until next day</Text>
              <Switch
                value={config.new.bury}
                onValueChange={(v) => setConfig({ ...config, new: { ...config.new, bury: v } })}
              />
            </View>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>Bury review siblings until next day</Text>
              <Switch
                value={config.rev.bury}
                onValueChange={(v) => setConfig({ ...config, rev: { ...config.rev, bury: v } })}
              />
            </View>
          </View>

          {/* FSRS-6 Engine */}
          <View style={styles.sectionHeaderRow}>
            <Sparkles size={14} color={theme.accent} />
            <Text style={[styles.sectionLabelInline, { color: theme.accent }]}>FSRS-6 SCHEDULER</Text>
          </View>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={[styles.rowLabel, { color: theme.text }]}>Enable FSRS-6</Text>
                <Text style={[styles.rowHint, { color: theme.textMuted }]}>
                  Next-generation memory model (turn off for classic Anki v3 SM-2)
                </Text>
              </View>
              <Switch
                value={config.fsrs.enabled}
                onValueChange={(v) => setConfig({ ...config, fsrs: { ...config.fsrs, enabled: v } })}
              />
            </View>

            {config.fsrs.enabled && (
              <>
                <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowLabel, { color: theme.text }]}>Desired retention</Text>
                    <Text style={[styles.rowHint, { color: theme.textMuted }]}>Recommended: 85% – 92%</Text>
                  </View>
                  <View style={styles.stepper}>
                    <Pressable
                      onPress={() => adjustRetention(-0.01)}
                      style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
                    >
                      <Text style={[styles.stepBtnText, { color: theme.text }]}>−</Text>
                    </Pressable>
                    <Text style={[styles.retentionVal, { color: theme.accent }]}>
                      {Math.round(config.fsrs.desiredRetention * 100)}%
                    </Text>
                    <Pressable
                      onPress={() => adjustRetention(0.01)}
                      style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
                    >
                      <Text style={[styles.stepBtnText, { color: theme.text }]}>+</Text>
                    </Pressable>
                  </View>
                </View>

                <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
                  <Text style={[styles.rowLabel, { color: theme.text }]}>Enable interval fuzzing</Text>
                  <Switch
                    value={config.fsrs.enableFuzz}
                    onValueChange={(v) => setConfig({ ...config, fsrs: { ...config.fsrs, enableFuzz: v } })}
                  />
                </View>

                <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
                  <Text style={[styles.rowLabel, { color: theme.text }]}>Maximum interval (days)</Text>
                  <TextInput
                    accessibilityLabel="Maximum interval"
                    onFocus={() => setFocused('Maximum interval')}
                    onBlur={() => setFocused(null)}
                    keyboardType="number-pad"
                    value={String(config.fsrs.maximumInterval)}
                    onChangeText={(t) =>
                      setConfig({
                        ...config,
                        fsrs: { ...config.fsrs, maximumInterval: Math.max(1, parseInt(t || '36500', 10)) },
                      })
                    }
                    style={[styles.numInput, { color: theme.text, backgroundColor: theme.bg,
                      borderColor: focused === 'Maximum interval' ? theme.accent : theme.border }]}
                  />
                </View>

                <View style={styles.weightsBlock}>
                  <View style={styles.weightsHeader}>
                    <Text style={[styles.rowLabel, { color: theme.text }]}>FSRS Parameters (21 weights)</Text>
                    <Pressable
                      onPress={() => setWeightsText(FSRS6_DEFAULT_WEIGHTS.map((w) => w.toFixed(4)).join(', '))}
                    >
                      <Text style={[styles.resetLink, { color: theme.accent }]}>Reset Default</Text>
                    </Pressable>
                  </View>
                  <TextInput
                    accessibilityLabel="FSRS parameters"
                    onFocus={() => setFocused('FSRS parameters')}
                    onBlur={() => setFocused(null)}
                    multiline
                    value={weightsText}
                    onChangeText={setWeightsText}
                    style={[styles.weightsInput, { color: theme.textSecondary, backgroundColor: theme.bg,
                      borderColor: focused === 'FSRS parameters' ? theme.accent : theme.border }]}
                  />
                </View>

                <Pressable
                  onPress={handleReschedule}
                  disabled={rescheduling}
                  style={[styles.reschedBtn, { backgroundColor: theme.accentSoft }]}
                >
                  <RefreshCw size={15} color={theme.accent} />
                  <Text style={[styles.reschedText, { color: theme.accent }]}>
                    {rescheduling ? 'Rescheduling...' : 'Reschedule Deck Cards with FSRS-6'}
                  </Text>
                </Pressable>
              </>
            )}
          </View>

          {/* Leeches */}
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>LEECHES</Text>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>Leech threshold (lapses)</Text>
              <TextInput
                accessibilityLabel="Leech threshold"
                onFocus={() => setFocused('Leech threshold')}
                onBlur={() => setFocused(null)}
                keyboardType="number-pad"
                value={String(config.lapse.leechFails)}
                onChangeText={(t) =>
                  setConfig({
                    ...config,
                    lapse: { ...config.lapse, leechFails: Math.max(0, parseInt(t || '8', 10)) },
                  })
                }
                style={[styles.numInput, { color: theme.text, backgroundColor: theme.bg,
                  borderColor: focused === 'Leech threshold' ? theme.accent : theme.border }]}
              />
            </View>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: theme.text }]}>Auto-suspend leeches</Text>
              <Switch
                value={config.lapse.leechAction === 0}
                onValueChange={(v) => setConfig({ ...config, lapse: { ...config.lapse, leechAction: v ? 0 : 1 } })}
              />
            </View>
          </View>
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: theme.border, backgroundColor: theme.bg }]}>
          <Pressable onPress={handleSave} style={[styles.saveBtn, { backgroundColor: theme.accent }]}>
            <Text style={[styles.saveBtnText, { color: theme.accentText }]}>Save Deck Options</Text>
          </Pressable>
        </View>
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
  subtitle: { fontFamily: FONTS.sans, fontSize: 13, marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: 18, paddingTop: 2, paddingBottom: 40 },
  sectionLabel: {
    fontFamily: FONTS.sansBold,
    fontSize: 11,
    letterSpacing: 0.9,
    marginBottom: 8,
    marginTop: 22,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 20,
    marginBottom: 8,
  },
  sectionLabelInline: { fontFamily: FONTS.sansBold, fontSize: 11, letterSpacing: 0.9 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  rowLabel: { flexShrink: 1, marginRight: 8, fontFamily: FONTS.sansMedium, fontSize: 14 },
  rowHint: { fontFamily: FONTS.sans, fontSize: 12, marginTop: 2 },
  numInput: {
    borderWidth: 1,
    width: 90,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    textAlign: 'right',
    fontFamily: FONTS.monoSemi,
    fontSize: 14,
  },
  strInput: {
    borderWidth: 1,
    width: 110,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    textAlign: 'right',
    fontFamily: FONTS.mono,
    fontSize: 14,
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: { fontFamily: FONTS.sansBold, fontSize: 18 },
  retentionVal: { fontFamily: FONTS.monoSemi, fontSize: 15, minWidth: 42, textAlign: 'center' },
  weightsBlock: { padding: 16 },
  weightsHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  resetLink: { fontFamily: FONTS.sansSemi, fontSize: 13 },
  weightsInput: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    fontFamily: FONTS.mono,
    fontSize: 11,
    minHeight: 68,
    textAlignVertical: 'top',
  },
  reschedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 16,
    paddingVertical: 12,
    borderRadius: 12,
  },
  reschedText: { fontFamily: FONTS.sansSemi, fontSize: 14 },
  footer: {
    padding: 16,
    paddingBottom: 28,
    borderTopWidth: 1,
  },
  saveBtn: {
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  saveBtnText: { fontFamily: FONTS.sansBold, fontSize: 15 },
});
