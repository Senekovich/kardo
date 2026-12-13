import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import type { DailyReviewStat } from '@/core/types';
import { FONTS, type ThemePalette } from '@/theme/tokens';

interface HeatmapGridProps {
  days: DailyReviewStat[];
  theme: ThemePalette;
}

export function HeatmapGrid({ days, theme }: HeatmapGridProps) {
  const weeks = 20;
  const rows = 7;
  const cell = 11;
  const gap = 3;
  const width = weeks * (cell + gap);
  const height = rows * (cell + gap);

  const visibleDays = days.slice(-weeks * rows);
  const dateLabel = (key: string) => new Date(key + 'T12:00:00').toLocaleDateString(undefined, {
    month: 'short', day: 'numeric',
  });
  const maxReviews = Math.max(10, ...days.map((d) => d.reviews));

  const getColor = (count: number): string => {
    if (count === 0) return theme.surfaceMuted;
    const ratio = count / maxReviews;
    if (theme.isDark) {
      if (ratio < 0.25) return '#064E3B';
      if (ratio < 0.5) return '#047857';
      if (ratio < 0.75) return '#10B981';
      return '#6EE7B7';
    }
    if (ratio < 0.25) return '#A7F3D0';
    if (ratio < 0.5) return '#34D399';
    if (ratio < 0.75) return '#059669';
    return '#065F46';
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.axis}>
        {visibleDays.length > 0 && <Text style={[styles.legendText, { color: theme.textMuted }]}>
          {dateLabel(visibleDays[0].dateKey)}
        </Text>}
        <Text style={[styles.legendText, { color: theme.textMuted }]}>Today</Text>
      </View>
      <Svg width="100%" height={height + 4} preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`}>
        {visibleDays.map((day, idx) => {
          const col = Math.floor(idx / rows);
          const row = idx % rows;
          return (
            <Rect
              key={day.dateKey}
              x={col * (cell + gap)}
              y={row * (cell + gap)}
              width={cell}
              height={cell}
              rx={2.5}
              fill={getColor(day.reviews)}
            />
          );
        })}
      </Svg>
      <View style={styles.legend}>
        <Text style={[styles.legendText, { color: theme.textMuted }]}>{visibleDays.filter(day => day.reviews > 0).length} active days</Text>
        <View style={styles.legendScale}>
          <Text style={[styles.legendText, { color: theme.textMuted }]}>Less</Text>
          {[0, 0.2, 0.45, 0.7, 1].map((r, i) => (
            <View
              key={i}
              style={[styles.legendDot, { backgroundColor: getColor(Math.round(r * maxReviews)) }]}
            />
          ))}
          <Text style={[styles.legendText, { color: theme.textMuted }]}>More</Text>
        </View>
      </View>
    </View>
  );
}

interface ForecastChartProps {
  forecast: { dayOffset: number; count: number; matureCount: number }[];
  theme: ThemePalette;
}

export function ForecastChart({ forecast, theme }: ForecastChartProps) {
  const maxCount = Math.ceil(Math.max(4, ...forecast.map((f) => f.count)) / 2) * 2;
  const chartHeight = 110;
  const barWidth = 7;
  const gap = 3;
  const width = Math.max(1, forecast.length * (barWidth + gap));

  return (
    <View style={styles.wrap}>
      <View style={styles.axis}>
        <Text style={[styles.legendText, { color: theme.textMuted }]}>Scale 0–{maxCount}</Text>
        <View style={styles.legendScale}>
          <View style={[styles.legendDot, { backgroundColor: theme.newBlue, opacity: 0.65 }]} />
          <Text style={[styles.legendText, { color: theme.textSecondary }]}>Young</Text>
          <View style={[styles.legendDot, { backgroundColor: theme.reviewGreen, marginLeft: 6 }]} />
          <Text style={[styles.legendText, { color: theme.textSecondary }]}>Mature</Text>
        </View>
      </View>
      <Svg width="100%" height={chartHeight} preserveAspectRatio="none" viewBox={`0 0 ${width} ${chartHeight}`}>
        {[0, 0.5, 1].map(level => (
          <Rect key={level} x={0} y={chartHeight - 1 - level * (chartHeight - 10)}
            width={width} height={1} fill={theme.border} />
        ))}
        {forecast.map((day, idx) => {
          const totalH = Math.max(2, (day.count / maxCount) * (chartHeight - 10));
          const matureH = (day.matureCount / maxCount) * (chartHeight - 10);
          const x = idx * (barWidth + gap);
          return (
            <React.Fragment key={day.dayOffset}>
              <Rect
                x={x}
                y={chartHeight - totalH}
                width={barWidth}
                height={totalH}
                rx={2.5}
                fill={day.count > 0 ? theme.newBlue : theme.surfaceMuted}
                opacity={day.count > 0 ? 0.65 : 0.7}
              />
              {matureH > 0 && (
                <Rect
                  x={x}
                  y={chartHeight - matureH}
                  width={barWidth}
                  height={matureH}
                  rx={2.5}
                  fill={theme.reviewGreen}
                />
              )}
            </React.Fragment>
          );
        })}
      </Svg>
      <View style={styles.legend}>
        <Text style={[styles.legendText, { color: theme.textMuted }]}>Today</Text>
        <Text style={[styles.legendText, { color: theme.textMuted }]}>+15d</Text>
        <Text style={[styles.legendText, { color: theme.textMuted }]}>+{forecast[forecast.length - 1]?.dayOffset ?? 0}d</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  axis: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  wrap: { width: '100%' },
  legend: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  legendScale: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 10, height: 10, borderRadius: 2.5 },
  legendText: { fontFamily: FONTS.mono, fontSize: 10 },
});
