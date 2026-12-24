import Download from 'lucide-react-native/icons/download';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { showAlert } from '@/components/AppAlert';
import { useCollection } from '@/state/CollectionContext';
import { showImportResult } from '@/state/useImportPackage';
import { FONTS } from '@/theme/tokens';

const DECK_FILE = /\.(apkg|colpkg)$/i;

/** Phones cannot drag files onto a page, so only devices with a mouse are told about it. */
export const CAN_DROP_FILES = Platform.OS === 'web' && window.matchMedia('(hover: hover)').matches;

/** Web only: deck files dropped anywhere on the page are imported. */
export function DropImport() {
  const { ready, theme, importApkgFromUri } = useCollection();
  const [phase, setPhase] = useState<'idle' | 'dragging' | 'importing'>('idle');
  const importing = useRef(false);

  useEffect(() => {
    if (!ready) return;

    const importDecks = async (decks: File[]) => {
      importing.current = true;
      setPhase('importing');
      // The import blocks the main thread, so let the browser paint the message first.
      await new Promise((resolve) => setTimeout(resolve, 50));
      const results = [];
      for (const deck of decks) {
        const url = URL.createObjectURL(deck);
        const res = await importApkgFromUri(url, /\.colpkg$/i.test(deck.name));
        URL.revokeObjectURL(url);
        if (res) results.push(res);
      }
      importing.current = false;
      setPhase('idle');
      if (results.length > 0) showImportResult(results);
    };

    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (!importing.current) setPhase('dragging');
    };
    const onDragLeave = (event: DragEvent) => {
      // Only leaving the window has no related target.
      if (!event.relatedTarget && !importing.current) setPhase('idle');
    };
    const onDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (importing.current) return;
      const decks = Array.from(event.dataTransfer.files).filter((file) => DECK_FILE.test(file.name));
      if (decks.length > 0) {
        void importDecks(decks);
      } else {
        setPhase('idle');
        showAlert('Not an Anki deck', 'Drop a file that ends in .apkg or .colpkg.');
      }
    };

    window.addEventListener('dragenter', onDragOver);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragOver);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [ready, importApkgFromUri]);

  if (phase === 'idle') return null;

  return (
    // Covering the page also keeps the drop away from the card, which is a separate document.
    <View accessibilityLiveRegion="polite" style={[styles.cover, { backgroundColor: theme.bg }]}>
      {phase === 'importing' ? (
        <ActivityIndicator size="small" color={theme.accent} />
      ) : (
        <Download size={32} color={theme.accent} />
      )}
      <Text style={[styles.title, { color: theme.text }]}>
        {phase === 'importing' ? 'Importing...' : 'Drop to import'}
      </Text>
      {phase === 'dragging' && (
        <Text style={[styles.hint, { color: theme.textSecondary }]}>Anki decks, .apkg or .colpkg</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 32,
    opacity: 0.96,
  },
  title: { fontFamily: FONTS.serif, fontSize: 34 },
  hint: { fontFamily: FONTS.sans, fontSize: 15 },
});
