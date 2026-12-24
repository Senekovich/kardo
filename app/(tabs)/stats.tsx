import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ForecastChart, HeatmapGrid } from '@/components/HeatmapGrid';
import { Chip, Group, Row, ScreenHeader, SectionTitle } from '@/components/ui';
import type { StudyStats } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const percent = (n: number | null) => (n === null ? 'No data' : `${n}%`);

export default function StatsScreen() {
  const { repo, theme, revision } = useCollection();
  const [selectedDeckId, setSelectedDeckId] = useState<number | undefined>(undefined);
  const [stats, setStats] = useState<StudyStats | null>(null);

  useEffect(() => {
    void repo?.getStudyStats(selectedDeckId).then(setStats);
  }, [repo, selectedDeckId, revision]);

  const decks = repo?.getDecks() ?? [];

  const renderStats = (s: StudyStats) => {
    const minutes = Math.round(s.timeTodayMs / 60000);
    const summary = [
      { label: 'Reviewed today', hint: `${minutes} min of study`, value: String(s.reviewedToday) },
      {
        label: 'Streak',
        hint: `Longest ${days(s.longestStreakDays)}, ${s.dailyAverageReviews} reviews a day on average`,
        value: days(s.currentStreakDays),
      },
      { label: 'Retention', hint: `Mature cards: ${percent(s.matureRetentionPct)}`, value: percent(s.trueRetentionPct) },
      {
        label: 'Average stability',
        hint: s.avgDifficulty ? `Difficulty ${s.avgDifficulty.toFixed(1)} of 10` : 'Appears after your first reviews',
        value: s.avgStabilityDays ? days(s.avgStabilityDays) : 'No data',
      },
    ];
    const maturity = [
      { label: 'New', count: s.newCards, color: theme.newBlue },
      { label: 'Learning', count: s.learningCards, color: theme.learnAmber },
      { label: 'Young, under 21 days', count: s.youngCards, color: theme.easyViolet },
      { label: 'Mature, 21 days or more', count: s.matureCards, color: theme.reviewGreen },
      { label: 'Suspended', count: s.suspendedCards, color: theme.textMuted },
    ];
    const answers = [
      { label: 'Again', count: s.buttonCounts[1], color: theme.againRed },
      { label: 'Hard', count: s.buttonCounts[2], color: theme.hardAmber },
      { label: 'Good', count: s.buttonCounts[3], color: theme.goodGreen },
      { label: 'Easy', count: s.buttonCounts[4], color: theme.easyViolet },
    ];
    const answerTotal = answers.reduce((n, a) => n + a.count, 0);

    return (
      <>
        <Group>
          {summary.map((item, i) => (
            <Row key={item.label} first={i === 0} label={item.label} hint={item.hint}>
              <Text style={[styles.summaryValue, { color: theme.text }]}>{item.value}</Text>
            </Row>
          ))}
        </Group>

        <SectionTitle>Review activity</SectionTitle>
        <Group>
          <View style={styles.panel}>
            <HeatmapGrid days={s.heatmap} theme={theme} />
          </View>
        </Group>

        <SectionTitle>Due in the next 30 days</SectionTitle>
        <Group>
          <View style={styles.panel}>
            <ForecastChart forecast={s.forecast} theme={theme} />
          </View>
        </Group>

        <SectionTitle>
          {s.totalCards} {s.totalCards === 1 ? 'card' : 'cards'}
        </SectionTitle>
        <Group>
          <View style={styles.panel}>
            <View style={[styles.stack, { backgroundColor: theme.surfaceMuted }]}>
              {maturity.map(
                (m) =>
                  m.count > 0 && (
                    <View key={m.label} style={{ flex: m.count, minWidth: 4, backgroundColor: m.color }} />
                  )
              )}
            </View>
            {maturity.map((m) => (
              <View key={m.label} style={styles.legendRow}>
                <View style={[styles.swatch, { backgroundColor: m.color }]} />
                <Text style={[styles.legendLabel, { color: theme.textSecondary }]}>{m.label}</Text>
                <Text style={[styles.number, { color: theme.text }]}>{m.count}</Text>
              </View>
            ))}
          </View>
        </Group>

        <SectionTitle>Answers</SectionTitle>
        <Group>
          <View style={styles.panel}>
            {answers.map((a) => {
              const share = answerTotal > 0 ? Math.round((a.count / answerTotal) * 100) : 0;
              return (
                <View key={a.label} style={styles.legendRow}>
                  <Text style={[styles.answerLabel, { color: theme.textSecondary }]}>{a.label}</Text>
                  <View style={[styles.track, { backgroundColor: theme.surfaceMuted }]}>
                    <View style={[styles.trackFill, { width: `${share}%`, backgroundColor: a.color }]} />
                  </View>
                  <Text style={[styles.number, styles.answerCount, { color: theme.text }]}>{a.count}</Text>
                  <Text style={[styles.number, styles.answerShare, { color: theme.textMuted }]}>{share}%</Text>
                </View>
              );
            })}
          </View>
        </Group>
      </>
    );
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <ScreenHeader title="Statistics" />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        style={styles.chipsScroll}
      >
        <Chip label="All decks" selected={selectedDeckId === undefined} onPress={() => setSelectedDeckId(undefined)} />
        {decks.map((d) => (
          <Chip
            key={d.id}
            label={d.name.replaceAll('::', ' / ')}
            selected={selectedDeckId === d.id}
            onPress={() => setSelectedDeckId(d.id)}
          />
        ))}
      </ScrollView>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {stats ? renderStats(stats) : <ActivityIndicator color={theme.accent} style={styles.loading} />}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  chipsScroll: { height: 56, flexGrow: 0, flexShrink: 0 },
  chips: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  body: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  loading: { marginTop: 80 },
  summaryValue: { fontFamily: FONTS.sansBold, fontSize: 19, letterSpacing: -0.3, fontVariant: ['tabular-nums'] },
  panel: { padding: 16, gap: 12 },
  stack: { flexDirection: 'row', gap: 2, height: 12, borderRadius: 6, overflow: 'hidden' },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  legendLabel: { flex: 1, fontFamily: FONTS.sansMedium, fontSize: 14 },
  number: { fontFamily: FONTS.sansSemi, fontSize: 14, textAlign: 'right', fontVariant: ['tabular-nums'] },
  answerLabel: { width: 48, fontFamily: FONTS.sansMedium, fontSize: 14 },
  answerCount: { minWidth: 32 },
  answerShare: { width: 40 },
  track: { flex: 1, height: 8, borderRadius: 4, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 4 },
});
