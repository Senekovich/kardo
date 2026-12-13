import { gunzipSync, gzipSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decompress as zstdDecompress } from 'fzstd';
import { exportApkgBuffer, importApkgBuffer, type MediaStoreCallbacks } from '../apkg/codec';
import type { AnkiRepository } from '../database/repository';

export const DEFAULT_ANKIWEB_SYNC_URL = 'https://sync.ankiweb.net/';
export const ANKI_SYNC_PROTOCOL_VERSION = 11;
export const KARDO_CLIENT_VERSION = 'kardo,1.0.0,ios';

export interface SyncAuth {
  serverUrl: string;
  hostKey: string;
  endpoint?: string;
  username?: string;
}

export interface SyncMetaResponse {
  scm: number;
  ts: number;
  mod: number;
  usn: number;
  musn: number;
  msg?: string;
  cont: boolean;
  empty?: boolean;
  uname?: string;
}

export interface SyncProgressEvent {
  stage:
    | 'connecting'
    | 'backup'
    | 'meta'
    | 'graves'
    | 'changes'
    | 'chunks'
    | 'sanity'
    | 'full_upload'
    | 'full_download'
    | 'media'
    | 'finishing'
    | 'done';
  message: string;
  percent: number;
}

export type SyncResult =
  | {
      status: 'success';
      mode: 'incremental' | 'full_upload' | 'full_download' | 'no_changes';
      newUsn: number;
      mediaDownloaded: number;
      mediaUploaded: number;
      serverMessage?: string;
    }
  | {
      status: 'conflict';
      reason: string;
      localMod: number;
      remoteMod: number;
    };

export interface SyncOptions {
  forceDirection?: 'upload' | 'download';
  syncMedia?: boolean;
  mediaCallbacks?: MediaStoreCallbacks;
  onBackupBeforeFullSync?: (colpkgBytes: Uint8Array) => Promise<void>;
  onProgress?: (event: SyncProgressEvent) => void;
  fetchImpl?: typeof fetch;
}

