import type { AudioPlayer } from 'expo-audio';
import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { readMediaFile, resolvePlatformMediaUri } from '@/core/storage/mediaAndBackups';
import { guessMimeType } from '@/core/storage/webIndexedDb';

export function useCardAudio(mediaDirUri: string, speed: number) {
  const stopRef = useRef<(() => void) | null>(null);
  const runRef = useRef(0);

  const stop = useCallback(() => {
    runRef.current++;
    stopRef.current?.();
    stopRef.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const play = useCallback(
    async (files: string[]) => {
      stop();
      const run = runRef.current;

      const playFrom = async (index: number): Promise<void> => {
        const file = files[index];
        if (!file) return;
        const next = () => {
          if (runRef.current === run) playFrom(index + 1).catch(() => {});
        };

        if (Platform.OS === 'web') {
          let src = resolvePlatformMediaUri(file, mediaDirUri);
          if (src === file) {
            const bytes = await readMediaFile(file);
            if (!bytes) return next();
            src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: guessMimeType(file) }));
          }
          if (runRef.current !== run) return;
          const audio = new Audio(src);
          audio.playbackRate = speed;
          audio.onended = next;
          stopRef.current = () => audio.pause();
          await audio.play();
          return;
        }

        const { createAudioPlayer } = await import('expo-audio');
        if (runRef.current !== run) return;
        const player: AudioPlayer = createAudioPlayer({ uri: resolvePlatformMediaUri(file, mediaDirUri) });
        stopRef.current = () => player.remove();
        player.addListener('playbackStatusUpdate', (status) => {
          if (!status.didJustFinish) return;
          player.remove();
          stopRef.current = null;
          next();
        });
        player.setPlaybackRate(speed);
        player.play();
      };

      try {
        await playFrom(0);
      } catch {
        // Browsers reject autoplay before the first tap, and decks can reference missing clips.
      }
    },
    [mediaDirUri, speed, stop]
  );

  return { play, stop };
}
