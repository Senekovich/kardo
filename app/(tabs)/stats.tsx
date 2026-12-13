import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ForecastChart, HeatmapGrid } from '@/components/HeatmapGrid';
import type { StudyStats } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

export default function StatsScreen() {
  const { repo, theme, revision } = useCollection();
  const [selectedDeckId, setSelectedDeckId] = useState<number | undefined>(undefined);
  const [stats, setStats] = useState<StudyStats | null>(null);

  useEffect(() => {
    if (!repo) return;
    repo.getStudyStats(selectedDeckId).then(setStats).catch(() => {});
  }, [repo, selectedDeckId, revision]);

  const decks = repo?.getDecks() ?? [];
  const totalButtons = stats
    ? stats.buttonCounts[1] + stats.buttonCounts[2] + stats.buttonCounts[3] + stats.buttonCounts[4]
    : 0;

  const totalMaturity = Math.max(
    1,
    (stats?.newCards ?? 0) +
      (stats?.learningCards ?? 0) +
      (stats?.youngCards ?? 0) +
      (stats?.matureCards ?? 0) +
      (stats?.suspendedCards ?? 0)
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Statistics</Text>
        <Text style={[styles.sub, { color: theme.textMuted }]}>Study metrics</Text>
      </View>

      {/* Deck Selector Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.deckStrip}
        style={styles.deckStripScroll}
      >
        <Pressable
          onPress={() => setSelectedDeckId(undefined)}
          style={[
            styles.deckChip,
            {
              backgroundColor: selectedDeckId === undefined ? theme.accentSoft : theme.surface,
              borderColor: selectedDeckId === undefined ? theme.accent : theme.border,
            },
          ]}
        >
          <Text
            style={[
              styles.deckChipText,
              { color: selectedDeckId === undefined ? theme.accent : theme.textSecondary },
            ]}
          >
            All Decks
          </Text>
        </Pressable>
        {decks.map((d) => {
          const active = selectedDeckId === d.id;
          return (
            <Pressable
              key={d.id}
              onPress={() => setSelectedDeckId(d.id)}
              style={[
                styles.deckChip,
                {
                  backgroundColor: active ? theme.accentSoft : theme.surface,
                  borderColor: active ? theme.accent : theme.border,
                },
              ]}
            >
              <Text style={[styles.deckChipText, { color: active ? theme.accent : theme.textSecondary }]}>
                {d.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* 2x2 KPI Bento */}
        <View style={styles.kpiGrid}>
          <View style={styles.kpiRow}>
            <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>TODAY</Text>
              <Text style={[styles.kpiVal, { color: theme.text }]} numberOfLines={1} adjustsFontSizeToFit>{stats?.reviewedToday ?? 0}</Text>
              <Text style={[styles.kpiHint, { color: theme.textMuted }]}>
                {Math.round((stats?.timeTodayMs ?? 0) / 60000)}m studied
              </Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>STREAK</Text>
              <Text style={[styles.kpiVal, { color: theme.learnAmber }]} numberOfLines={1} adjustsFontSizeToFit>{stats?.currentStreakDays ?? 0}d</Text>
              <Text style={[styles.kpiHint, { color: theme.textMuted }]}>
                Best {stats?.longestStreakDays ?? 0}d · Avg {stats?.dailyAverageReviews ?? 0}/d
              </Text>
            </View>
          </View>
          <View style={styles.kpiRow}>
            <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>TRUE RETENTION</Text>
              <Text style={[styles.kpiVal, { color: theme.reviewGreen }]} numberOfLines={1} adjustsFontSizeToFit>
                {stats?.trueRetentionPct !== null && stats?.trueRetentionPct !== undefined
                  ? `${stats.trueRetentionPct}%`
                  : '—'}
              </Text>
              <Text style={[styles.kpiHint, { color: theme.textMuted }]}>
                Mature {stats?.matureRetentionPct != null ? `${stats.matureRetentionPct}%` : '—'}
              </Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>FSRS STABILITY</Text>
              <Text style={[styles.kpiVal, { color: theme.accent }]} numberOfLines={1} adjustsFontSizeToFit>
                {stats?.avgStabilityDays ? `${stats.avgStabilityDays}d` : '—'}
              </Text>
              <Text style={[styles.kpiHint, { color: theme.textMuted }]}>
                Difficulty {stats?.avgDifficulty ? stats.avgDifficulty.toFixed(1) : '—'} / 10
              </Text>
            </View>
          </View>
        </View>

        {/* Review Heatmap */}
        <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.panelTitle, { color: theme.text }]}>Review Activity</Text>
          {stats && <HeatmapGrid days={stats.heatmap} theme={theme} />}
        </View>

        {/* Future Due 30-day Forecast */}
        <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.panelHeader}>
            <Text style={[styles.panelTitle, { color: theme.text }]}>30-day forecast</Text>
            <Text style={[styles.panelSub, { color: theme.textMuted }]}>{stats?.forecast.reduce((sum, day) => sum + day.count, 0) ?? 0} due</Text>
          </View>
          {stats && <ForecastChart forecast={stats.forecast} theme={theme} />}
        </View>

        {/* Card Maturity Breakdown */}
        <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.panelTitle, { color: theme.text }]}>
            Card Maturity ({stats?.totalCards ?? 0} total)
          </Text>
          <View style={[styles.stackedBar, { backgroundColor: theme.surfaceMuted }]}>
            {[
              { count: stats?.newCards ?? 0, color: theme.newBlue },
              { count: stats?.learningCards ?? 0, color: theme.learnAmber },
              { count: stats?.youngCards ?? 0, color: theme.easyViolet },
              { count: stats?.matureCards ?? 0, color: theme.reviewGreen },
              { count: stats?.suspendedCards ?? 0, color: theme.textMuted },
            ].map((seg, i) =>
              seg.count > 0 ? (
                <View
                  key={i}
                  style={{
                    flex: seg.count / totalMaturity,
                    backgroundColor: seg.color,
                    height: '100%',
                  }}
                />
              ) : null
            )}
          </View>

          <View style={styles.maturityGrid}>
            {[
              { label: 'New', count: stats?.newCards ?? 0, color: theme.newBlue },
              { label: 'Learning', count: stats?.learningCards ?? 0, color: theme.learnAmber },
              { label: 'Young', count: stats?.youngCards ?? 0, color: theme.easyViolet },
              { label: 'Mature (≥21d)', count: stats?.matureCards ?? 0, color: theme.reviewGreen },
              { label: 'Suspended', count: stats?.suspendedCards ?? 0, color: theme.textMuted },
            ].map((item) => (
              <View key={item.label} style={styles.maturityItem}>
                <View style={[styles.swatch, { backgroundColor: item.color }]} />
                <Text style={[styles.maturityLabel, { color: theme.textSecondary }]}>{item.label}</Text>
                <Text style={[styles.maturityCount, { color: theme.text }]}>{item.count}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* Answer Button Accuracy */}
        <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.panelTitle, { color: theme.text }]}>Answer distribution</Text>
          {[
            { label: 'Again', count: stats?.buttonCounts[1] ?? 0, color: theme.againRed },
            { label: 'Hard', count: stats?.buttonCounts[2] ?? 0, color: theme.hardAmber },
            { label: 'Good', count: stats?.buttonCounts[3] ?? 0, color: theme.goodGreen },
            { label: 'Easy', count: stats?.buttonCounts[4] ?? 0, color: theme.easyViolet },
          ].map((btn) => {
            const pct = totalButtons > 0 ? Math.round((btn.count / totalButtons) * 100) : 0;
            return (
              <View key={btn.label} style={styles.btnRow}>
                <Text style={[styles.btnName, { color: theme.textSecondary }]}>{btn.label}</Text>
                <Text style={[styles.btnCount, { color: theme.textMuted }]}>{btn.count}</Text>
                <View style={[styles.btnBarBg, { backgroundColor: theme.surfaceMuted }]}>
                  <View style={[styles.btnBarFill, { width: `${pct}%`, backgroundColor: btn.color }]} />
                </View>
                <Text style={[styles.btnPct, { color: theme.text }]}>{pct}%</Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 10,
  },
  title: { fontFamily: FONTS.serif, fontSize: 36 },
  sub: { fontFamily: FONTS.mono, fontSize: 12 },
  deckStripScroll: { height: 44, flexGrow: 0, flexShrink: 0 },
  deckStrip: { paddingHorizontal: 20, gap: 8, alignItems: 'center' },
  deckChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  deckChipText: { fontFamily: FONTS.sansSemi, fontSize: 12 },
  body: { padding: 18, paddingTop: 12, gap: 14, paddingBottom: 40 },
  kpiGrid: { gap: 10 },
  kpiRow: { flexDirection: 'row', gap: 10 },
  kpiCard: {
    flex: 1,
    minWidth: 0,
    padding: 15,
    borderRadius: 18,
    borderWidth: 1,
  },
  kpiLabel: { fontFamily: FONTS.sansBold, fontSize: 10, letterSpacing: 1 },
  kpiVal: { fontFamily: FONTS.monoSemi, fontSize: 28, letterSpacing: -1, marginTop: 6 },
  kpiHint: { fontFamily: FONTS.sans, fontSize: 11, marginTop: 4 },
  panel: {
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
  },
  panelHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' },
  panelTitle: { fontFamily: FONTS.sansBold, fontSize: 15, marginBottom: 12 },
  panelSub: { fontFamily: FONTS.mono, fontSize: 11, marginBottom: 12 },
  stackedBar: {
    height: 14,
    gap: 2,
    borderRadius: 7,
    overflow: 'hidden',
    flexDirection: 'row',
    marginBottom: 14,
  },
  maturityGrid: { gap: 11 },
  maturityItem: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  maturityLabel: { fontFamily: FONTS.sansMedium, fontSize: 13, flex: 1 },
  maturityCount: { fontFamily: FONTS.monoSemi, fontSize: 13 },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 9 },
  btnName: { fontFamily: FONTS.sansSemi, fontSize: 12, width: 44 },
  btnCount: { fontFamily: FONTS.mono, fontSize: 11, minWidth: 28, textAlign: 'right' },
  btnBarBg: { flex: 1, height: 8, borderRadius: 4, overflow: 'hidden' },
  btnBarFill: { height: '100%', borderRadius: 4 },
  btnPct: { fontFamily: FONTS.mono, fontSize: 12, width: 38, textAlign: 'right' },
});
