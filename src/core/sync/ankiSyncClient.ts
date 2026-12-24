import { gunzipSync, gzipSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decompress as zstdDecompress } from 'fzstd';
import {
  exportApkgBuffer,
  replaceCollection,
  serializeForFullUpload,
  type MediaStoreCallbacks,
} from '../apkg/codec';
import { FIELD_SEPARATOR, computeFieldChecksum, stripHtml, type AnkiRepository } from '../database/repository';
import { sha1Hex } from '../sha1';
import type { AnkiDeck, CollectionMeta, DeckConfig, NoteType } from '../types';

export const DEFAULT_ANKIWEB_SYNC_URL = 'https://sync.ankiweb.net/';
// Version 11 needs a zstd compressor and exchanges protobuf schemas. Version 10 carries the same data as
// gzipped multipart forms with the JSON schema Kardo stores.
export const ANKI_SYNC_PROTOCOL_VERSION = 10;
const CHUNK_SIZE = 250;
const MEDIA_BATCH_FILES = 25;
const MEDIA_BATCH_BYTES = 2_500_000;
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
      mediaError?: string;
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

interface Session {
  endpoint: string;
  hostKey: string;
  sessionKey: string;
}

type Emit = (stage: SyncProgressEvent['stage'], message: string, percent: number) => void;

interface MediaResult {
  downloaded: number;
  uploaded: number;
  error?: string;
}

interface Graves {
  cards: number[];
  notes: number[];
  decks: number[];
}

interface Chunk {
  done: boolean;
  revlog?: (string | number)[][];
  cards?: (string | number)[][];
  notes?: (string | number)[][];
}

