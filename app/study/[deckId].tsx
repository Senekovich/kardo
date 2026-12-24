import * as Haptics from 'expo-haptics';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import CircleSlash from 'lucide-react-native/icons/circle-slash';
import Edit3 from 'lucide-react-native/icons/pen-line';
import EyeOff from 'lucide-react-native/icons/eye-off';
import Flag from 'lucide-react-native/icons/flag';
import Info from 'lucide-react-native/icons/info';
import MoreVertical from 'lucide-react-native/icons/ellipsis-vertical';
import PauseCircle from 'lucide-react-native/icons/circle-pause';
import PenTool from 'lucide-react-native/icons/pen-tool';
import Star from 'lucide-react-native/icons/star';
import Undo2 from 'lucide-react-native/icons/undo-2';
import Volume2 from 'lucide-react-native/icons/volume-2';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { CardInfoModal } from '@/components/CardInfoModal';
import { CardWebView, type CardWebViewMessage } from '@/components/CardWebView';
import { Button, IconButton, Sheet, SheetAction } from '@/components/ui';
import { useCardAudio } from '@/components/useCardAudio';
import { WhiteboardOverlay } from '@/components/WhiteboardOverlay';
import { renderCard } from '@/core/renderer/cardRenderer';
import { UndoStack } from '@/core/scheduler/scheduler';
import { resolvePlatformMediaUri } from '@/core/storage/mediaAndBackups';
import type { CardFlag, CardWithNote, GestureAction, Rating, SchedulePreview, StudyCounts } from '@/core/types';
import { useCollection } from '@/state/CollectionContext';
import { FLAG_COLORS, FONTS } from '@/theme/tokens';

const AUDIO_SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];

interface GradeButtonsProps {
  preview: SchedulePreview | null;
  showIntervals: boolean;
  onRate: (rating: Rating) => void;
}

