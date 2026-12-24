import { usePathname } from 'expo-router';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { showAlert } from '@/components/AppAlert';
import { KardoServer, ServerError, type Account, type SharedDeck } from '@/core/server/api';
import { downloadDeck, getLinkedDecks, shareDeck, syncLinkedDecks, type LinkedDecks } from '@/core/server/sharedDecks';
import {
  createPlatformMediaCallbacks,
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

  const sync = useCallback(async () => {
    if (!server || !repo) return;
    await run(async () => {
      setSyncing(true);
      try {
        const before = repo.getMeta().mod;
        await syncLinkedDecks(server, repo);
        if (repo.getMeta().mod !== before) await refresh();
        syncedRef.current = { at: Date.now(), mod: repo.getMeta().mod };
        setLastSync(Date.now());
      } finally {
        setSyncing(false);
      }
    });
  }, [server, repo, run, refresh]);

  const syncNow = useCallback(async () => {
    try {
      await sync();
    } catch (err) {
      showAlert('Sync failed', (err as Error).message);
    }
  }, [sync]);

  // An answer that has been synced would come back after an undo, so study sessions sync when they end.
  const studying = usePathname().startsWith('/study');

  useEffect(() => {
    if (!repo || !server || studying) return;
    const syncQuietly = () => {
      const { at, mod } = syncedRef.current;
      if (repo.getMeta().mod === mod && Date.now() - at < RECHECK_MS) return;
      // Being offline is normal, and the next chance to sync tries again.
      sync().catch(() => {});
    };
    syncQuietly();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncQuietly();
    });
    return () => sub.remove();
  }, [repo, server, studying, sync]);

  const runTransfer = useCallback(
    async (deckId: Transfer['deckId'], verb: string, job: (onProgress: (done: number, total: number) => void) => Promise<void>) => {
      try {
        const started = await run(async () => {
          setTransfer({ deckId, label: `${verb}...` });
          await job((done, total) => setTransfer({ deckId, label: `${verb} ${Math.round((done / total) * 100)}%` }));
          await refresh();
        });
        if (!started) showAlert('Please wait', 'Another download, upload or sync is still running.');
      } catch (err) {
        showAlert(`${verb} failed`, (err as Error).message);
      } finally {
        setTransfer((current) => (current?.deckId === deckId ? null : current));
      }
    },
    [run, refresh]
  );

  const download = useCallback(
    async (deck: SharedDeck) => {
      if (!server || !repo) return;
      await runTransfer(deck.id, 'Downloading', (onProgress) =>
        downloadDeck(server, repo, deck, createPlatformMediaCallbacks(), onProgress)
      );
    },
    [server, repo, runTransfer]
  );

  const share = useCallback(
    async (localDeckId: number) => {
      if (!server || !repo) return;
      await runTransfer(localDeckId, 'Uploading', (onProgress) =>
        shareDeck(server, repo, localDeckId, readMediaFile, onProgress)
      );
    },
    [server, repo, runTransfer]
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