function buildMultipart(fields: Record<string, string>, data: Uint8Array): { contentType: string; body: Uint8Array } {
  const boundary = `kardo${randomSessionKey()}${randomSessionKey()}`;
  const head = Object.entries(fields)
    .map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
    .join('');
  const start = strToU8(
    `${head}--${boundary}\r\nContent-Disposition: form-data; name="data"; filename="data"\r\n` +
      'Content-Type: application/octet-stream\r\n\r\n'
  );
  const end = strToU8(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(start.length + data.length + end.length);
  body.set(start);
  body.set(data, start.length);
  body.set(end, start.length + data.length);
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}

export class AnkiSyncClient {
  private fetchFn: typeof fetch;

  constructor(fetchImpl?: typeof fetch) {
    // Browsers reject `fetch` when it is called as a method of another object.
    this.fetchFn = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async post(
    session: Session,
    path: string,
    payload: { json: unknown } | { raw: Uint8Array }
  ): Promise<{ bytes: Uint8Array; url: string }> {
    const isJson = 'json' in payload;
    const { contentType, body } = buildMultipart(
      {
        c: isJson ? '1' : '0',
        k: session.hostKey,
        s: session.sessionKey,
        v: KARDO_CLIENT_VERSION,
      },
      isJson ? gzipSync(strToU8(JSON.stringify(payload.json))) : payload.raw
    );
    const res = await this.fetchFn(`${session.endpoint}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: body as unknown as BodyInit,
    });

    if (res.status === 403) {
      throw new Error('The sync server rejected your sign-in. Check your username and password, then sign in again.');
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`The sync server returned an error (${res.status}): ${detail || res.statusText}`);
    }
    return { bytes: decodeServerPayload(new Uint8Array(await res.arrayBuffer())), url: res.url };
  }

  private async postJson<T>(session: Session, path: string, json: unknown): Promise<T> {
    const { bytes } = await this.post(session, path, { json });
    return JSON.parse(strFromU8(bytes) || 'null') as T;
  }

  async login(serverUrl: string, username: string, password: string): Promise<SyncAuth> {
    const endpoint = normalizeBaseUrl(serverUrl);
    const res = await this.postJson<{ key?: string; endpoint?: string } | null>(
      { endpoint, hostKey: '', sessionKey: randomSessionKey() },
      'sync/hostKey',
      { u: username.trim(), p: password }
    );

    if (!res?.key) {
      throw new Error('The sync server did not accept this account. Check your username and password.');
    }

    return {
      serverUrl: endpoint,
      hostKey: res.key,
      endpoint: res.endpoint ? normalizeBaseUrl(res.endpoint) : endpoint,
      username: username.trim(),
    };
  }

  async sync(repo: AnkiRepository, auth: SyncAuth, options: SyncOptions = {}): Promise<SyncResult> {
    const session: Session = {
      endpoint: normalizeBaseUrl(auth.endpoint || auth.serverUrl),
      hostKey: auth.hostKey,
      sessionKey: randomSessionKey(),
    };
    const emit: Emit = (stage, message, percent) => options.onProgress?.({ stage, message, percent });

    emit('connecting', 'Connecting to sync server...', 5);
    const metaReply = await this.post(session, 'sync/meta', {
      json: { v: ANKI_SYNC_PROTOCOL_VERSION, cv: KARDO_CLIENT_VERSION },
    });
    // AnkiWeb redirects each account to its own host.
    if (metaReply.url.endsWith('sync/meta')) session.endpoint = metaReply.url.slice(0, -'sync/meta'.length);
    const remote = JSON.parse(strFromU8(metaReply.bytes)) as SyncMetaResponse;

    if (!remote.cont) {
      throw new Error(remote.msg || 'The sync server refused the connection.');
    }

    if (options.forceDirection === 'upload' || (remote.empty && !options.forceDirection)) {
      return await this.fullUpload(repo, session, options, emit);
    }
    if (options.forceDirection === 'download') {
      return await this.fullDownload(repo, session, options, emit);
    }

    const local = repo.getMeta();
    if (local.mod === remote.mod) {
      return await this.finishWithMedia(repo, session, options, emit, 'no_changes', remote.msg);
    }
    if (local.scm !== remote.scm) {
      return {
        status: 'conflict',
        reason:
          'This device and the server hold different collections. Download replaces the cards on this device; upload replaces the ones on the server.',
        localMod: local.mod,
        remoteMod: remote.mod,
      };
    }

    try {
      const sane = await this.mergeChanges(repo, session, remote, emit);
      if (!sane) {
        return {
          status: 'conflict',
          reason:
            'The two collections did not match after merging. Download replaces the cards on this device; upload replaces the ones on the server.',
          localMod: local.mod,
          remoteMod: remote.mod,
        };
      }
    } catch (err) {
      await this.postJson(session, 'sync/abort', {}).catch(() => {});
      throw err;
    }

    return await this.finishWithMedia(repo, session, options, emit, 'incremental', remote.msg);
  }

  private async mergeChanges(
    repo: AnkiRepository,
    session: Session,
    remote: SyncMetaResponse,
    emit: Emit
  ): Promise<boolean> {
    const local = repo.getMeta();

    emit('graves', 'Exchanging deletions...', 28);
    const remoteGraves = await this.postJson<Partial<Graves>>(session, 'sync/start', {
      minUsn: local.usn,
      lnewer: local.mod > remote.mod,
      graves: await this.collectLocalGraves(repo),
    });
    await repo.applySyncedGraves(remoteGraves);

    emit('changes', 'Merging decks and note types...', 42);
    const pending = <T extends { usn: number }>(items: T[]) =>
      items.filter((item) => item.usn === -1).map((item) => ({ ...item, usn: remote.usn }));
    // The collection config is left out on purpose: sending it would overwrite Anki's own settings.
    const remoteChanges = await this.postJson<{
      models?: NoteType[];
      decks?: [AnkiDeck[], DeckConfig[]];
      conf?: Partial<CollectionMeta['conf']>;
      crt?: number;
    }>(session, 'sync/applyChanges', {
      changes: {
        models: pending(repo.getNoteTypes()),
        decks: [pending(repo.getDecks()), pending(repo.getDeckConfigs())],
        tags: [],
      },
    });
    await repo.applySyncedObjects({
      models: remoteChanges.models,
      decks: remoteChanges.decks?.[0],
      dconf: remoteChanges.decks?.[1],
      conf: remoteChanges.conf,
      crt: remoteChanges.crt,
    });

    emit('chunks', 'Downloading card & review updates...', 58);
    for (let done = false; !done; ) {
      const chunk = await this.postJson<Chunk>(session, 'sync/chunk', {});
      await this.applyRemoteChunk(repo, chunk);
      done = chunk.done;
    }

    emit('chunks', 'Uploading local study progress...', 72);
    for (const chunk of await this.buildLocalChunks(repo, remote.usn)) {
      await this.postJson(session, 'sync/applyChunk', { chunk });
    }

    emit('sanity', 'Verifying collection integrity...', 84);
    const sanity = await this.postJson<{ status?: string }>(session, 'sync/sanityCheck2', {
      client: await this.computeSanityCounts(repo),
    });
    if (sanity.status !== 'ok') return false;

    emit('finishing', 'Finalizing sync...', 90);
    const serverMod = await this.postJson<number>(session, 'sync/finish', {});
    await repo.markSynced(remote.usn, remote.usn + 1, serverMod);
    return true;
  }

  private async finishWithMedia(
    repo: AnkiRepository,
    session: Session,
    options: SyncOptions,
    emit: Emit,
    mode: 'incremental' | 'full_upload' | 'full_download' | 'no_changes',
    serverMessage?: string
  ): Promise<SyncResult> {
    const media: MediaResult =
      options.syncMedia && options.mediaCallbacks
        ? await this.syncMedia(repo, session, options.mediaCallbacks, emit)
        : { downloaded: 0, uploaded: 0 };
    emit('done', 'Sync complete.', 100);
    return {
      status: 'success',
      mode,
      newUsn: repo.getMeta().usn,
      mediaDownloaded: media.downloaded,
      mediaUploaded: media.uploaded,
      mediaError: media.error,
      serverMessage,
    };
  }

  private async backUp(repo: AnkiRepository, options: SyncOptions, emit: Emit): Promise<void> {
    if (!options.onBackupBeforeFullSync) return;
    emit('backup', 'Creating local safety backup...', 20);
    await options.onBackupBeforeFullSync(
      await exportApkgBuffer(repo, { includeScheduling: true, mediaCallbacks: options.mediaCallbacks })
    );
  }

  private async fullUpload(
    repo: AnkiRepository,
    session: Session,
    options: SyncOptions,
    emit: Emit
  ): Promise<SyncResult> {
    await this.backUp(repo, options, emit);
    emit('full_upload', 'Uploading full collection...', 55);
    const { bytes } = await this.post(session, 'sync/upload', { raw: await serializeForFullUpload(repo) });
    // Rejections also arrive with status 200.
    const reply = strFromU8(bytes);
    if (reply !== 'OK') throw new Error(`The sync server rejected the upload: ${reply}`);

    await repo.markSynced(0, 0, repo.getMeta().mod);
    return await this.finishWithMedia(repo, session, options, emit, 'full_upload');
  }

  private async fullDownload(
    repo: AnkiRepository,
    session: Session,
    options: SyncOptions,
    emit: Emit
  ): Promise<SyncResult> {
    await this.backUp(repo, options, emit);
    emit('full_download', 'Downloading remote collection...', 50);
    const { bytes } = await this.post(session, 'sync/download', { json: {} });
    await replaceCollection(repo, bytes);
    return await this.finishWithMedia(repo, session, options, emit, 'full_download');
  }

  /** A media problem never undoes a finished card sync, so it is reported rather than thrown. */
  private async syncMedia(
    repo: AnkiRepository,
    session: Session,
    media: MediaStoreCallbacks,
    emit: Emit
  ): Promise<MediaResult> {
    emit('media', 'Syncing audio & images...', 94);
    const result: MediaResult = { downloaded: 0, uploaded: 0 };
    const call = async <T>(path: string, payload: { json: unknown } | { raw: Uint8Array }): Promise<T> => {
      const reply = JSON.parse(strFromU8((await this.post(session, path, payload)).bytes)) as { data: T; err: string };
      if (reply.err) throw new Error(reply.err);
      return reply.data;
    };

    try {
      const known = new Set<string>(JSON.parse((await repo.getKv('media_known')) ?? '[]') as string[]);
      let lastUsn = Number((await repo.getKv('media_usn')) ?? '0');
      const saveState = async () => {
        await repo.setKv('media_usn', String(lastUsn));
        await repo.setKv('media_known', JSON.stringify([...known]));
      };

      await call('msync/begin', { json: { v: KARDO_CLIENT_VERSION } });

      for (;;) {
        const changes = await call<[string, number, string][]>('msync/mediaChanges', { json: { lastUsn } });
        if (changes.length === 0) break;

        const wanted: string[] = [];
        for (const [name, , sha1] of changes) {
          known.add(name);
          if (!sha1) continue;
          const local = await media.readMediaFile?.(name);
          if (!local || sha1Hex(local) !== sha1) wanted.push(name);
        }
        // The server may return fewer files than requested.
        while (wanted.length > 0) {
          const files = wanted.slice(0, MEDIA_BATCH_FILES);
          const zip = unzipSync((await this.post(session, 'msync/downloadFiles', { json: { files } })).bytes);
          const names = Object.entries(JSON.parse(strFromU8(zip['_meta'])) as Record<string, string>);
          if (names.length === 0) break;
          for (const [entry, name] of names) {
            await media.saveMediaFile(name, zip[entry]);
            wanted.splice(wanted.indexOf(name), 1);
            result.downloaded++;
          }
        }
        lastUsn = changes[changes.length - 1][1];
        await saveState();
      }

      const queue = ((await media.listMediaFiles?.()) ?? []).filter((name) => !known.has(name));
      while (queue.length > 0) {
        const zip: Record<string, Uint8Array> = {};
        const entries: [string, string][] = [];
        let size = 0;
        while (queue.length > 0 && entries.length < MEDIA_BATCH_FILES && size < MEDIA_BATCH_BYTES) {
          const name = queue.shift()!;
          const data = await media.readMediaFile?.(name);
          if (!data || data.length === 0) continue;
          zip[String(entries.length)] = data;
          entries.push([name, String(entries.length)]);
          size += data.length;
        }
        if (entries.length === 0) break;
        zip['_meta'] = strToU8(JSON.stringify(entries));
        const [processed, serverUsn] = await call<[number, number]>('msync/uploadChanges', { raw: zipSync(zip) });
        for (const [name] of entries.slice(0, processed)) known.add(name);
        result.uploaded += processed;
        // Otherwise another device uploaded meanwhile, and the next sync has to fetch those files.
        if (lastUsn + processed === serverUsn) lastUsn = serverUsn;
        await saveState();
        if (processed < entries.length) break;
      }
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
    }
    return result;
  }

  private async collectLocalGraves(repo: AnkiRepository): Promise<Graves> {
    const rows = await repo.db.getAll<{ oid: number; type: number }>('SELECT oid, type FROM graves WHERE usn = -1');
    const ofType = (type: number) => rows.filter((r) => Number(r.type) === type).map((r) => Number(r.oid));
    return { cards: ofType(0), notes: ofType(1), decks: ofType(2) };
  }

  private async applyRemoteChunk(repo: AnkiRepository, chunk: Chunk): Promise<void> {
    const keepLocal = async (table: 'notes' | 'cards', id: number, remoteMod: number) => {
      const row = await repo.db.getFirst<{ mod: number; usn: number }>(`SELECT mod, usn FROM ${table} WHERE id = ?`, [id]);
      return row !== null && Number(row.usn) === -1 && Number(row.mod) >= remoteMod;
    };

    await repo.db.withTransaction(async () => {
      for (const n of chunk.notes ?? []) {
        if (await keepLocal('notes', Number(n[0]), Number(n[3]))) continue;
        // Servers leave the sort field and checksum for the client to work out.
        const fields = String(n[6]).split(FIELD_SEPARATOR);
        const sortField = stripHtml(fields[repo.getNoteType(Number(n[2]))?.sortf ?? 0] ?? '');
        await repo.db.run(
          `INSERT OR REPLACE INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [...n.slice(0, 7), sortField, computeFieldChecksum(sortField), n[9], n[10]]
        );
      }
      for (const c of chunk.cards ?? []) {
        if (await keepLocal('cards', Number(c[0]), Number(c[4]))) continue;
        await repo.db.run(
          `INSERT OR REPLACE INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          c.slice(0, 18)
        );
      }
      for (const r of chunk.revlog ?? []) {
        await repo.db.run(
          `INSERT OR IGNORE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.slice(0, 9)
        );
      }
    });
  }

  private async buildLocalChunks(repo: AnkiRepository, serverUsn: number): Promise<Chunk[]> {
    const pending = (table: string) =>
      repo.db.getAll<Record<string, string | number>>(`SELECT * FROM ${table} WHERE usn = -1`);
    const rows = [
      ...(await pending('revlog')).map((r) => ({
        kind: 'revlog' as const,
        row: [r.id, r.cid, serverUsn, r.ease, r.ivl, r.lastIvl, r.factor, r.time, r.type],
      })),
      ...(await pending('cards')).map((c) => ({
        kind: 'cards' as const,
        row: [
          c.id, c.nid, c.did, c.ord, c.mod, serverUsn, c.type, c.queue, c.due, c.ivl, c.factor, c.reps, c.lapses, c.left,
          c.odue, c.odid, c.flags, c.data,
        ],
      })),
      ...(await pending('notes')).map((n) => ({
        kind: 'notes' as const,
        row: [n.id, n.guid, n.mid, n.mod, serverUsn, n.tags, n.flds, '', '', n.flags, n.data],
      })),
    ];

    const chunks: Chunk[] = [];
    do {
      const chunk: Required<Chunk> = { done: false, revlog: [], cards: [], notes: [] };
      for (const { kind, row } of rows.splice(0, CHUNK_SIZE)) chunk[kind].push(row);
      chunk.done = rows.length === 0;
      chunks.push(chunk);
    } while (rows.length > 0);
    return chunks;
  }

  private async computeSanityCounts(repo: AnkiRepository): Promise<unknown[]> {
    const count = async (table: string) =>
      Number((await repo.db.getFirst<{ c: number }>(`SELECT COUNT(*) as c FROM ${table}`))?.c ?? 0);
    return [
      [0, 0, 0], // due counts and deletions are ignored by the server
      await count('cards'),
      await count('notes'),
      await count('revlog'),
      0,
      repo.getNoteTypes().length,
      repo.getDecks().length,
      repo.getDeckConfigs().length,
    ];
  }
}
