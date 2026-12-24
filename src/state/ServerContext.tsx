import { usePathname } from 'expo-router';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { showAlert } from '@/components/AppAlert';
import { KardoServer, ServerError, type Account, type SharedDeck } from '@/core/server/api';
import { displayName } from '@/core/displayName';
import {
  deleteEndedDecks,
  downloadDeck,
  getLinkedDecks,
  keepEndedDecks,
  shareDeck,
  syncLinkedDecks,
  type EndedDeck,
  type LinkedDecks,
} from '@/core/server/sharedDecks';
import {
  createPlatformMediaCallbacks,
  deleteMediaFiles,
  deleteSecureValue,
  getSecureValue,
  readMediaFile,
  saveSecureValue,
} from '@/core/storage/mediaAndBackups';
import { useCollection } from '@/state/CollectionContext';

const SERVER_URL = process.env.EXPO_PUBLIC_KARDO_SERVER ?? 'https://kardo.boyuu.workers.dev';
const ACCOUNT_KEY = 'server_account';
const RECHECK_MS = 60_000;

export interface Transfer {
  deckId: string | number; // a server id while downloading, a local deck id while sharing
  name: string;
  label: string;
}

interface ServerContextValue {
  account: Account | null;
  server: KardoServer | null;
  linkedDecks: LinkedDecks;
  lastSync: number | null;
  syncing: boolean;
  transfer: Transfer | null;
  join: (code: string, name: string) => Promise<void>;
  signIn: (key: string) => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
  download: (deck: SharedDeck) => Promise<void>;
  share: (localDeckId: number) => Promise<void>;
}

const ServerContext = createContext<ServerContextValue | null>(null);

