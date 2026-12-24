import Eraser from 'lucide-react-native/icons/eraser';
import Undo2 from 'lucide-react-native/icons/undo-2';
import X from 'lucide-react-native/icons/x';
import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { FONTS, type ThemePalette } from '@/theme/tokens';

interface Stroke {
  color: string;
  width: number;
  points: { x: number; y: number }[];
}

interface WhiteboardOverlayProps {
  visible: boolean;
  theme: ThemePalette;
  onClose: () => void;
}

const PEN_COLORS = ['#1D4ED8', '#DC2626', '#059669', '#D97706', '#18181B'];
const DARK_PEN_COLORS = ['#60A5FA', '#F87171', '#34D399', '#FBBF24', '#F3F1EC'];

function pointsToSvgPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${(points[0].x + 0.5).toFixed(1)} ${(points[0].y + 0.5).toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const midX = (prev.x + cur.x) / 2;
    const midY = (prev.y + cur.y) / 2;
    d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)}, ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export function WhiteboardOverlay({ visible, theme, onClose }: WhiteboardOverlayProps) {
  const palette = theme.isDark ? DARK_PEN_COLORS : PEN_COLORS;
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<Stroke | null>(null);
  const [colorIdx, setColorIdx] = useState(0);
  const [strokeWidth, setStrokeWidth] = useState(3.5);

  const activeRef = useRef<Stroke | null>(null);

  const startStroke = (evt: GestureResponderEvent) => {
    const { locationX, locationY } = evt.nativeEvent;
    activeRef.current = { color: palette[colorIdx], width: strokeWidth, points: [{ x: locationX, y: locationY }] };
    setActiveStroke(activeRef.current);
  };

  const extendStroke = (evt: GestureResponderEvent) => {
    if (!activeRef.current) return;
    const { locationX, locationY } = evt.nativeEvent;
    activeRef.current = {
      ...activeRef.current,
      points: [...activeRef.current.points, { x: locationX, y: locationY }],
    };
    setActiveStroke(activeRef.current);
  };

  const endStroke = () => {
    const finished = activeRef.current;
    if (!finished) return;
    setStrokes((prev) => [...prev, finished]);
    activeRef.current = null;
    setActiveStroke(null);
  };

  if (!visible) return null;

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <View
        style={[
          styles.canvas,
          { backgroundColor: theme.isDark ? 'rgba(0,0,0,0.22)' : 'rgba(250,247,242,0.25)' },
        ]}
        onStartShouldSetResponder={() => true}
        onResponderGrant={startStroke}
        onResponderMove={extendStroke}
        onResponderRelease={endStroke}
        onResponderTerminate={endStroke}
      >
        <Svg width="100%" height="100%" pointerEvents="none" style={StyleSheet.absoluteFill}>
          {strokes.map((stroke, idx) => (
            <Path
              key={idx}
              d={pointsToSvgPath(stroke.points)}
              stroke={stroke.color}
              strokeWidth={stroke.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          ))}
          {activeStroke && (
            <Path
              d={pointsToSvgPath(activeStroke.points)}
              stroke={activeStroke.color}
              strokeWidth={activeStroke.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          )}
        </Svg>
      </View>

      <View
        style={[
          styles.toolbar,
          {
            backgroundColor: theme.surfaceElevated,
            borderColor: theme.borderStrong,
          },
        ]}
      >
        <View style={styles.colorRow}>
          {palette.map((c, idx) => (
            <Pressable
              key={c}
              accessibilityRole="button"
              accessibilityLabel={`Pen ${['blue', 'red', 'green', 'amber', 'ink'][idx]}`}
              accessibilityState={{ selected: colorIdx === idx }}
              onPress={() => setColorIdx(idx)}
              style={[styles.swatchButton, { borderColor: colorIdx === idx ? c : 'transparent' }]}
            >
              <View style={[styles.swatch, { backgroundColor: c }]} />
            </Pressable>
          ))}
        </View>

        <View style={styles.toolActions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setStrokeWidth((w) => (w === 3.5 ? 6.5 : 3.5))}
            style={[styles.toolBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.widthText, { color: theme.text }]}>{strokeWidth === 3.5 ? 'Fine' : 'Bold'}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Undo stroke"
            onPress={() => setStrokes((prev) => prev.slice(0, -1))}
            style={[styles.toolBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Undo2 size={16} color={theme.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear drawing"
            onPress={() => setStrokes([])}
            style={[styles.toolBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Eraser size={16} color={theme.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close whiteboard"
            onPress={onClose}
            style={[styles.toolBtn, { backgroundColor: theme.againRedSoft }]}
          >
            <X size={16} color={theme.againRed} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
  },
  canvas: {
    flex: 1,
  },
  toolbar: {
    position: 'absolute',
    top: 10,
    left: 8,
    right: 8,
    flexWrap: 'wrap',
    gap: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  swatchButton: {
    width: 34,
    height: 40,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatch: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  toolActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toolBtn: {
    height: 40,
    minWidth: 40,
    paddingHorizontal: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  widthText: {
    fontFamily: FONTS.sansSemi,
    fontSize: 12,
  },
});
