import * as DocumentPicker from 'expo-document-picker';
import * as Linking from 'expo-linking';
import * as Sharing from 'expo-sharing';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import { showAlert } from '@/components/AppAlert';
import { exportApkgBuffer, importApkgBuffer, restoreBackupBuffer, type ApkgImportResult } from '@/core/apkg/codec';
import { openPlatformCollectionDriver } from '@/core/database/driver';
import { AnkiRepository } from '@/core/database/repository';
import { DEFAULT_PREFERENCES } from '@/core/database/schema';
import {
  createPlatformMediaCallbacks,
  deleteSecureValue,
  getMediaDirectoryUri,
  readAutoBackup,
  saveAutoBackup,
} from '@/core/storage/mediaAndBackups';
import type { AppPreferences, DeckTreeNode, StudyStats } from '@/core/types';
import { resolveTheme, type ThemePalette } from '@/theme/tokens';

interface CollectionContextValue {
  ready: boolean;
  initError: string | null;
  retryInit: () => void;
  repo: AnkiRepository | null;
  theme: ThemePalette;
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
  deckTree: DeckTreeNode[];
  stats: StudyStats | null;
  revision: number;
  refresh: () => Promise<void>;
  mediaDirUri: string;
  importApkgFromPicker: (preserveScheduling?: boolean) => Promise<ApkgImportResult | null>;
  importApkgFromUri: (uri: string, preserveScheduling?: boolean) => Promise<ApkgImportResult | null>;
  exportDeckApkg: (deckId?: number, deckName?: string, includeScheduling?: boolean) => Promise<void>;
  restoreBackup: (name: string) => Promise<void>;
}

const CollectionContext = createContext<CollectionContextValue | null>(null);