export function ServerProvider({ children }: { children: React.ReactNode }) {
  const { repo, refresh } = useCollection();
  const [account, setAccount] = useState<Account | null>(null);
  const [linkedDecks, setLinkedDecks] = useState<LinkedDecks>({});
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const syncedRef = useRef({ at: 0, mod: 0 });
  const busyRef = useRef(false);
  const askingRef = useRef(false);

  useEffect(() => {
    void getSecureValue(ACCOUNT_KEY).then((saved) => {
      if (saved) setAccount(JSON.parse(saved) as Account);
    });
  }, []);

  useEffect(() => {
    if (repo) void getLinkedDecks(repo).then(setLinkedDecks);
  }, [repo]);

  const server = useMemo(() => account && new KardoServer(SERVER_URL, account.key), [account]);

  const saveAccount = useCallback(async (next: Account) => {
    await saveSecureValue(ACCOUNT_KEY, JSON.stringify(next));
    syncedRef.current = { at: 0, mod: 0 };
    setAccount(next);
  }, []);

  const join = useCallback(
    async (code: string, name: string) => saveAccount(await new KardoServer(SERVER_URL).join(code, name)),
    [saveAccount]
  );

  const signIn = useCallback(
    async (key: string) => saveAccount(await new KardoServer(SERVER_URL, key.trim()).getAccount()),
    [saveAccount]
  );

  const signOut = useCallback(async () => {
    await deleteSecureValue(ACCOUNT_KEY);
    setAccount(null);
    setLastSync(null);
  }, []);

  /** Runs one server job at a time, because each of them writes to the collection. */
  const run = useCallback(
    async (job: () => Promise<void>): Promise<boolean> => {
      if (busyRef.current) return false;
      busyRef.current = true;
      try {
        await job();
        return true;
      } catch (err) {
        if (err instanceof ServerError && err.status === 401) await signOut();
        throw err;
      } finally {
        busyRef.current = false;
        if (repo) setLinkedDecks(await getLinkedDecks(repo));
      }
    },
    [repo, signOut]
  );

  /** Returns false when another job was running. */
  const runTransfer = useCallback(
    (
      deckId: Transfer['deckId'],
      name: string,
      verb: string,
      job: (onProgress: (done: number, total: number) => void) => Promise<void>
    ) =>
      run(async () => {
        setTransfer({ deckId, name, label: `${verb}...` });
        try {
          await job((done, total) =>
            setTransfer({ deckId, name, label: `${verb} ${Math.round((done / total) * 100)}%` })
          );
          await refresh();
        } finally {
          setTransfer(null);
        }
      }),
    [run, refresh]
  );

  const fetchDeck = useCallback(
    (deck: SharedDeck) =>
      runTransfer(deck.id, deck.name, 'ダウンロード中', (onProgress) =>
        downloadDeck(server!, repo!, deck, createPlatformMediaCallbacks(), onProgress)
      ),
    [server, repo, runTransfer]
  );

  const askAboutEnded = useCallback(
    async (ended: EndedDeck[]) => {
      askingRef.current = true;
      const shouldDelete = await new Promise<boolean>((resolve) =>
        showAlert(
          'デッキの共有が終了しました',
          `${ended.map((deck) => `「${displayName(deck.name)}」`).join('')}の共有が終了しました。この端末からも削除しますか？削除すると、このデッキの学習記録も消えます。`,
          [
            { text: '残す', style: 'cancel', onPress: () => resolve(false) },
            { text: '削除', style: 'destructive', onPress: () => resolve(true) },
          ]
        )
      );
      askingRef.current = false;
      await run(async () => {
        if (shouldDelete) await deleteEndedDecks(repo!, ended, deleteMediaFiles);
        else await keepEndedDecks(repo!, ended);
        await refresh();
      });
    },
    [repo, run, refresh]
  );

  /** Resolves when study records are synced. Downloads take longer and go on in the background. */
  const sync = useCallback(
    async (onError: (title: string, message: string) => void) => {
      if (!server || !repo || askingRef.current) return;
      let result: Awaited<ReturnType<typeof syncLinkedDecks>> | undefined;
      try {
        await run(async () => {
          setSyncing(true);
          try {
            const before = repo.getMeta().mod;
            result = await syncLinkedDecks(server, repo);
            if (repo.getMeta().mod !== before) await refresh();
            syncedRef.current = { at: Date.now(), mod: repo.getMeta().mod };
            setLastSync(Date.now());
          } finally {
            setSyncing(false);
          }
        });
      } catch (err) {
        onError('同期できませんでした', (err as Error).message);
      }
      if (!result) return;
      const { pending, ended } = result;
      void (async () => {
        try {
          if (ended.length > 0) await askAboutEnded(ended);
          for (const deck of pending) if (!(await fetchDeck(deck))) return;
        } catch (err) {
          onError('ダウンロードできませんでした', (err as Error).message);
        }
      })();
    },
    [server, repo, run, refresh, askAboutEnded, fetchDeck]
  );

  const syncNow = useCallback(() => sync(showAlert), [sync]);

  // An answer that has been synced would come back after an undo, so study sessions sync when they end.
  const pathname = usePathname();
  const studying = pathname.startsWith('/study');
  const idle = transfer === null;

  // Going to another screen and finishing a transfer also sync, but only if something changed.
  useEffect(() => {
    if (!repo || !server || studying || !idle) return;
    const syncQuietly = () => {
      const { at, mod } = syncedRef.current;
      if (repo.getMeta().mod === mod && Date.now() - at < RECHECK_MS) return;
      // Being offline is normal, and the next chance to sync tries again.
      void sync(() => {});
    };
    syncQuietly();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncQuietly();
    });
    return () => sub.remove();
  }, [repo, server, studying, pathname, idle, sync]);

  const reportTransfer = useCallback(async (title: string, transferJob: Promise<boolean>) => {
    try {
      if (!(await transferJob)) showAlert('少しお待ちください', '別のダウンロード、アップロード、または同期の途中です。');
    } catch (err) {
      showAlert(title, (err as Error).message);
    }
  }, []);

  const download = useCallback(
    (deck: SharedDeck) => reportTransfer('ダウンロードできませんでした', fetchDeck(deck)),
    [reportTransfer, fetchDeck]
  );

  const share = useCallback(
    async (localDeckId: number) => {
      if (!server || !repo) return;
      await reportTransfer(
        '共有できませんでした',
        runTransfer(localDeckId, displayName(repo.getDeck(localDeckId)!.name), 'アップロード中', (onProgress) =>
          shareDeck(server, repo, localDeckId, readMediaFile, onProgress)
        )
      );
    },
    [server, repo, reportTransfer, runTransfer]
  );

  const value = useMemo(
    () => ({
      account,
      server,
      linkedDecks,
      lastSync,
      syncing,
      transfer,
      join,
      signIn,
      signOut,
      syncNow,
      download,
      share,
    }),
    [account, server, linkedDecks, lastSync, syncing, transfer, join, signIn, signOut, syncNow, download, share]
  );

  return <ServerContext.Provider value={value}>{children}</ServerContext.Provider>;
}

export function useServer(): ServerContextValue {
  const value = useContext(ServerContext);
  if (!value) throw new Error('useServer needs a ServerProvider.');
  return value;
}