function normalizeBaseUrl(url: string): string {
  const trimmed = (url || DEFAULT_ANKIWEB_SYNC_URL).trim();
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

function randomSessionKey(): string {
  return Math.random().toString(36).slice(2, 10);
}

function decodeServerPayload(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 4 && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) {
    return zstdDecompress(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return gunzipSync(bytes);
  }
  return bytes;
}

export class AnkiSyncClient {
  private fetchFn: typeof fetch;

  constructor(fetchImpl?: typeof fetch) {
    this.fetchFn = fetchImpl ?? fetch;
  }

  private async postJson<T>(
    baseUrl: string,
    path: string,
    body: unknown,
    auth?: { hostKey: string; sessionKey: string }
  ): Promise<T> {
    const url = `${normalizeBaseUrl(baseUrl)}${path}`;
    const rawJson = strToU8(JSON.stringify(body ?? {}));
    const compressed = gzipSync(rawJson);

    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'anki-sync': JSON.stringify({
        v: ANKI_SYNC_PROTOCOL_VERSION,
        k: auth?.hostKey ?? '',
        c: 1,
        s: auth?.sessionKey ?? randomSessionKey(),
      }),
    };

    const res = await this.fetchFn(url, {
      method: 'POST',
      headers,
      body: compressed as unknown as BodyInit,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 403) {
        throw new Error('Authentication failed (403). Check your username, password, or sync server URL.');
      }
      throw new Error(`Sync endpoint ${path} failed (${res.status}): ${errText || res.statusText}`);
    }

    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length === 0) return {} as T;
    const decoded = decodeServerPayload(buf);
    const text = strFromU8(decoded).trim();
    if (!text) return {} as T;
    return JSON.parse(text) as T;
  }

  async login(serverUrl: string, username: string, password: string): Promise<SyncAuth> {
    const cleanUrl = normalizeBaseUrl(serverUrl);
    const res = await this.postJson<{ key?: string; endpoint?: string }>(cleanUrl, 'sync/hostKey', {
      u: username.trim(),
      p: password,
    });

    if (!res.key) {
      throw new Error('Sync server did not return a hostKey. Verify your credentials.');
    }

    return {
      serverUrl: cleanUrl,
      hostKey: res.key,
      endpoint: res.endpoint ? normalizeBaseUrl(res.endpoint) : cleanUrl,
      username: username.trim(),
    };
  }

  async sync(repo: AnkiRepository, auth: SyncAuth, options: SyncOptions = {}): Promise<SyncResult> {
    const endpoint = normalizeBaseUrl(auth.endpoint || auth.serverUrl);
    const sessionKey = randomSessionKey();
    const authHeader = { hostKey: auth.hostKey, sessionKey };
    const emit = (stage: SyncProgressEvent['stage'], message: string, percent: number) => {
      options.onProgress?.({ stage, message, percent });
    };

    emit('connecting', 'Connecting to sync server...', 5);
    const metaResp = await this.postJson<SyncMetaResponse>(
      endpoint,
      'sync/meta',
      { v: ANKI_SYNC_PROTOCOL_VERSION, cv: KARDO_CLIENT_VERSION },
      authHeader
    );

    if (!metaResp.cont) {
      throw new Error(metaResp.msg || 'Sync server rejected connection.');
    }

    const localMeta = repo.getMeta();
    emit('meta', 'Checking collection state...', 15);

    // Explicit full sync or schema/empty mismatch
    if (options.forceDirection === 'upload') {
      return await this.performFullUpload(repo, endpoint, authHeader, options, emit);
    }
    if (options.forceDirection === 'download') {
      return await this.performFullDownload(repo, endpoint, authHeader, options, emit);
    }

    if (metaResp.empty) {
      return await this.performFullUpload(repo, endpoint, authHeader, options, emit);
    }

    if (localMeta.scm !== metaResp.scm && localMeta.usn !== 0) {
      return {
        status: 'conflict',
        reason: 'Local and remote schemas diverged. Choose whether to upload this iPhone collection or download from server.',
        localMod: localMeta.mod,
        remoteMod: metaResp.mod,
      };
    }

    if (localMeta.usn === 0 && metaResp.usn > 0) {
      return {
        status: 'conflict',
        reason: 'First sync with an existing remote collection. Choose Upload (keep local) or Download (use server).',
        localMod: localMeta.mod,
        remoteMod: metaResp.mod,
      };
    }

    // Already in sync?
    if (localMeta.mod === metaResp.mod && localMeta.usn === metaResp.usn) {
      const mediaStats = options.syncMedia
        ? await this.syncMedia(repo, endpoint, authHeader, options.mediaCallbacks, emit)
        : { downloaded: 0, uploaded: 0 };
      emit('done', 'Collection already up to date.', 100);
      return {
        status: 'success',
        mode: 'no_changes',
        newUsn: localMeta.usn,
        mediaDownloaded: mediaStats.downloaded,
        mediaUploaded: mediaStats.uploaded,
        serverMessage: metaResp.msg,
      };
    }

    // Incremental 2-way sync (Anki v11)
    emit('graves', 'Exchanging deletions...', 28);
    const localGraves = await this.collectLocalGraves(repo);
    const startResp = await this.postJson<{ cards?: number[]; notes?: number[]; decks?: number[] }>(
      endpoint,
      'sync/start',
      { minUsn: localMeta.usn, lnewer: localMeta.mod > metaResp.mod, graves: localGraves },
      authHeader
    );
    await this.applyRemoteGraves(repo, startResp);

    emit('changes', 'Merging decks and note types...', 42);
    const remoteChanges = await this.postJson<{
      models?: unknown[];
      decks?: [unknown[], unknown[]];
      tags?: string[];
      conf?: Record<string, unknown>;
    }>(
      endpoint,
      'sync/applyChanges',
      {
        kw: {
          models: repo.getNoteTypes().filter((m) => m.usn === -1),
          decks: [
            repo.getDecks().filter((d) => d.usn === -1),
            repo.getDeckConfigs().filter((c) => c.usn === -1),
          ],
          tags: [],
          conf: localMeta.conf,
        },
      },
      authHeader
    );
    await this.applyRemoteSchemaChanges(repo, remoteChanges);

    // Pull remote chunks
    emit('chunks', 'Downloading card & review updates...', 58);
    let donePulling = false;
    while (!donePulling) {
      const chunk = await this.postJson<{
        done?: boolean;
        revlog?: unknown[][];
        cards?: unknown[][];
        notes?: unknown[][];
      }>(endpoint, 'sync/chunk', {}, authHeader);
      await this.applyRemoteChunk(repo, chunk);
      donePulling = Boolean(chunk.done);
    }

    // Push local dirty chunk
    emit('chunks', 'Uploading local study progress...', 72);
    const localChunk = await this.buildLocalChunk(repo);
    await this.postJson(endpoint, 'sync/applyChunk', { chunk: localChunk }, authHeader);

    // Sanity check + finish
    emit('sanity', 'Verifying collection integrity...', 84);
    const counts = await this.computeSanityCounts(repo);
    const sanityResp = await this.postJson<{ status?: string }>(
      endpoint,
      'sync/sanityCheck2',
      { client: counts },
      authHeader
    );
    if (sanityResp.status && sanityResp.status !== 'ok') {
      return {
        status: 'conflict',
        reason: 'Sanity check detected a count mismatch. Run a one-way Upload or Download to resynchronize cleanly.',
        localMod: localMeta.mod,
        remoteMod: metaResp.mod,
      };
    }

    emit('finishing', 'Finalizing sync...', 90);
    const newUsn = metaResp.usn + 1;
    await this.postJson(endpoint, 'sync/finish', {}, authHeader);
    await this.markAllClean(repo, newUsn, metaResp.mod || Date.now());

    const mediaStats = options.syncMedia
      ? await this.syncMedia(repo, endpoint, authHeader, options.mediaCallbacks, emit)
      : { downloaded: 0, uploaded: 0 };

    emit('done', 'Sync complete.', 100);
    return {
      status: 'success',
      mode: 'incremental',
      newUsn,
      mediaDownloaded: mediaStats.downloaded,
      mediaUploaded: mediaStats.uploaded,
      serverMessage: metaResp.msg,
    };
  }

  private async performFullUpload(
    repo: AnkiRepository,
    endpoint: string,
    authHeader: { hostKey: string; sessionKey: string },
    options: SyncOptions,
    emit: (stage: SyncProgressEvent['stage'], msg: string, pct: number) => void
  ): Promise<SyncResult> {
    emit('backup', 'Creating local safety backup...', 22);
    if (options.onBackupBeforeFullSync) {
      const backup = await exportApkgBuffer(repo, { includeScheduling: true, mediaCallbacks: options.mediaCallbacks });
      await options.onBackupBeforeFullSync(backup);
    }

    emit('full_upload', 'Uploading full collection...', 55);
    const dbBytes = await repo.db.serialize();
    const res = await this.fetchFn(`${normalizeBaseUrl(endpoint)}sync/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'anki-sync': JSON.stringify({
          v: ANKI_SYNC_PROTOCOL_VERSION,
          k: authHeader.hostKey,
          c: 0,
          s: authHeader.sessionKey,
        }),
      },
      body: dbBytes as unknown as BodyInit,
    });

    if (!res.ok) {
      throw new Error(`Full upload failed (${res.status}): ${await res.text().catch(() => res.statusText)}`);
    }

    await this.markAllClean(repo, repo.getMeta().usn + 1, Date.now());
    const mediaStats = options.syncMedia
      ? await this.syncMedia(repo, endpoint, authHeader, options.mediaCallbacks, emit)
      : { downloaded: 0, uploaded: 0 };

    emit('done', 'Full upload complete.', 100);
    return {
      status: 'success',
      mode: 'full_upload',
      newUsn: repo.getMeta().usn,
      mediaDownloaded: mediaStats.downloaded,
      mediaUploaded: mediaStats.uploaded,
    };
  }

  private async performFullDownload(
    repo: AnkiRepository,
    endpoint: string,
    authHeader: { hostKey: string; sessionKey: string },
    options: SyncOptions,
    emit: (stage: SyncProgressEvent['stage'], msg: string, pct: number) => void
  ): Promise<SyncResult> {
    emit('backup', 'Creating local safety backup before download...', 20);
    if (options.onBackupBeforeFullSync) {
      const backup = await exportApkgBuffer(repo, { includeScheduling: true, mediaCallbacks: options.mediaCallbacks });
      await options.onBackupBeforeFullSync(backup);
    }

    emit('full_download', 'Downloading remote collection...', 50);
    const res = await this.fetchFn(`${normalizeBaseUrl(endpoint)}sync/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'anki-sync': JSON.stringify({
          v: ANKI_SYNC_PROTOCOL_VERSION,
          k: authHeader.hostKey,
          c: 0,
          s: authHeader.sessionKey,
        }),
      },
      body: new Uint8Array(),
    });

    if (!res.ok) {
      throw new Error(`Full download failed (${res.status}): ${await res.text().catch(() => res.statusText)}`);
    }

    const rawBytes = new Uint8Array(await res.arrayBuffer());
    const sqliteBytes = decodeServerPayload(rawBytes);

    // Wrap raw SQLite into an in-memory zip and import cleanly with full scheduling preserved
    const wrappedZip = zipSync({ 'collection.anki21': sqliteBytes, media: strToU8('{}') });
    await repo.db.withTransaction(async () => {
      await repo.db.run('DELETE FROM cards');
      await repo.db.run('DELETE FROM notes');
      await repo.db.run('DELETE FROM revlog');
      await repo.db.run('DELETE FROM graves');
    });
    await importApkgBuffer(repo, wrappedZip, {
      preserveScheduling: true,
      mediaCallbacks: options.mediaCallbacks,
    });

    const mediaStats = options.syncMedia
      ? await this.syncMedia(repo, endpoint, authHeader, options.mediaCallbacks, emit)
      : { downloaded: 0, uploaded: 0 };

    emit('done', 'Full download complete.', 100);
    return {
      status: 'success',
      mode: 'full_download',
      newUsn: repo.getMeta().usn,
      mediaDownloaded: mediaStats.downloaded,
      mediaUploaded: mediaStats.uploaded,
    };
  }

  private async syncMedia(
    repo: AnkiRepository,
    endpoint: string,
    authHeader: { hostKey: string; sessionKey: string },
    mediaCallbacks: MediaStoreCallbacks | undefined,
    emit: (stage: SyncProgressEvent['stage'], msg: string, pct: number) => void
  ): Promise<{ downloaded: number; uploaded: number }> {
    if (!mediaCallbacks) return { downloaded: 0, uploaded: 0 };
    emit('media', 'Syncing audio & images...', 94);

    let downloaded = 0;
    const uploaded = 0;

    try {
      const beginRes = await this.postJson<{ sk?: string; usn?: number }>(
        endpoint,
        'msync/begin',
        { v: KARDO_CLIENT_VERSION },
        authHeader
      );
      if (!beginRes.sk) return { downloaded: 0, uploaded: 0 };

      const lastMediaUsn = Number((await repo.getKv('media_usn')) ?? '0');
      const changes = await this.postJson<[string, number, string | null][]>(
        endpoint,
        'msync/mediaChanges',
        { lastUsn: lastMediaUsn },
        { hostKey: authHeader.hostKey, sessionKey: beginRes.sk }
      );

      const toDownload = Array.isArray(changes)
        ? changes.filter((c) => c[2] !== null).map((c) => c[0])
        : [];

      if (toDownload.length > 0) {
        const res = await this.fetchFn(`${normalizeBaseUrl(endpoint)}msync/downloadFiles`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'anki-sync': JSON.stringify({
              v: ANKI_SYNC_PROTOCOL_VERSION,
              k: authHeader.hostKey,
              c: 1,
              s: beginRes.sk,
            }),
          },
          body: gzipSync(strToU8(JSON.stringify({ files: toDownload }))) as unknown as BodyInit,
        });

        if (res.ok) {
          const zipBytes = new Uint8Array(await res.arrayBuffer());
          const unzipped = unzipSync(zipBytes);
          const metaEntry = unzipped['_meta'];
          const metaMap: Record<string, string> = metaEntry ? JSON.parse(strFromU8(metaEntry)) : {};
          for (const [k, fname] of Object.entries(metaMap)) {
            if (unzipped[k]) {
              await mediaCallbacks.saveMediaFile(fname, unzipped[k]);
              downloaded++;
            }
          }
        }
      }

      if (typeof beginRes.usn === 'number') {
        await repo.setKv('media_usn', String(beginRes.usn));
      }
    } catch {
      // Media sync errors are non-fatal to card study progress
    }

    return { downloaded, uploaded };
  }

  private async collectLocalGraves(repo: AnkiRepository): Promise<{ cards: number[]; notes: number[]; decks: number[] }> {
    const rows = await repo.db.getAll<{ oid: number; type: number }>('SELECT oid, type FROM graves WHERE usn = -1');
    const cards: number[] = [];
    const notes: number[] = [];
    const decks: number[] = [];
    for (const r of rows) {
      if (Number(r.type) === 0) cards.push(Number(r.oid));
      else if (Number(r.type) === 1) notes.push(Number(r.oid));
      else if (Number(r.type) === 2) decks.push(Number(r.oid));
    }
    return { cards, notes, decks };
  }

  private async applyRemoteGraves(
    repo: AnkiRepository,
    graves: { cards?: number[]; notes?: number[]; decks?: number[] }
  ): Promise<void> {
    await repo.db.withTransaction(async () => {
      for (const cid of graves.cards ?? []) {
        await repo.db.run('DELETE FROM cards WHERE id = ?', [cid]);
      }
      for (const nid of graves.notes ?? []) {
        await repo.db.run('DELETE FROM notes WHERE id = ?', [nid]);
      }
    });
  }

  private async applyRemoteSchemaChanges(
    repo: AnkiRepository,
    changes: { models?: unknown[]; decks?: [unknown[], unknown[]] }
  ): Promise<void> {
    if (Array.isArray(changes.models)) {
      for (const m of changes.models) {
        if (m && typeof m === 'object' && 'id' in m) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await repo.upsertNoteType(m as any);
        }
      }
    }
    if (Array.isArray(changes.decks?.[0])) {
      for (const d of changes.decks[0]) {
        if (d && typeof d === 'object' && 'name' in d) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await repo.ensureDeck(String((d as any).name));
        }
      }
    }
  }

  private async applyRemoteChunk(
    repo: AnkiRepository,
    chunk: { revlog?: unknown[][]; cards?: unknown[][]; notes?: unknown[][] }
  ): Promise<void> {
    await repo.db.withTransaction(async () => {
      for (const n of chunk.notes ?? []) {
        await repo.db.run(
          `INSERT OR REPLACE INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          n.slice(0, 11).map((v) => (v == null ? '' : (v as string | number)))
        );
      }
      for (const c of chunk.cards ?? []) {
        await repo.db.run(
          `INSERT OR REPLACE INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          c.slice(0, 18).map((v) => (v == null ? 0 : (v as string | number)))
        );
      }
      for (const r of chunk.revlog ?? []) {
        await repo.db.run(
          `INSERT OR REPLACE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.slice(0, 9).map((v) => Number(v ?? 0))
        );
      }
    });
  }

  private async buildLocalChunk(repo: AnkiRepository): Promise<{
    done: boolean;
    notes: unknown[][];
    cards: unknown[][];
    revlog: unknown[][];
  }> {
    const notes = await repo.db.getAll<Record<string, unknown>>('SELECT * FROM notes WHERE usn = -1');
    const cards = await repo.db.getAll<Record<string, unknown>>('SELECT * FROM cards WHERE usn = -1');
    const revlog = await repo.db.getAll<Record<string, unknown>>('SELECT * FROM revlog WHERE usn = -1');

    return {
      done: true,
      notes: notes.map((n) => [n.id, n.guid, n.mid, n.mod, n.usn, n.tags, n.flds, n.sfld, n.csum, n.flags, n.data]),
      cards: cards.map((c) => [
        c.id, c.nid, c.did, c.ord, c.mod, c.usn, c.type, c.queue, c.due, c.ivl, c.factor, c.reps, c.lapses, c.left,
        c.odue, c.odid, c.flags, c.data,
      ]),
      revlog: revlog.map((r) => [r.id, r.cid, r.usn, r.ease, r.ivl, r.lastIvl, r.factor, r.time, r.type]),
    };
  }

  private async computeSanityCounts(repo: AnkiRepository): Promise<[number[], number, number, number, number, number]> {
    const cardCnt = Number((await repo.db.getFirst<{ c: number }>('SELECT COUNT(*) as c FROM cards'))?.c ?? 0);
    const noteCnt = Number((await repo.db.getFirst<{ c: number }>('SELECT COUNT(*) as c FROM notes'))?.c ?? 0);
    const revCnt = Number((await repo.db.getFirst<{ c: number }>('SELECT COUNT(*) as c FROM revlog'))?.c ?? 0);
    const decksCnt = repo.getDecks().length;
    const modelsCnt = repo.getNoteTypes().length;
    return [[0, 0, 0], cardCnt, noteCnt, revCnt, decksCnt, modelsCnt];
  }

  private async markAllClean(repo: AnkiRepository, newUsn: number, modMs: number): Promise<void> {
    await repo.db.withTransaction(async () => {
      await repo.db.run('UPDATE notes SET usn = ? WHERE usn = -1', [newUsn]);
      await repo.db.run('UPDATE cards SET usn = ? WHERE usn = -1', [newUsn]);
      await repo.db.run('UPDATE revlog SET usn = ? WHERE usn = -1', [newUsn]);
      await repo.db.run('DELETE FROM graves WHERE usn = -1');
      await repo.db.run('UPDATE col SET usn = ?, ls = ?, mod = ? WHERE id = 1', [newUsn, Date.now(), modMs]);
    });
    await repo.reloadMeta();
  }
}