export function CollectionProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [initAttempt, setInitAttempt] = useState(0);
  const [repo, setRepo] = useState<AnkiRepository | null>(null);
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [deckTree, setDeckTree] = useState<DeckTreeNode[]>([]);
  const [stats, setStats] = useState<StudyStats | null>(null);
  const [revision, setRevision] = useState(0);
  const [mediaDirUri, setMediaDirUri] = useState('');

  const repoRef = useRef<AnkiRepository | null>(null);
  const prefsRef = useRef<AppPreferences>(DEFAULT_PREFERENCES);

  const theme = useMemo(
    () => resolveTheme(preferences.themeMode, systemScheme),
    [preferences.themeMode, systemScheme]
  );

  const refreshRepoData = useCallback(async (targetRepo: AnkiRepository) => {
    const [tree, nextStats] = await Promise.all([
      targetRepo.getDeckTree(),
      targetRepo.getStudyStats(),
    ]);
    setDeckTree(tree);
    setStats(nextStats);
    setRevision((r) => r + 1);
  }, []);

  const refresh = useCallback(async () => {
    if (!repoRef.current) return;
    await refreshRepoData(repoRef.current);
  }, [refreshRepoData]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const driver = await openPlatformCollectionDriver();

        const instance = new AnkiRepository(driver);
        await instance.init();
        const prefs = await instance.getPreferences();
        const mediaUri = await getMediaDirectoryUri();
        // Versions before 1.0.2 could sync, and left their sign-in key on the device.
        await Promise.all(['sync_host_key', 'sync_endpoint'].map(deleteSecureValue));

        if (!mounted) return;
        repoRef.current = instance;
        setRepo(instance);
        prefsRef.current = prefs;
        setPreferences(prefs);
        setMediaDirUri(mediaUri);
        await refreshRepoData(instance);
        setReady(true);
      } catch (err) {
        console.error('Failed to initialize Kardo collection:', err);
        if (mounted) setInitError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      mounted = false;
    };
  }, [refreshRepoData, initAttempt]);

  const retryInit = useCallback(() => {
    setInitError(null);
    setInitAttempt((n) => n + 1);
  }, []);

  const updatePreferences = useCallback(async (patch: Partial<AppPreferences>) => {
    const merged: AppPreferences = {
      ...prefsRef.current,
      ...patch,
      gestures: { ...prefsRef.current.gestures, ...(patch.gestures ?? {}) },
    };
    prefsRef.current = merged;
    setPreferences(merged);
    if (repoRef.current) {
      await repoRef.current.savePreferences(merged);
    }
  }, []);

  const importApkgFromUri = useCallback(
    async (uri: string, preserveScheduling = false): Promise<ApkgImportResult | null> => {
      if (!repoRef.current) return null;
      try {
        let bytes: Uint8Array;
        if (Platform.OS === 'web') {
          const resp = await fetch(uri);
          bytes = new Uint8Array(await resp.arrayBuffer());
        } else {
          const { File } = await import('expo-file-system');
          const file = new File(uri);
          bytes = await file.bytes();
        }

        const result = await importApkgBuffer(repoRef.current, bytes, {
          preserveScheduling,
          mediaCallbacks: createPlatformMediaCallbacks(),
        });
        await refreshRepoData(repoRef.current);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to import package';
        showAlert('Import Failed', msg);
        return null;
      }
    },
    [refreshRepoData]
  );

  // Listen for iOS "Open in Kardo" .apkg / .colpkg document intents
  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const handleUrl = async (url: string | null) => {
      if (!url) return;
      if (/\.(apkg|colpkg)$/i.test(url)) {
        const isColpkg = /\.colpkg$/i.test(url);
        const res = await importApkgFromUri(url, isColpkg);
        if (res) {
          showAlert(
            'Deck Imported',
            `Added ${res.notesImported} notes (${res.cardsImported} cards) and ${res.mediaFilesImported} media files.`
          );
        }
      }
    };

    Linking.getInitialURL().then(handleUrl).catch(() => {});
    const sub = Linking.addEventListener('url', (event) => {
      void handleUrl(event.url);
    });
    return () => sub.remove();
  }, [ready, importApkgFromUri]);

  const importApkgFromPicker = useCallback(
    async (preserveScheduling = false): Promise<ApkgImportResult | null> => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets?.[0]) return null;
      const asset = picked.assets[0];
      const isColpkg = /\.colpkg$/i.test(asset.name ?? asset.uri);
      return await importApkgFromUri(asset.uri, preserveScheduling || isColpkg);
    },
    [importApkgFromUri]
  );

  const exportDeckApkg = useCallback(
    async (deckId?: number, deckName?: string, includeScheduling = true) => {
      if (!repoRef.current) return;
      try {
        const bytes = await exportApkgBuffer(repoRef.current, {
          deckId,
          includeScheduling,
          mediaCallbacks: createPlatformMediaCallbacks(),
        });
        const ext = typeof deckId === 'number' ? 'apkg' : 'colpkg';
        const safeName = (deckName || 'kardo-collection').replace(/[\\/:*?"<>|\s]+/g, '_');
        const filename = `${safeName}.${ext}`;

        if (Platform.OS === 'web') {
          const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          a.click();
          // Safari reads the blob after click() returns.
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
          return;
        }

        const { File, Paths } = await import('expo-file-system');
        const outFile = new File(Paths.cache, filename);
        outFile.write(bytes);
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(outFile.uri, {
            mimeType: 'application/octet-stream',
            dialogTitle: `Share ${filename}`,
          });
        } else {
          showAlert('Exported', `Saved ${filename} to app storage.`);
        }
      } catch (err) {
        showAlert('Export Failed', err instanceof Error ? err.message : 'Unable to export deck');
      }
    },
    []
  );

  const restoreBackup = useCallback(
    async (name: string) => {
      if (!repoRef.current) return;
      try {
        await saveAutoBackup(
          await exportApkgBuffer(repoRef.current, { mediaCallbacks: createPlatformMediaCallbacks() }),
          'prerestore'
        );
        await restoreBackupBuffer(repoRef.current, await readAutoBackup(name), createPlatformMediaCallbacks());
        await refreshRepoData(repoRef.current);
        showAlert('Backup restored', 'The collection you had before was saved as a new backup.');
      } catch (err) {
        showAlert('Restore failed', err instanceof Error ? err.message : 'Unable to read this backup');
      }
    },
    [refreshRepoData]
  );

  const value = useMemo<CollectionContextValue>(
    () => ({
      ready,
      initError,
      retryInit,
      repo,
      theme,
      preferences,
      updatePreferences,
      deckTree,
      stats,
      revision,
      refresh,
      mediaDirUri,
      importApkgFromPicker,
      importApkgFromUri,
      exportDeckApkg,
      restoreBackup,
    }),
    [
      ready,
      initError,
      retryInit,
      repo,
      theme,
      preferences,
      updatePreferences,
      deckTree,
      stats,
      revision,
      refresh,
      mediaDirUri,
      importApkgFromPicker,
      importApkgFromUri,
      exportDeckApkg,
      restoreBackup,
    ]
  );

  return <CollectionContext.Provider value={value}>{children}</CollectionContext.Provider>;
}

export function useCollection(): CollectionContextValue {
  const ctx = useContext(CollectionContext);
  if (!ctx) throw new Error('useCollection must be used inside CollectionProvider');
  return ctx;
}
