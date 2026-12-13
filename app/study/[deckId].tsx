import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  CheckCircle2,
  ChevronLeft,
  Edit3,
  EyeOff,
  Flag,
  Info,
  MoreVertical,
  PauseCircle,
  PenTool,
  Star,
  Undo2,
  Volume2,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CardInfoModal } from '@/components/CardInfoModal';
import { CardWebView, type CardWebViewMessage } from '@/components/CardWebView';
import { WhiteboardOverlay } from '@/components/WhiteboardOverlay';
import { renderCard } from '@/core/renderer/cardRenderer';
import { UndoStack, previewRatings } from '@/core/scheduler/scheduler';
import { readMediaFile, resolvePlatformMediaUri } from '@/core/storage/mediaAndBackups';
import { guessMimeType } from '@/core/storage/webIndexedDb';
import type {
  CardFlag,
  CardWithNote,
  GestureAction,
  Rating,
  SchedulePreview,
  StudyCounts,
} from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FLAG_COLORS, FONTS } from '@/theme/tokens';

export default function StudyScreen() {
  const { deckId } = useLocalSearchParams<{ deckId: string }>();
  const router = useRouter();
  const { repo, theme, preferences, updatePreferences, refresh, mediaDirUri } = useCollection();

  const numericDeckId = Number(deckId || '1');
  const deck = repo?.getDeck(numericDeckId);

  const [currentItem, setCurrentItem] = useState<CardWithNote | null>(null);
  const [counts, setCounts] = useState<StudyCounts>({
    newCount: 0,
    learnCount: 0,
    reviewCount: 0,
    totalCards: 0,
  });
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [typedAnswer, setTypedAnswer] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [sessionReviewed, setSessionReviewed] = useState(0);
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const cardShownAtRef = useRef<number>(Date.now());
  const undoStackRef = useRef(new UndoStack(50));
  const lastTapRef = useRef<number>(0);

  const loadNextCard = useCallback(async () => {
    if (!repo) return;
    setLoading(true);
    const [nextCard, nextCounts] = await Promise.all([
      repo.getNextStudyCard(numericDeckId),
      repo.getDeckCounts(numericDeckId),
    ]);
    setCurrentItem(nextCard);
    setCounts(nextCounts);
    setSide('front');
    setTypedAnswer('');
    setElapsedSec(0);
    cardShownAtRef.current = Date.now();
    setLoading(false);
  }, [repo, numericDeckId]);

  useEffect(() => {
    void loadNextCard();
  }, [loadNextCard]);

  // Live answer timer
  useEffect(() => {
    if (!currentItem || !preferences.showAnswerTimer) return;
    const interval = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - cardShownAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [currentItem, preferences.showAnswerTimer]);

  const schedulePreview: SchedulePreview | null = useMemo(() => {
    if (!currentItem || !repo) return null;
    const cfg = repo.getDeckConfigForDeck(currentItem.card.did);
    return previewRatings(currentItem.card, cfg, Date.now(), repo.getTodayDayIndex());
  }, [currentItem, repo]);

  const rendered = useMemo(() => {
    if (!currentItem) return null;
    return renderCard({
      card: currentItem.card,
      note: currentItem.note,
      noteType: currentItem.noteType,
      deck: currentItem.deck,
      side,
      typedAnswer,
      isDark: theme.isDark,
      isOled: theme.isOled,
      fontScale: preferences.cardFontScale,
      resolveMediaUri: (filename) => resolvePlatformMediaUri(filename, mediaDirUri),
    });
  }, [currentItem, side, typedAnswer, theme.isDark, theme.isOled, preferences.cardFontScale, mediaDirUri]);

  const webAudioRef = useRef<HTMLAudioElement | null>(null);

  const playSoundFile = useCallback(
    async (filename: string) => {
      try {
        if (Platform.OS === 'web') {
          if (typeof Audio === 'undefined') return;
          if (webAudioRef.current) {
            webAudioRef.current.pause();
            webAudioRef.current = null;
          }
          let src = resolvePlatformMediaUri(filename, mediaDirUri);
          if (src === filename) {
            const bytes = await readMediaFile(filename);
            if (!bytes) return;
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            src = URL.createObjectURL(new Blob([copy.buffer], { type: guessMimeType(filename) }));
          }
          const audio = new Audio(src);
          audio.playbackRate = preferences.audioSpeed || 1.0;
          webAudioRef.current = audio;
          await audio.play();
          return;
        }
        const { createAudioPlayer } = await import('expo-audio');
        const uri = resolvePlatformMediaUri(filename, mediaDirUri);
        const player = createAudioPlayer({ uri });
        player.setPlaybackRate(preferences.audioSpeed || 1.0);
        player.play();
      } catch {
        // gracefully ignore missing audio clips or browser autoplay blocks
      }
    },
    [mediaDirUri, preferences.audioSpeed]
  );

  // Autoplay first audio clip when side changes
  useEffect(() => {
    if (!preferences.autoplayAudio || !rendered || rendered.soundFiles.length === 0) return;
    void playSoundFile(rendered.soundFiles[0]);
  }, [rendered, preferences.autoplayAudio, playSoundFile]);

  const fireHaptic = useCallback(
    (style: 'light' | 'medium' | 'success' | 'warning') => {
      if (!preferences.hapticsEnabled || Platform.OS === 'web') return;
      if (style === 'success') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      else if (style === 'warning') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      else if (style === 'medium') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      else void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    [preferences.hapticsEnabled]
  );

  const handleReveal = useCallback(() => {
    fireHaptic('light');
    setSide('back');
  }, [fireHaptic]);

  const handleRate = useCallback(
    async (rating: Rating) => {
      if (!repo || !currentItem) return;
      fireHaptic(rating === 1 ? 'warning' : rating === 4 ? 'success' : 'medium');
      const durationMs = Date.now() - cardShownAtRef.current;
      const result = await repo.commitAnswer({
        card: currentItem.card,
        rating,
        answerDurationMs: durationMs,
      });
      undoStackRef.current.push(result.undo);
      setUndoCount(undoStackRef.current.size);
      setSessionReviewed((n) => n + 1);
      if (result.isLeech) {
        Alert.alert('Leech Detected', 'This card has reached the leech lapse threshold and was tagged #leech.');
      }
      await loadNextCard();
      void refresh();
    },
    [repo, currentItem, fireHaptic, loadNextCard, refresh]
  );

  const handleUndo = useCallback(async () => {
    if (!repo) return;
    const record = undoStackRef.current.pop();
    if (!record) return;
    fireHaptic('light');
    await repo.undoAnswer(record);
    setUndoCount(undoStackRef.current.size);
    setSessionReviewed((n) => Math.max(0, n - 1));
    await loadNextCard();
    void refresh();
  }, [repo, fireHaptic, loadNextCard, refresh]);

  const handleBuryCard = useCallback(async () => {
    if (!repo || !currentItem) return;
    setMenuOpen(false);
    await repo.buryCard(currentItem.card.id);
    await loadNextCard();
    void refresh();
  }, [repo, currentItem, loadNextCard, refresh]);

  const handleSuspendCard = useCallback(async () => {
    if (!repo || !currentItem) return;
    setMenuOpen(false);
    await repo.suspendCards([currentItem.card.id], true);
    await loadNextCard();
    void refresh();
  }, [repo, currentItem, loadNextCard, refresh]);

  const executeGestureAction = useCallback(
    (action: GestureAction) => {
      switch (action) {
        case 'none':
          return;
        case 'flip_or_good':
          if (side === 'front') handleReveal();
          else void handleRate(3);
          return;
        case 'again':
          if (side === 'back') void handleRate(1);
          return;
        case 'hard':
          if (side === 'back') void handleRate(2);
          return;
        case 'good':
          if (side === 'back') void handleRate(3);
          else handleReveal();
          return;
        case 'easy':
          if (side === 'back') void handleRate(4);
          return;
        case 'undo':
          void handleUndo();
          return;
        case 'bury_card':
          void handleBuryCard();
          return;
        case 'suspend_card':
          void handleSuspendCard();
          return;
        case 'toggle_whiteboard':
          setWhiteboardOpen((v) => !v);
          return;
        case 'play_audio':
          if (rendered?.soundFiles[0]) void playSoundFile(rendered.soundFiles[0]);
          return;
        case 'flag_red':
          if (repo && currentItem) {
            const nextFlag: CardFlag = currentItem.card.flags === 1 ? 0 : 1;
            void repo.setCardFlag(currentItem.card.id, nextFlag).then(() => {
              setCurrentItem({ ...currentItem, card: { ...currentItem.card, flags: nextFlag } });
            });
          }
          return;
      }
    },
    [
      side,
      handleReveal,
      handleRate,
      handleUndo,
      handleBuryCard,
      handleSuspendCard,
      rendered,
      playSoundFile,
      repo,
      currentItem,
    ]
  );

  // Gesture detector for directional swipes & double tap (disabled while whiteboard is open)
  const gestureRef = useRef(executeGestureAction);
  gestureRef.current = executeGestureAction;
  const prefsGesturesRef = useRef(preferences.gestures);
  prefsGesturesRef.current = preferences.gestures;

  const swipeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, g) =>
          !whiteboardOpen && (Math.abs(g.dx) > 36 || Math.abs(g.dy) > 48),
        onPanResponderRelease: (_evt, g) => {
          if (Math.abs(g.dx) > 65 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4) {
            gestureRef.current(g.dx > 0 ? prefsGesturesRef.current.swipeRight : prefsGesturesRef.current.swipeLeft);
          } else if (Math.abs(g.dy) > 75 && Math.abs(g.dy) > Math.abs(g.dx) * 1.4) {
            gestureRef.current(g.dy < 0 ? prefsGesturesRef.current.swipeUp : prefsGesturesRef.current.swipeDown);
          }
        },
      }),
    [whiteboardOpen]
  );

  const handleWebViewMessage = useCallback(
    (msg: CardWebViewMessage) => {
      if (msg.type === 'playAudio') {
        void playSoundFile(msg.file);
      } else if (msg.type === 'typeInput') {
        setTypedAnswer(msg.value);
      } else if (msg.type === 'submitAnswer') {
        handleReveal();
      }
    },
    [playSoundFile, handleReveal]
  );

  const handleCanvasDoubleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      executeGestureAction(preferences.gestures.doubleTap);
    }
    lastTapRef.current = now;
  };

  const setFlag = async (flag: CardFlag) => {
    if (!repo || !currentItem) return;
    await repo.setCardFlag(currentItem.card.id, flag);
    setCurrentItem({ ...currentItem, card: { ...currentItem.card, flags: flag } });
    setMenuOpen(false);
    void refresh();
  };

  const isMarked = currentItem?.note.tags.includes('marked') ?? false;
  const remainingTotal = counts.newCount + counts.learnCount + counts.reviewCount;
  const sessionProgress =
    sessionReviewed + remainingTotal > 0 ? sessionReviewed / (sessionReviewed + remainingTotal) : 1;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top', 'bottom']}>
      {/* Top Reviewer Chrome */}
      <View style={styles.topBar}>
        <Pressable
          onPress={() => {
            void refresh();
            router.back();
          }}
          hitSlop={10}
          accessibilityLabel="Back to decks"
          style={({ pressed }) => [styles.toolIcon, { backgroundColor: pressed ? theme.accentSoft : theme.surface }]}
        >
          <ChevronLeft size={22} color={theme.text} />
        </Pressable>

        <View style={styles.topCenter}>
          <Text style={[styles.deckTitle, { color: theme.text }]} numberOfLines={1}>
            {deck?.name.split('::').pop() ?? 'Study'}
          </Text>

        </View>

        <View style={styles.topActions}>
          {undoCount > 0 && (
            <Pressable accessibilityLabel="Undo review" onPress={() => void handleUndo()}
              style={({ pressed }) => [styles.toolIcon, { backgroundColor: pressed ? theme.accentSoft : theme.surface }]}>
              <Undo2 size={17} color={theme.text} />
            </Pressable>
          )}
          {currentItem && (
            <>
              <Pressable
                onPress={() => setWhiteboardOpen((v) => !v)}
                accessibilityLabel="Whiteboard"
                accessibilityState={{ selected: whiteboardOpen }}
                style={({ pressed }) => [
                  styles.toolIcon,
                  { backgroundColor: pressed || whiteboardOpen ? theme.accentSoft : theme.surface },
                ]}
              >
                <PenTool size={16} color={whiteboardOpen ? theme.accent : theme.text} />
              </Pressable>
              <Pressable
                onPress={() => setMenuOpen(true)}
                accessibilityLabel="Card actions"
                style={({ pressed }) => [styles.toolIcon, { backgroundColor: pressed ? theme.accentSoft : theme.surface }]}
              >
                <MoreVertical size={17} color={theme.text} />
              </Pressable>
            </>
          )}
        </View>
      </View>

      {currentItem && (preferences.showRemainingCounts || preferences.showAnswerTimer) && (
        <View style={[styles.topCounts, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {preferences.showRemainingCounts && (
            <>
              <Text style={[styles.topCountNum, { color: theme.newBlue }]}>{counts.newCount} New</Text>
              <Text style={{ color: theme.textMuted }}>·</Text>
              <Text style={[styles.topCountNum, { color: theme.learnAmber }]}>{counts.learnCount} Learn</Text>
              <Text style={{ color: theme.textMuted }}>·</Text>
              <Text style={[styles.topCountNum, { color: theme.reviewGreen }]}>{counts.reviewCount} Due</Text>
            </>
          )}
          {preferences.showAnswerTimer && (
            <Text style={[styles.topTimer, { color: theme.textSecondary }]}>
              {preferences.showRemainingCounts ? '│ ' : ''}{formatTimer(elapsedSec)}
            </Text>
          )}
        </View>
      )}

      <View style={[styles.progressTrack, { backgroundColor: theme.surfaceMuted }]}>
        <View
          style={[
            styles.progressFill,
            { backgroundColor: !loading && !currentItem ? theme.reviewGreen : theme.accent, width: `${Math.min(100, Math.round(sessionProgress * 100))}%` },
          ]}
        />
      </View>

      {/* Flag / Mark Ribbon */}
      {currentItem && (currentItem.card.flags > 0 || isMarked) && (
        <View style={styles.statusStrip}>
          {currentItem.card.flags > 0 && (
            <View
              style={[
                styles.statusBadge,
                { backgroundColor: `${FLAG_COLORS[currentItem.card.flags].color}22` },
              ]}
            >
              <Flag size={11} color={FLAG_COLORS[currentItem.card.flags].color} />
              <Text style={[styles.statusBadgeText, { color: FLAG_COLORS[currentItem.card.flags].color }]}>
                {FLAG_COLORS[currentItem.card.flags].name}
              </Text>
            </View>
          )}
          {isMarked && (
            <View style={[styles.statusBadge, { backgroundColor: theme.learnAmberSoft }]}>
              <Star size={11} color={theme.learnAmber} />
              <Text style={[styles.statusBadgeText, { color: theme.learnAmber }]}>Marked</Text>
            </View>
          )}
        </View>
      )}

      {/* Main Card Surface OR Deck Complete */}
      {!loading && !currentItem ? (
        <ScrollView contentContainerStyle={styles.completeBox}>
          <View style={[styles.completeIcon, { backgroundColor: theme.reviewGreenSoft }]}>
            <CheckCircle2 size={44} color={theme.reviewGreen} />
          </View>
          <Text style={[styles.completeKicker, { color: theme.reviewGreen }]}>QUEUE CLEARED</Text>
          <Text style={[styles.completeTitle, { color: theme.text }]}>Session Complete</Text>
          <Text style={[styles.completeSub, { color: theme.textMuted }]}>
            {sessionReviewed > 0
              ? `You reviewed ${sessionReviewed} card${sessionReviewed === 1 ? '' : 's'} in this session.`
              : 'All due cards in this deck are finished for today.'}
          </Text>
          <View style={styles.completeActions}>
            <Pressable
              onPress={async () => {
                if (!repo) return;
                await repo.unburyDeck(numericDeckId);
                await loadNextCard();
              }}
              style={[styles.secondaryAction, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={[styles.secondaryActionText, { color: theme.text }]}>Unbury Siblings</Text>
            </Pressable>
            <Pressable
              onPress={() => router.back()}
              style={[styles.primaryAction, { backgroundColor: theme.accent }]}
            >
              <Text style={[styles.primaryActionText, { color: theme.accentText }]}>Back to Decks</Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : (
        <View style={styles.cardStage} {...swipeResponder.panHandlers}>
          <Pressable style={[styles.cardTapCatcher, { backgroundColor: theme.surface, borderColor: theme.border, shadowColor: theme.shadowColor }]} onPress={handleCanvasDoubleTap}>
            {rendered && (
              <CardWebView
                html={rendered.html}
                baseUrl={mediaDirUri}
                backgroundColor={theme.surface}
                onMessage={handleWebViewMessage}
              />
            )}
          </Pressable>

          {/* Audio Controls Bar when card has [sound:...] clips */}
          {rendered && rendered.soundFiles.length > 0 && (
            <View style={[styles.audioBar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Pressable
                onPress={() => void playSoundFile(rendered.soundFiles[0])}
                style={styles.audioPlayBtn}
              >
                <Volume2 size={16} color={theme.accent} />
                <Text style={[styles.audioLabel, { color: theme.text }]} numberOfLines={1}>
                  Replay Audio ({rendered.soundFiles.length})
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const speeds = [0.75, 1.0, 1.25, 1.5, 2.0];
                  const idx = speeds.indexOf(preferences.audioSpeed);
                  const nextSpeed = speeds[(idx + 1) % speeds.length];
                  void updatePreferences({ audioSpeed: nextSpeed });
                }}
                style={[styles.speedPill, { backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.speedText, { color: theme.accent }]}>{preferences.audioSpeed}x</Text>
              </Pressable>
            </View>
          )}

          {/* Scratchpad Whiteboard Overlay */}
          <WhiteboardOverlay
            visible={whiteboardOpen}
            theme={theme}
            onClose={() => setWhiteboardOpen(false)}
          />
        </View>
      )}

      {/* Bottom Answer Dock */}
      {currentItem && (
        <View style={[styles.dock, { borderTopColor: theme.border, backgroundColor: theme.bg }]}>
          {side === 'front' ? (
            <Pressable
              onPress={handleReveal}
              style={({ pressed }) => [
                styles.revealBtn,
                {
                  backgroundColor: theme.text,
                  opacity: pressed ? 0.85 : 1,
                  transform: [{ scale: pressed ? 0.985 : 1 }],
                },
              ]}
            >
              <Text style={[styles.revealBtnText, { color: theme.bg }]}>Show Answer</Text>
            </Pressable>
          ) : (
            <View style={styles.answerRow}>
              {(
                [
                  { rating: 1 as Rating, color: theme.againRed, bg: theme.againRedSoft },
                  { rating: 2 as Rating, color: theme.hardAmber, bg: theme.hardAmberSoft },
                  { rating: 3 as Rating, color: theme.goodGreen, bg: theme.goodGreenSoft },
                  { rating: 4 as Rating, color: theme.easyViolet, bg: theme.easyVioletSoft },
                ] as const
              ).map(({ rating, color, bg }) => {
                const opt = schedulePreview?.[rating];
                return (
                  <Pressable
                    key={rating}
                    onPress={() => void handleRate(rating)}
                    style={({ pressed }) => [
                      styles.gradeBtn,
                      {
                        backgroundColor: rating === 3 ? color : bg,
                        borderColor: `${color}45`,
                        transform: [{ scale: pressed ? 0.96 : 1 }],
                      },
                    ]}
                  >
                    {preferences.showButtonTimes && (
                      <Text
                        style={[styles.gradeIvl, { color: rating === 3 ? theme.accentText : color }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                      >
                        {opt?.intervalText ?? ''}
                      </Text>
                    )}
                    <Text style={[styles.gradeLabel, { color: rating === 3 ? theme.accentText : color }]}>{opt?.label ?? ''}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      )}

      {/* Card Action Menu Sheet */}
      <Modal visible={menuOpen} transparent animationType="slide" onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setMenuOpen(false)}>
          {currentItem && (
            <Pressable
              style={[styles.sheet, { backgroundColor: theme.surfaceElevated, borderColor: theme.borderStrong }]}
              onPress={() => {}}
            >
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={[styles.sheetHandle, { backgroundColor: theme.borderStrong }]} />

                {/* 7-Color Anki Flag Picker */}
                <Text style={[styles.sheetSection, { color: theme.textMuted }]}>FLAG CARD</Text>
                <View style={styles.flagRow}>
                  {([0, 1, 2, 3, 4, 5, 6, 7] as CardFlag[]).map((f) => (
                    <Pressable
                      key={f}
                      onPress={() => void setFlag(f)}
                      style={[
                        styles.flagChoice,
                        {
                          backgroundColor: f === 0 ? theme.surfaceMuted : `${FLAG_COLORS[f].color}25`,
                          borderColor: currentItem.card.flags === f ? theme.text : 'transparent',
                        },
                      ]}
                    >
                      {f === 0 ? (
                        <Text style={{ color: theme.textMuted, fontFamily: FONTS.mono, fontSize: 11 }}>0</Text>
                      ) : (
                        <View style={[styles.flagCircle, { backgroundColor: FLAG_COLORS[f].color }]} />
                      )}
                    </Pressable>
                  ))}
                </View>

                <Pressable
                  onPress={() => {
                    setMenuOpen(false);
                    router.push(`/editor?noteId=${currentItem.note.id}`);
                  }}
                  style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                >
                  <Edit3 size={18} color={theme.accent} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Edit Note</Text>
                </Pressable>

                <Pressable
                  onPress={async () => {
                    if (!repo) return;
                    const marked = await repo.toggleNoteMark(currentItem.note.id);
                    const nextTags = marked
                      ? [...currentItem.note.tags, 'marked']
                      : currentItem.note.tags.filter((t) => t !== 'marked');
                    setCurrentItem({ ...currentItem, note: { ...currentItem.note, tags: nextTags } });
                    setMenuOpen(false);
                  }}
                  style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                >
                  <Star size={18} color={theme.learnAmber} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>
                    {isMarked ? 'Unmark Note' : 'Mark Note'}
                  </Text>
                </Pressable>

                <Pressable onPress={() => void handleBuryCard()} style={[styles.sheetItem, { borderBottomColor: theme.border }]}>
                  <EyeOff size={18} color={theme.textSecondary} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Bury Card (Until Tomorrow)</Text>
                </Pressable>

                <Pressable onPress={() => void handleSuspendCard()} style={[styles.sheetItem, { borderBottomColor: theme.border }]}>
                  <PauseCircle size={18} color={theme.againRed} />
                  <Text style={[styles.sheetItemText, { color: theme.againRed }]}>Suspend Card</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setMenuOpen(false);
                    setInfoOpen(true);
                  }}
                  style={[styles.sheetItem, { borderBottomWidth: 0 }]}
                >
                  <Info size={18} color={theme.textSecondary} />
                  <Text style={[styles.sheetItemText, { color: theme.text }]}>Card Info & FSRS Telemetry</Text>
                </Pressable>
              </ScrollView>
            </Pressable>
          )}
        </Pressable>
      </Modal>

      <CardInfoModal visible={infoOpen} item={currentItem} onClose={() => setInfoOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  topCenter: { flex: 1, alignItems: 'flex-start', paddingHorizontal: 10 },
  deckTitle: { fontFamily: FONTS.sansBold, fontSize: 15 },
  topCounts: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap',
    alignSelf: 'center', gap: 7, paddingVertical: 5, paddingHorizontal: 13,
    marginHorizontal: 12, marginBottom: 12, borderWidth: 1, borderRadius: 18,
  },
  topCountNum: { fontFamily: FONTS.monoSemi, fontSize: 12 },
  topTimer: { fontFamily: FONTS.mono, fontSize: 11 },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  toolIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: { height: 4, marginHorizontal: 16, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: '100%' },
  statusStrip: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    paddingTop: 8,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusBadgeText: { fontFamily: FONTS.sansBold, fontSize: 11 },
  cardStage: { flex: 1, position: 'relative', margin: 14, gap: 10 },
  cardTapCatcher: {
    flex: 1, borderRadius: 22, borderWidth: 1, overflow: 'hidden',
    shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 3 },
  },
  audioBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 14,
    borderWidth: 1,
  },
  audioPlayBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  audioLabel: { fontFamily: FONTS.sansSemi, fontSize: 13 },
  speedPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8 },
  speedText: { fontFamily: FONTS.monoSemi, fontSize: 12 },
  dock: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  revealBtn: {
    minHeight: 64,
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 16,
    alignItems: 'center',
  },
  revealBtnText: { fontFamily: FONTS.sansBold, fontSize: 16, letterSpacing: 0.2 },
  answerRow: { flexDirection: 'row', gap: 8 },
  gradeBtn: {
    minHeight: 64,
    flex: 1,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  gradeIvl: { fontFamily: FONTS.monoSemi, fontSize: 13 },
  gradeLabel: { fontFamily: FONTS.sansBold, fontSize: 14 },
  completeBox: {
    flexGrow: 1,
    paddingVertical: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  completeIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  completeKicker: { fontFamily: FONTS.monoSemi, fontSize: 11, letterSpacing: 1.8, marginBottom: 8 },
  completeTitle: { fontFamily: FONTS.serif, fontSize: 40, textAlign: 'center' },
  completeSub: {
    fontFamily: FONTS.sans,
    fontSize: 15,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 22,
  },
  completeActions: { flexDirection: 'column-reverse', width: '100%', maxWidth: 310, gap: 10, marginTop: 28 },
  secondaryAction: {
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
  },
  secondaryActionText: { fontFamily: FONTS.sansSemi, fontSize: 14 },
  primaryAction: {
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingVertical: 13,
    borderRadius: 14,
  },
  primaryActionText: { fontFamily: FONTS.sansBold, fontSize: 14 },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '95%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 34,
  },
  sheetHandle: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 14 },
  sheetSection: { fontFamily: FONTS.sansBold, fontSize: 11, letterSpacing: 1, marginBottom: 10 },
  flagRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  flagChoice: {
    flex: 1,
    maxWidth: 36,
    marginHorizontal: 1,
    height: 36,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flagCircle: { width: 14, height: 14, borderRadius: 7 },
  sheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetItemText: { flexShrink: 1, fontFamily: FONTS.sansSemi, fontSize: 15 },
});
