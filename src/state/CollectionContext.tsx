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
  getSecureValue,
  readAutoBackup,
  saveAutoBackup,
  saveSecureValue,
} from '@/core/storage/mediaAndBackups';
import {
  AnkiSyncClient,
  type SyncAuth,
  type SyncProgressEvent,
  type SyncResult,
} from '@/core/sync/ankiSyncClient';
import type { AppPreferences, DeckTreeNode, StudyStats } from '@/core/types';
import { resolveTheme, type ThemePalette } from '@/theme/tokens';

const SECURE_HOST_KEY = 'sync_host_key';
const SECURE_ENDPOINT = 'sync_endpoint';
export const WEB_SYNC_BLOCKED =
  'The browser could not reach this server. AnkiWeb does not accept connections from web apps, so syncing with it needs the installed iPhone app. You can still move decks with .apkg and .colpkg files.';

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
  isSyncing: boolean;
  syncProgress: SyncProgressEvent | null;
  isSyncLoggedIn: boolean;
  loginSync: (serverUrl: string, username: string, password: string) => Promise<void>;
  logoutSync: () => Promise<void>;
  triggerSync: (forceDirection?: 'upload' | 'download') => Promise<SyncResult | null>;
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
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgressEvent | null>(null);
  const [isSyncLoggedIn, setIsSyncLoggedIn] = useState(false);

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
        const savedKey = await getSecureValue(SECURE_HOST_KEY);

        if (!mounted) return;
        repoRef.current = instance;
        setRepo(instance);
        prefsRef.current = prefs;
        setPreferences(prefs);
        setMediaDirUri(mediaUri);
        setIsSyncLoggedIn(Boolean(savedKey));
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
      sync: { ...prefsRef.current.sync, ...(patch.sync ?? {}) },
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

  const loginSync = useCallback(
    async (serverUrl: string, username: string, password: string) => {
      const client = new AnkiSyncClient();
      const auth = await client.login(serverUrl, username, password);
      await saveSecureValue(SECURE_HOST_KEY, auth.hostKey);
      await saveSecureValue(SECURE_ENDPOINT, auth.endpoint || auth.serverUrl);
      await updatePreferences({
        sync: {
          ...prefsRef.current.sync,
          serverUrl: auth.serverUrl,
          username: auth.username ?? username,
        },
      });
      setIsSyncLoggedIn(true);
    },
    [updatePreferences]
  );

  const logoutSync = useCallback(async () => {
    await deleteSecureValue(SECURE_HOST_KEY);
    await deleteSecureValue(SECURE_ENDPOINT);
    setIsSyncLoggedIn(false);
    await updatePreferences({
      sync: { ...prefsRef.current.sync, username: '', lastSyncAt: 0 },
    });
  }, [updatePreferences]);

  const triggerSync = useCallback(
    async (forceDirection?: 'upload' | 'download'): Promise<SyncResult | null> => {
      if (!repoRef.current || isSyncing) return null;
      const hostKey = await getSecureValue(SECURE_HOST_KEY);
      if (!hostKey) {
        showAlert('Sync Not Configured', 'Sign in to AnkiWeb or your self-hosted sync server in Settings first.');
        return null;
      }
      const endpoint = (await getSecureValue(SECURE_ENDPOINT)) || prefsRef.current.sync.serverUrl;
      const auth: SyncAuth = {
        serverUrl: prefsRef.current.sync.serverUrl,
        endpoint,
        hostKey,
        username: prefsRef.current.sync.username,
      };

      setIsSyncing(true);
      setSyncProgress({ stage: 'connecting', message: 'Connecting...', percent: 5 });
      try {
        const client = new AnkiSyncClient();
        const result = await client.sync(repoRef.current, auth, {
          forceDirection,
          syncMedia: prefsRef.current.sync.syncMedia,
          mediaCallbacks: createPlatformMediaCallbacks(),
          onBackupBeforeFullSync: async (bytes) => {
            await saveAutoBackup(bytes, 'presync');
          },
          onProgress: (ev) => setSyncProgress(ev),
        });

        if (result.status === 'success') {
          await updatePreferences({
            sync: { ...prefsRef.current.sync, lastSyncAt: Date.now() },
          });
          await refreshRepoData(repoRef.current);
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to sync right now.';
        // Browsers report a server without CORS headers, such as AnkiWeb, as a plain TypeError.
        const blocked = Platform.OS === 'web' && err instanceof TypeError;
        showAlert('Sync failed', blocked ? WEB_SYNC_BLOCKED : message);
        return null;
      } finally {
        setIsSyncing(false);
        setTimeout(() => setSyncProgress(null), 1200);
      }
    },
    [isSyncing, refreshRepoData, updatePreferences]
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
      isSyncing,
      syncProgress,
      isSyncLoggedIn,
      loginSync,
      logoutSync,
      triggerSync,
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
      isSyncing,
      syncProgress,
      isSyncLoggedIn,
      loginSync,
      logoutSync,
      triggerSync,
    ]
  );

  return <CollectionContext.Provider value={value}>{children}</CollectionContext.Provider>;
}

export function useCollection(): CollectionContextValue {
  const ctx = useContext(CollectionContext);
  if (!ctx) throw new Error('useCollection must be used inside CollectionProvider');
  return ctx;
}