function GradeButtons({ preview, showIntervals, onRate }: GradeButtonsProps) {
  const { theme } = useCollection();
  const grades = [
    { rating: 1, color: theme.againRed, background: theme.againRedSoft },
    { rating: 2, color: theme.hardAmber, background: theme.hardAmberSoft },
    { rating: 3, color: theme.accentText, background: theme.goodGreen },
    { rating: 4, color: theme.easyViolet, background: theme.easyVioletSoft },
  ] as const;

  return grades.map(({ rating, color, background }) => (
    <Pressable
      key={rating}
      accessibilityRole="button"
      onPress={() => onRate(rating)}
      style={({ pressed }) => [styles.grade, { backgroundColor: background, opacity: pressed ? 0.7 : 1 }]}
    >
      <Text style={[styles.gradeLabel, { color }]}>{preview?.[rating].label}</Text>
      {showIntervals && (
        <Text style={[styles.gradeInterval, { color }]} numberOfLines={1}>
          {preview?.[rating].intervalText}
        </Text>
      )}
    </Pressable>
  ));
}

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
  const [shownAt, setShownAt] = useState(() => Date.now());
  const [elapsedSec, setElapsedSec] = useState(0);
  const [sessionReviewed, setSessionReviewed] = useState(0);
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const undoStackRef = useRef(new UndoStack(50));
  const busyRef = useRef(false);
  const currentItemRef = useRef(currentItem);
  useEffect(() => {
    currentItemRef.current = currentItem;
  }, [currentItem]);

  const { play, stop } = useCardAudio(mediaDirUri, preferences.audioSpeed);

  const loadNextCard = useCallback(async () => {
    if (!repo) return;
    const [nextCard, nextCounts] = await Promise.all([
      repo.getNextStudyCard(numericDeckId),
      repo.getDeckCounts(numericDeckId),
    ]);
    setCurrentItem(nextCard);
    setCounts(nextCounts);
    setSide('front');
    setTypedAnswer('');
    setElapsedSec(0);
    setShownAt(Date.now());
    setLoading(false);
  }, [repo, numericDeckId]);

  useEffect(() => {
    void (async () => loadNextCard())();
  }, [loadNextCard]);

  // The note may have been edited or deleted on the editor screen.
  useFocusEffect(
    useCallback(() => {
      const item = currentItemRef.current;
      if (!repo || !item) return;
      void repo.getCardWithNote(item.card.id).then((fresh) => {
        if (fresh) setCurrentItem(fresh);
        else void loadNextCard();
      });
    }, [repo, loadNextCard])
  );

  useEffect(() => {
    if (!currentItem || !preferences.showAnswerTimer) return;
    const interval = setInterval(() => setElapsedSec(Math.floor((Date.now() - shownAt) / 1000)), 1000);
    return () => clearInterval(interval);
  }, [currentItem, shownAt, preferences.showAnswerTimer]);

  const schedulePreview = useMemo(
    () => (currentItem && repo ? repo.previewAnswers(currentItem.card) : null),
    [currentItem, repo]
  );

  // Passing the text while it is being typed would reload the card on every key press.
  const submittedAnswer = side === 'back' ? typedAnswer : '';

  const rendered = useMemo(() => {
    if (!currentItem) return null;
    return renderCard({
      card: currentItem.card,
      note: currentItem.note,
      noteType: currentItem.noteType,
      deck: currentItem.deck,
      side,
      typedAnswer: submittedAnswer,
      isDark: theme.isDark,
      isOled: theme.isOled,
      fontScale: preferences.cardFontScale,
      resolveMediaUri: (filename) => resolvePlatformMediaUri(filename, mediaDirUri),
    });
  }, [currentItem, side, submittedAnswer, theme.isDark, theme.isOled, preferences.cardFontScale, mediaDirUri]);

  const playedSideRef = useRef('');
  useEffect(() => {
    const shownSide = `${shownAt}-${side}`;
    if (!rendered || playedSideRef.current === shownSide) return;
    playedSideRef.current = shownSide;
    if (preferences.autoplayAudio) void play(rendered.autoplayFiles);
    else stop();
  }, [rendered, shownAt, side, preferences.autoplayAudio, play, stop]);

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

  /** Runs one change at a time, so a double tap cannot answer the same card twice. */
  const changeCard = async (change: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await change();
      await loadNextCard();
      void refresh();
    } finally {
      busyRef.current = false;
    }
  };

  const handleReveal = () => {
    if (side === 'back') return;
    fireHaptic('light');
    setSide('back');
  };

  const handleRate = async (rating: Rating) => {
    if (!repo || !currentItem) return;
    await changeCard(async () => {
      fireHaptic(rating === 1 ? 'warning' : rating === 4 ? 'success' : 'medium');
      const result = await repo.commitAnswer({
        card: currentItem.card,
        rating,
        answerDurationMs: Date.now() - shownAt,
      });
      undoStackRef.current.push(result.undo);
      setUndoCount(undoStackRef.current.size);
      setSessionReviewed((n) => n + 1);
      if (result.isLeech) {
        const suspended = repo.getDeckConfigForDeck(currentItem.card.odid || currentItem.card.did).lapse.leechAction === 0;
        showAlert(
          'This card keeps slipping',
          `It was tagged "leech"${suspended ? ' and suspended' : ''}. Rewriting it or splitting it up usually helps.`
        );
      }
    });
  };

  const handleUndo = async () => {
    if (!repo || undoStackRef.current.size === 0) return;
    await changeCard(async () => {
      const record = undoStackRef.current.pop();
      if (!record) return;
      fireHaptic('light');
      await repo.undoAnswer(record);
      setUndoCount(undoStackRef.current.size);
      setSessionReviewed((n) => Math.max(0, n - 1));
    });
  };

  const handleBuryCard = async () => {
    if (!repo || !currentItem) return;
    setMenuOpen(false);
    await changeCard(() => repo.buryCard(currentItem.card.id));
  };

  const handleSuspendCard = async () => {
    if (!repo || !currentItem) return;
    setMenuOpen(false);
    await changeCard(() => repo.suspendCards([currentItem.card.id], true));
  };

  const setFlag = async (flag: CardFlag) => {
    if (!repo || !currentItem) return;
    setMenuOpen(false);
    await repo.setCardFlag(currentItem.card.id, flag);
    setCurrentItem({ ...currentItem, card: { ...currentItem.card, flags: flag } });
    void refresh();
  };

  const isMarked = currentItem?.note.tags.includes('marked') ?? false;

  const toggleMark = async () => {
    if (!repo || !currentItem) return;
    setMenuOpen(false);
    await repo.toggleNoteMark(currentItem.note.id);
    setCurrentItem(await repo.getCardWithNote(currentItem.card.id));
    void refresh();
  };

  const executeGestureAction = (action: GestureAction) => {
    switch (action) {
      case 'none':
        return;
      case 'flip_or_good':
      case 'good':
        if (side === 'front') handleReveal();
        else void handleRate(3);
        return;
      case 'again':
        if (side === 'back') void handleRate(1);
        return;
      case 'hard':
        if (side === 'back') void handleRate(2);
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
        if (rendered) void play(rendered.soundFiles);
        return;
      case 'flag_red':
        void setFlag(currentItem?.card.flags === 1 ? 0 : 1);
        return;
    }
  };

  const handleCardMessage = (msg: CardWebViewMessage) => {
    if (msg.type === 'playAudio') void play([msg.file]);
    else if (msg.type === 'typeInput') setTypedAnswer(msg.value);
    else if (msg.type === 'submitAnswer') handleReveal();
    else if (msg.type === 'gesture') executeGestureAction(preferences.gestures[msg.gesture]);
  };

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const remaining = counts.newCount + counts.learnCount + counts.reviewCount;
  const progress = sessionReviewed + remaining > 0 ? sessionReviewed / (sessionReviewed + remaining) : 1;
  const finished = !loading && !currentItem;
  const timer = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, '0')}`;
  const flag = currentItem ? FLAG_COLORS[currentItem.card.flags] : FLAG_COLORS[0];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <IconButton icon={ChevronLeft} label="Back to decks" onPress={leave} />
        <View style={styles.topCenter}>
          <View style={styles.titleRow}>
            <Text style={[styles.deckTitle, { color: theme.text }]} numberOfLines={1}>
              {deck?.name.split('::').pop() ?? 'Study'}
            </Text>
            {currentItem && currentItem.card.flags > 0 && (
              <Flag accessibilityLabel={`${flag.name} flag`} size={14} color={flag.color} fill={flag.color} />
            )}
            {isMarked && (
              <Star accessibilityLabel="Marked" size={14} color={theme.learnAmber} fill={theme.learnAmber} />
            )}
          </View>
          {currentItem && (preferences.showRemainingCounts || preferences.showAnswerTimer) && (
            <View style={styles.counts}>
              {preferences.showRemainingCounts && (
                <>
                  <Text style={[styles.countText, { color: theme.newBlue }]}>{counts.newCount} new</Text>
                  <Text style={[styles.countText, { color: theme.learnAmber }]}>{counts.learnCount} learning</Text>
                  <Text style={[styles.countText, { color: theme.reviewGreen }]}>{counts.reviewCount} due</Text>
                </>
              )}
              {preferences.showAnswerTimer && (
                <Text style={[styles.countText, { color: theme.textMuted }]}>{timer}</Text>
              )}
            </View>
          )}
        </View>
        {undoCount > 0 && <IconButton icon={Undo2} label="Undo last answer" onPress={() => void handleUndo()} />}
        {currentItem && (
          <>
            <IconButton
              icon={PenTool}
              label="Whiteboard"
              selected={whiteboardOpen}
              onPress={() => setWhiteboardOpen((v) => !v)}
            />
            <IconButton icon={MoreVertical} label="Card actions" onPress={() => setMenuOpen(true)} />
          </>
        )}
      </View>

      <View style={[styles.progressTrack, { backgroundColor: theme.surfaceMuted }]}>
        <View
          style={{
            height: '100%',
            width: `${Math.round(progress * 100)}%`,
            backgroundColor: finished ? theme.reviewGreen : theme.accent,
          }}
        />
      </View>

      {finished ? (
        <ScrollView contentContainerStyle={styles.complete}>
          <Text style={[styles.completeTitle, { color: theme.text }]}>
            {sessionReviewed > 0 ? 'Well done' : 'Nothing due here'}
          </Text>
          <Text style={[styles.completeText, { color: theme.textSecondary }]}>
            {sessionReviewed > 0
              ? `You answered ${sessionReviewed} ${sessionReviewed === 1 ? 'card' : 'cards'}. This deck is finished for today.`
              : 'There are no more cards to study in this deck today.'}
          </Text>
          <View style={styles.completeActions}>
            <Button label="Back to decks" onPress={leave} />
            <Button
              kind="secondary"
              label="Unbury cards"
              onPress={() => void changeCard(async () => repo?.unburyDeck(numericDeckId))}
            />
          </View>
        </ScrollView>
      ) : (
        <View style={styles.cardStage}>
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            {rendered && (
              <CardWebView
                html={rendered.html}
                baseUrl={mediaDirUri}
                backgroundColor={theme.surface}
                onMessage={handleCardMessage}
              />
            )}
          </View>

          {rendered && rendered.soundFiles.length > 0 && (
            <View style={styles.audioBar}>
              <Button
                grow
                kind="secondary"
                icon={Volume2}
                label="Replay audio"
                onPress={() => void play(rendered.soundFiles)}
              />
              <Button
                kind="secondary"
                label={`${preferences.audioSpeed}x`}
                onPress={() => {
                  const next = (AUDIO_SPEEDS.indexOf(preferences.audioSpeed) + 1) % AUDIO_SPEEDS.length;
                  void updatePreferences({ audioSpeed: AUDIO_SPEEDS[next] });
                }}
              />
            </View>
          )}

          <WhiteboardOverlay
            key={shownAt}
            visible={whiteboardOpen}
            theme={theme}
            onClose={() => setWhiteboardOpen(false)}
          />
        </View>
      )}

      {currentItem && (
        <View style={styles.dock}>
          {side === 'front' ? (
            <Pressable
              accessibilityRole="button"
              onPress={handleReveal}
              style={({ pressed }) => [styles.reveal, { backgroundColor: theme.text, opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={[styles.revealText, { color: theme.bg }]}>Show answer</Text>
            </Pressable>
          ) : (
            <GradeButtons
              preview={schedulePreview}
              showIntervals={preferences.showButtonTimes}
              onRate={(rating) => void handleRate(rating)}
            />
          )}
        </View>
      )}

      <Sheet visible={menuOpen} title="Card actions" onClose={() => setMenuOpen(false)}>
        <View style={styles.flags}>
          {([0, 1, 2, 3, 4, 5, 6, 7] as CardFlag[]).map((f) => (
            <Pressable
              key={f}
              accessibilityRole="button"
              accessibilityLabel={f === 0 ? 'No flag' : `${FLAG_COLORS[f].name} flag`}
              accessibilityState={{ selected: currentItem?.card.flags === f }}
              onPress={() => void setFlag(f)}
              style={[
                styles.flagChoice,
                currentItem?.card.flags === f && { backgroundColor: theme.surfaceMuted, borderColor: theme.text },
              ]}
            >
              {f === 0 ? (
                <CircleSlash size={20} color={theme.textMuted} />
              ) : (
                <Flag size={20} color={FLAG_COLORS[f].color} fill={FLAG_COLORS[f].color} />
              )}
            </Pressable>
          ))}
        </View>
        <SheetAction
          icon={Edit3}
          label="Edit note"
          onPress={() => {
            setMenuOpen(false);
            router.push(`/editor?noteId=${currentItem?.note.id}`);
          }}
        />
        <SheetAction icon={Star} label={isMarked ? 'Unmark note' : 'Mark note'} onPress={() => void toggleMark()} />
        <SheetAction
          icon={Info}
          label="Card info"
          onPress={() => {
            setMenuOpen(false);
            setInfoOpen(true);
          }}
        />
        <SheetAction icon={EyeOff} label="Bury until tomorrow" onPress={() => void handleBuryCard()} />
        <SheetAction danger icon={PauseCircle} label="Suspend card" onPress={() => void handleSuspendCard()} />
      </Sheet>

      <CardInfoModal visible={infoOpen} item={currentItem} onClose={() => setInfoOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: { flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingHorizontal: 8 },
  topCenter: { flex: 1, paddingHorizontal: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  deckTitle: { flexShrink: 1, fontFamily: FONTS.sansBold, fontSize: 16 },
  counts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10 },
  countText: { fontFamily: FONTS.sansSemi, fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
  progressTrack: { height: 3, marginHorizontal: 16, borderRadius: 2, overflow: 'hidden' },
  cardStage: { flex: 1, marginHorizontal: 16, marginTop: 14, gap: 10 },
  card: { flex: 1, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  audioBar: { flexDirection: 'row', gap: 8 },
  dock: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 14 },
  reveal: { flex: 1, minHeight: 60, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  revealText: { fontFamily: FONTS.sansBold, fontSize: 16 },
  grade: { flex: 1, minHeight: 60, borderRadius: 14, alignItems: 'center', justifyContent: 'center', gap: 1 },
  gradeLabel: { fontFamily: FONTS.sansBold, fontSize: 15 },
  gradeInterval: { fontFamily: FONTS.sansSemi, fontSize: 13, fontVariant: ['tabular-nums'] },
  complete: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 32, paddingVertical: 24 },
  completeTitle: { fontFamily: FONTS.serif, fontSize: 44, lineHeight: 50, letterSpacing: -0.6 },
  completeText: { fontFamily: FONTS.sans, fontSize: 16, lineHeight: 24, marginTop: 10, maxWidth: 420 },
  completeActions: { gap: 10, marginTop: 28 },
  flags: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 8 },
  flagChoice: {
    width: 42,
    height: 44,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
