import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decompress as zstdDecompress } from 'fzstd';
import { openTempMemoryDriver, type SqlDriver } from '../database/driver';
import { AnkiRepository, FIELD_SEPARATOR, dayIndexSince, generateUniqueId } from '../database/repository';
import { ANKI_SCHEMA_SQL, createDefaultDeckConfig } from '../database/schema';
import type { AnkiCard, AnkiDeck, AnkiNote, CardFlag, DeckConfig, NoteType, Rating, RevlogEntry } from '../types';

export interface ApkgImportResult {
  notesImported: number;
  notesUpdated: number;
  cardsImported: number;
  decksImported: number;
  mediaFilesImported: number;
  sourceFormat: 'anki21b' | 'anki21' | 'anki2';
  noteGuids: string[];
}

export interface MediaStoreCallbacks {
  saveMediaFile: (filename: string, data: Uint8Array) => Promise<void>;
  readMediaFile?: (filename: string) => Promise<Uint8Array | null>;
  listMediaFiles?: () => Promise<string[]>;
}

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

function isZstdCompressed(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === ZSTD_MAGIC[0] &&
    bytes[1] === ZSTD_MAGIC[1] &&
    bytes[2] === ZSTD_MAGIC[2] &&
    bytes[3] === ZSTD_MAGIC[3]
  );
}

/**
 * Modern collections declare columns as COLLATE unicase, which only Anki's own SQLite build registers.
 * NOCASE padded to the same length keeps the file image valid and lets any SQLite read it.
 */
function withoutUnicase(sqliteBytes: Uint8Array): Uint8Array {
  const needle = strToU8('COLLATE unicase');
  const replacement = strToU8('COLLATE NOCASE ');
  const out = sqliteBytes.slice();
  for (let i = out.indexOf(needle[0]); i !== -1; i = out.indexOf(needle[0], i + 1)) {
    if (needle.every((byte, j) => out[i + j] === byte)) out.set(replacement, i);
  }
  return out;
}

/**
 * Decodes Anki 23.10+ protobuf MediaEntries:
 * message MediaEntries { repeated MediaEntry entries = 1; }
 * message MediaEntry { string name = 1; uint32 size = 2; bytes sha1 = 3; }
 */
export function decodeAnki21bMediaProtobuf(rawBytes: Uint8Array): Record<string, string> {
  const bytes = isZstdCompressed(rawBytes) ? zstdDecompress(rawBytes) : rawBytes;
  const map: Record<string, string> = {};
  const decoder = new TextDecoder('utf-8');

  let offset = 0;
  let index = 0;

  const readVarint = (buf: Uint8Array, pos: number): [number, number] => {
    let val = 0;
    let shift = 0;
    let p = pos;
    while (p < buf.length) {
      const b = buf[p++];
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    return [val >>> 0, p];
  };

  while (offset < bytes.length) {
    const [tag, nextPos] = readVarint(bytes, offset);
    offset = nextPos;
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x07;

    if (fieldNum === 1 && wireType === 2) {
      const [len, entryStart] = readVarint(bytes, offset);
      const entryEnd = entryStart + len;
      let p = entryStart;
      let filename = '';

      while (p < entryEnd && p < bytes.length) {
        const [eTag, ep] = readVarint(bytes, p);
        p = ep;
        const eField = eTag >>> 3;
        const eWire = eTag & 0x07;

        if (eWire === 2) {
          const [sLen, sStart] = readVarint(bytes, p);
          if (eField === 1) {
            filename = decoder.decode(bytes.subarray(sStart, sStart + sLen));
          }
          p = sStart + sLen;
        } else if (eWire === 0) {
          const [, vp] = readVarint(bytes, p);
          p = vp;
        } else if (eWire === 5) {
          p += 4;
        } else if (eWire === 1) {
          p += 8;
        } else {
          break;
        }
      }

      if (filename) {
        map[String(index)] = filename;
      }
      index++;
      offset = entryEnd;
    } else if (wireType === 2) {
      const [len, start] = readVarint(bytes, offset);
      offset = start + len;
    } else if (wireType === 0) {
      const [, vp] = readVarint(bytes, offset);
      offset = vp;
    } else {
      break;
    }
  }

  return map;
}

function parseMediaMap(archive: Record<string, Uint8Array>): Record<string, string> {
  const mediaBytes = archive['media'];
  if (!mediaBytes || mediaBytes.length === 0) return {};

  // Try JSON first (anki2 / anki21)
  if (!isZstdCompressed(mediaBytes)) {
    try {
      const text = strFromU8(mediaBytes).trim();
      if (text.startsWith('{')) {
        return JSON.parse(text) as Record<string, string>;
      }
    } catch {
      // fall through to protobuf
    }
  }

  // Fallback to Anki 23.10+ zstd protobuf MediaEntries
  try {
    return decodeAnki21bMediaProtobuf(mediaBytes);
  } catch {
    return {};
  }
}

async function readModelsAndDecksFromSourceDb(
  srcDb: SqlDriver
): Promise<{
  models: Record<string, NoteType>;
  decks: Record<string, AnkiDeck>;
  dconf: Record<string, DeckConfig>;
  crt: number;
}> {
  const tables = await srcDb.getAll<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table'`
  );
  const tableSet = new Set(tables.map((t) => t.name));

  // Schema v11 (anki2 / anki21): JSON blobs in col
  const colRow = await srcDb.getFirst<Record<string, unknown>>('SELECT * FROM col LIMIT 1');
  let models: Record<string, NoteType> = {};
  let decks: Record<string, AnkiDeck> = {};
  let dconf: Record<string, DeckConfig> = {};

  if (colRow && colRow.models && String(colRow.models).trim().length > 2) {
    models = JSON.parse(String(colRow.models));
  }
  if (colRow && colRow.decks && String(colRow.decks).trim().length > 2) {
    decks = JSON.parse(String(colRow.decks));
  }
  if (colRow && colRow.dconf && String(colRow.dconf).trim().length > 2) {
    dconf = JSON.parse(String(colRow.dconf));
  }

  // Schema v18 (anki21b): normalized tables notetypes, fields, templates, decks
  if (Object.keys(models).length === 0 && tableSet.has('notetypes')) {
    const ntRows = await srcDb.getAll<Record<string, unknown>>('SELECT * FROM notetypes');
    const fldRows = tableSet.has('fields')
      ? await srcDb.getAll<Record<string, unknown>>('SELECT * FROM fields ORDER BY ntid, ord ASC')
      : [];
    const tmplRows = tableSet.has('templates')
      ? await srcDb.getAll<Record<string, unknown>>('SELECT * FROM templates ORDER BY ntid, ord ASC')
      : [];

    for (const nt of ntRows) {
      const id = Number(nt.id);
      const name = String(nt.name || 'Imported');
      const flds = fldRows
        .filter((f) => Number(f.ntid) === id)
        .map((f) => ({
          name: String(f.name),
          ord: Number(f.ord),
          sticky: false,
          rtl: false,
          font: 'Plus Jakarta Sans',
          size: 20,
        }));

      const tmpls = tmplRows
        .filter((t) => Number(t.ntid) === id)
        .map((t) => {
          const cfg = protobufFields(t.config);
          return {
            name: String(t.name || `Card ${Number(t.ord) + 1}`),
            ord: Number(t.ord),
            qfmt: protobufText(cfg.get(1)) || `{{${flds[0]?.name ?? 'Front'}}}`,
            afmt: protobufText(cfg.get(2)) || `{{FrontSide}}<hr id="answer">{{${flds[1]?.name ?? 'Back'}}}`,
          };
        });

      const ntConfig = protobufFields(nt.config);
      models[String(id)] = {
        id,
        name,
        type: ntConfig.get(1) === 1 ? 1 : 0,
        mod: Number(nt.mtime_secs ?? Math.floor(Date.now() / 1000)),
        usn: -1,
        sortf: Number(ntConfig.get(2) ?? 0),
        did: 1,
        css: protobufText(ntConfig.get(3)),
        flds: flds.length > 0 ? flds : [{ name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 }],
        tmpls:
          tmpls.length > 0
            ? tmpls
            : [{ name: 'Card 1', ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}<hr id="answer">{{Back}}' }],
      };
    }
  }

  if (Object.keys(decks).length === 0 && tableSet.has('decks')) {
    const deckRows = await srcDb.getAll<Record<string, unknown>>('SELECT * FROM decks');
    const nowSec = Math.floor(Date.now() / 1000);
    for (const d of deckRows) {
      const id = Number(d.id);
      const rawName = String(d.name || 'Imported').replace(/\u001f/g, '::');
      decks[String(id)] = {
        id,
        name: rawName,
        mod: Number(d.mtime_secs ?? nowSec),
        usn: -1,
        conf: 1,
        desc: '',
        collapsed: false,
        dyn: protobufFields(d.kind).has(2) ? 1 : 0,
        newToday: [0, 0],
        revToday: [0, 0],
        lrnToday: [0, 0],
        timeToday: [0, 0],
      };
    }
  }

  return { models, decks, dconf, crt: Number(colRow?.crt ?? 0) };
}

/** First value of each protobuf field; nested messages and strings stay as bytes. */
function readProtobufFields(bytes: Uint8Array): Map<number, number | Uint8Array> {
  const fields = new Map<number, number | Uint8Array>();
  let offset = 0;

  const readVarint = (): number => {
    let val = 0;
    let scale = 1;
    while (offset < bytes.length) {
      const b = bytes[offset++];
      val += (b & 0x7f) * scale; // ids exceed 32 bits, so no bit shifts
      if ((b & 0x80) === 0) break;
      scale *= 128;
    }
    return val;
  };

  while (offset < bytes.length) {
    const tag = readVarint();
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    let value: number | Uint8Array;
    if (wire === 0) {
      value = readVarint();
    } else if (wire === 2) {
      const len = readVarint();
      value = bytes.subarray(offset, offset + len);
      offset += len;
    } else if (wire === 5 || wire === 1) {
      const len = wire === 5 ? 4 : 8;
      value = bytes.subarray(offset, offset + len);
      offset += len;
    } else {
      break;
    }
    if (!fields.has(field)) fields.set(field, value);
  }
  return fields;
}

function protobufFields(blob: unknown): Map<number, number | Uint8Array> {
  return blob instanceof Uint8Array ? readProtobufFields(blob) : new Map();
}

function protobufText(value: number | Uint8Array | undefined): string {
  return value instanceof Uint8Array ? new TextDecoder('utf-8').decode(value) : '';
}

/** Names of the local files that a note's fields show or play. */
export function listReferencedMedia(fields: string): string[] {
  const images = Array.from(fields.matchAll(/src=["']([^"']+)["']/gi), (m) => m[1]);
  const sounds = Array.from(fields.matchAll(/\[sound:([^\]]+)\]/gi), (m) => m[1].trim());
  return [...images.filter((src) => !/^(https?:|data:)/i.test(src)), ...sounds];
}

export async function importApkgBuffer(
  repo: AnkiRepository,
  zipBytes: Uint8Array,
  options?: {
    preserveScheduling?: boolean;
    mediaCallbacks?: MediaStoreCallbacks;
    openTempDb?: (sqliteBytes: Uint8Array) => Promise<SqlDriver>;
  }
): Promise<ApkgImportResult> {
  const archive = unzipSync(zipBytes);

  let sourceFormat: 'anki21b' | 'anki21' | 'anki2';
  let sqliteBytes: Uint8Array;

  if (archive['collection.anki21b']) {
    sourceFormat = 'anki21b';
    const raw = archive['collection.anki21b'];
    sqliteBytes = withoutUnicase(isZstdCompressed(raw) ? zstdDecompress(raw) : raw);
  } else if (archive['collection.anki21']) {
    sourceFormat = 'anki21';
    sqliteBytes = archive['collection.anki21'];
  } else if (archive['collection.anki2']) {
    sourceFormat = 'anki2';
    sqliteBytes = archive['collection.anki2'];
  } else {
    throw new Error('Invalid .apkg/.colpkg archive: no Anki SQLite collection found.');
  }

  const srcDb = options?.openTempDb
    ? await options.openTempDb(sqliteBytes)
    : await openTempMemoryDriver(sqliteBytes);

  let notesImported = 0;
  let notesUpdated = 0;
  let cardsImported = 0;
  let decksImported = 0;
  let mediaFilesImported = 0;
  const noteGuids: string[] = [];

  try {
    const { models, decks, dconf, crt } = await readModelsAndDecksFromSourceDb(srcDb);
    const preserve = Boolean(options?.preserveScheduling);
    if (preserve) await repo.importDeckConfigs(Object.values(dconf));

    // 1. Merge Note Types
    for (const nt of Object.values(models)) {
      await repo.upsertNoteType({
        ...nt,
        id: Number(nt.id),
        usn: -1,
      });
    }

    // 2. Merge Decks (map old deck id -> target deck id)
    const deckIdMap = new Map<number, number>();
    for (const d of Object.values(decks)) {
      const oldId = Number(d.id);
      if (oldId === 1 && Object.keys(decks).length > 1) {
        deckIdMap.set(1, 1);
        continue;
      }
      if (d.dyn === 1) continue; // its cards go back to their home decks below
      const cleanName = String(d.name || 'Imported').replace(/\u001f/g, '::');
      const ensured = await repo.ensureDeck(cleanName, d.desc || '');
      deckIdMap.set(oldId, ensured.id);
      if (preserve && dconf[String(d.conf)]) await repo.setDeckConfigId(ensured.id, d.conf);
      decksImported++;
    }

    // 3. Import Notes & Cards
    const srcNotes = await srcDb.getAll<Record<string, unknown>>('SELECT * FROM notes');
    const srcCards = await srcDb.getAll<Record<string, unknown>>('SELECT * FROM cards');
    const srcRevlogs = options?.preserveScheduling
      ? await srcDb.getAll<Record<string, unknown>>('SELECT * FROM revlog')
      : [];

    const existingGuidRows = await repo.db.getAll<{ id: number; guid: string; mod: number }>('SELECT id, guid, mod FROM notes');
    const existingByGuid = new Map<string, number>();
    const existingMod = new Map<number, number>();
    for (const r of existingGuidRows) {
      existingByGuid.set(String(r.guid), Number(r.id));
      existingMod.set(Number(r.id), Number(r.mod));
    }

    const noteIdMap = new Map<number, number>();
    const cardIdMap = new Map<number, number>();
    const nowMs = Date.now();
    // Review due dates count days from each collection's own creation date.
    const dayShift = repo.getTodayDayIndex(nowMs) - dayIndexSince(crt, nowMs, repo.getMeta().conf.rollover);
    const nowSec = Math.floor(Date.now() / 1000);

    await repo.db.withTransaction(async () => {
      for (const n of srcNotes) {
        const oldNid = Number(n.id);
        const guid = String(n.guid);
        noteGuids.push(guid);
        const existingNid = existingByGuid.get(guid);

        if (existingNid) {
          noteIdMap.set(oldNid, existingNid);
          if (Number(n.mod ?? 0) <= (existingMod.get(existingNid) ?? 0)) continue;
          await repo.db.run(
            `UPDATE notes SET mod = ?, usn = -1, tags = ?, flds = ?, sfld = ?, csum = ? WHERE id = ?`,
            [nowSec, String(n.tags ?? ''), String(n.flds ?? ''), String(n.sfld ?? ''), Number(n.csum ?? 0), existingNid]
          );
          notesUpdated++;
        } else {
          // Avoid primary key collision
          const clash = await repo.db.getFirst<{ id: number }>('SELECT id FROM notes WHERE id = ?', [oldNid]);
          const newNid = clash ? generateUniqueId() : oldNid;
          await repo.db.run(
            `INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
             VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?)`,
            [
              newNid,
              guid,
              Number(n.mid),
              Number(n.mod ?? nowSec),
              String(n.tags ?? ''),
              String(n.flds ?? ''),
              String(n.sfld ?? ''),
              Number(n.csum ?? 0),
              Number(n.flags ?? 0),
              String(n.data ?? ''),
            ]
          );
          noteIdMap.set(oldNid, newNid);
          existingByGuid.set(guid, newNid);
          notesImported++;
        }
      }

      for (const c of srcCards) {
        const oldCid = Number(c.id);
        const targetNid = noteIdMap.get(Number(c.nid));
        if (!targetNid) continue;
        const borrowed = Number(c.odid ?? 0) > 0;
        const targetDid = deckIdMap.get(Number(borrowed ? c.odid : c.did)) ?? 1;
        const type = Number(c.type ?? 0);
        const sourceDue = Number((borrowed ? c.odue : c.due) ?? 0);
        const dueIsDay = type === 2 || (type !== 0 && sourceDue < 1000000000);
        const ord = Number(c.ord ?? 0);

        // Skip if note+ord card already exists
        const dupCard = await repo.db.getFirst<{ id: number }>(
          'SELECT id FROM cards WHERE nid = ? AND ord = ?',
          [targetNid, ord]
        );
        if (dupCard) {
          cardIdMap.set(oldCid, Number(dupCard.id));
          continue;
        }

        const clash = await repo.db.getFirst<{ id: number }>('SELECT id FROM cards WHERE id = ?', [oldCid]);
        const newCid = clash ? generateUniqueId() : oldCid;

        await repo.db.run(
          `INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
           VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newCid,
            targetNid,
            targetDid,
            ord,
            nowSec,
            preserve ? type : 0,
            preserve ? Number(c.queue ?? 0) : 0,
            preserve ? sourceDue + (dueIsDay ? dayShift : 0) : repo.takeNextPosition(),
            preserve ? Number(c.ivl ?? 0) : 0,
            preserve ? Number(c.factor ?? 0) : 0,
            preserve ? Number(c.reps ?? 0) : 0,
            preserve ? Number(c.lapses ?? 0) : 0,
            preserve ? Number(c.left ?? 0) : 0,
            0,
            0,
            Number(c.flags ?? 0) as CardFlag,
            preserve ? String(c.data || '{}') : '{}',
          ]
        );
        cardIdMap.set(oldCid, newCid);
        cardsImported++;
      }

      if (preserve && srcRevlogs.length > 0) {
        for (const r of srcRevlogs) {
          const targetCid = cardIdMap.get(Number(r.cid));
          if (!targetCid) continue;
          await repo.db.run(
            `INSERT OR IGNORE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)
             VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)`,
            [
              Number(r.id),
              targetCid,
              Number(r.ease) as Rating,
              Number(r.ivl),
              Number(r.lastIvl),
              Number(r.factor),
              Number(r.time),
              Number(r.type),
            ]
          );
        }
      }
    });

    // 4. Extract media files
    const mediaMap = parseMediaMap(archive);
    if (options?.mediaCallbacks) {
      for (const [key, filename] of Object.entries(mediaMap)) {
        const rawMedia = archive[key];
        if (!rawMedia) continue;
        const fileData =
          sourceFormat === 'anki21b' && isZstdCompressed(rawMedia) ? zstdDecompress(rawMedia) : rawMedia;
        await options.mediaCallbacks.saveMediaFile(filename, fileData);
        mediaFilesImported++;
      }
    }
  } finally {
    await srcDb.close();
  }

  await repo.saveMeta();
  return {
    notesImported,
    notesUpdated,
    cardsImported,
    decksImported,
    mediaFilesImported,
    sourceFormat,
    noteGuids,
  };
}

export async function exportApkgBuffer(
  repo: AnkiRepository,
  options?: {
    deckId?: number; // omit for full .colpkg export
    includeScheduling?: boolean;
    mediaCallbacks?: MediaStoreCallbacks;
  }
): Promise<Uint8Array> {
  const includeScheduling = options?.includeScheduling ?? true;
  const exportDb = await openTempMemoryDriver();

  try {
    await exportDb.exec(ANKI_SCHEMA_SQL);

    const meta = repo.getMeta();
    const deckIds =
      typeof options?.deckId === 'number'
        ? repo.getDeckAndSubdeckIds(options.deckId)
        : repo.getDecks().filter((d) => d.dyn === 0).map((d) => d.id);
    const deckIdSet = new Set(deckIds);

    const exportedDecks: Record<string, AnkiDeck> = {};
    for (const d of repo.getDecks()) {
      if (deckIdSet.has(d.id) || d.id === 1) {
        exportedDecks[String(d.id)] = d;
      }
    }

    // Cards borrowed by a filtered deck are exported from their home deck.
    const placeholders = deckIds.map(() => '?').join(',');
    const inDecks = `(CASE WHEN odid > 0 THEN odid ELSE did END) IN (${placeholders})`;
    const cardRows = await repo.db.getAll<Record<string, unknown>>(`SELECT * FROM cards WHERE ${inDecks}`, deckIds);
    const noteRows = await repo.db.getAll<Record<string, unknown>>(
      `SELECT * FROM notes WHERE id IN (SELECT nid FROM cards WHERE ${inDecks})`,
      deckIds
    );

    const usedModelIds = new Set(noteRows.map((n) => Number(n.mid)));
    const exportedModels: Record<string, NoteType> = {};
    for (const nt of repo.getNoteTypes()) {
      if (usedModelIds.has(nt.id) || typeof options?.deckId !== 'number') {
        exportedModels[String(nt.id)] = nt;
      }
    }

    const exportedDconf: Record<string, DeckConfig> = {};
    for (const dc of repo.getDeckConfigs()) {
      exportedDconf[String(dc.id)] = dc;
    }
    if (Object.keys(exportedDconf).length === 0) {
      Object.assign(exportedDconf, createDefaultDeckConfig(Math.floor(Date.now() / 1000)));
    }

    await exportDb.run(
      `INSERT INTO col (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags)
       VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')`,
      [
        meta.crt,
        Date.now(),
        meta.scm,
        JSON.stringify(meta.conf),
        JSON.stringify(exportedModels),
        JSON.stringify(exportedDecks),
        JSON.stringify(exportedDconf),
      ]
    );

    let exportedPosition = 1;
    const referencedMedia = new Set<string>();

    await exportDb.withTransaction(async () => {
      for (const n of noteRows) {
        const flds = String(n.flds ?? '');
        for (const filename of listReferencedMedia(flds)) referencedMedia.add(filename);

        await exportDb.run(
          `INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
           VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?)`,
          [
            Number(n.id),
            String(n.guid),
            Number(n.mid),
            Number(n.mod),
            String(n.tags),
            flds,
            String(n.sfld),
            Number(n.csum),
            Number(n.flags),
            String(n.data),
          ]
        );
      }

      for (const c of cardRows) {
        const cid = Number(c.id);
        const borrowed = Number(c.odid) > 0;
        await exportDb.run(
          `INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
           VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            cid,
            Number(c.nid),
            Number(borrowed ? c.odid : c.did),
            Number(c.ord),
            Number(c.mod),
            includeScheduling ? Number(c.type) : 0,
            includeScheduling ? Number(c.queue) : 0,
            includeScheduling ? Number(borrowed ? c.odue : c.due) : exportedPosition++,
            includeScheduling ? Number(c.ivl) : 0,
            includeScheduling ? Number(c.factor) : 0,
            includeScheduling ? Number(c.reps) : 0,
            includeScheduling ? Number(c.lapses) : 0,
            includeScheduling ? Number(c.left) : 0,
            0,
            0,
            Number(c.flags),
            includeScheduling ? String(c.data || '{}') : '{}',
          ]
        );
      }

      if (includeScheduling) {
        const revRows = await repo.db.getAll<Record<string, unknown>>(
          `SELECT * FROM revlog WHERE cid IN (SELECT id FROM cards WHERE ${inDecks})`,
          deckIds
        );
        for (const r of revRows) {
          await exportDb.run(
            `INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)
             VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)`,
            [
              Number(r.id),
              Number(r.cid),
              Number(r.ease),
              Number(r.ivl),
              Number(r.lastIvl),
              Number(r.factor),
              Number(r.time),
              Number(r.type),
            ]
          );
        }
      }
    });

    const sqliteBytes = await exportDb.serialize();
    const files: Record<string, Uint8Array> = {
      'collection.anki21': sqliteBytes,
      'collection.anki2': sqliteBytes,
    };

    const mediaMap: Record<string, string> = {};
    if (options?.mediaCallbacks?.readMediaFile) {
      let idx = 0;
      for (const filename of referencedMedia) {
        const blob = await options.mediaCallbacks.readMediaFile(filename);
        if (blob) {
          mediaMap[String(idx)] = filename;
          files[String(idx)] = blob;
          idx++;
        }
      }
    }
    files['media'] = strToU8(JSON.stringify(mediaMap));

    return zipSync(files, { level: 6 });
  } finally {
    await exportDb.close();
  }
}

/** Packs media the way an .apkg does, so that a large deck can travel in several small files. */
export function zipMedia(files: [filename: string, data: Uint8Array][]): Uint8Array {
  const entries = files.map(([, data], i) => [String(i), data] as const);
  const names = files.map(([filename], i) => [String(i), filename] as const);
  return zipSync(
    { ...Object.fromEntries(entries), media: strToU8(JSON.stringify(Object.fromEntries(names))) },
    { level: 0 } // images and audio are already compressed
  );
}

export async function importMediaZip(bytes: Uint8Array, mediaCallbacks: MediaStoreCallbacks): Promise<void> {
  const archive = unzipSync(bytes);
  for (const [key, filename] of Object.entries(parseMediaMap(archive))) {
    await mediaCallbacks.saveMediaFile(filename, archive[key]);
  }
}

const COLLECTION_TABLES = {
  notes: 'id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data',
  cards: 'id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data',
  revlog: 'id, cid, usn, ease, ivl, lastIvl, factor, time, type',
};

export async function restoreBackupBuffer(
  repo: AnkiRepository,
  colpkgBytes: Uint8Array,
  mediaCallbacks: MediaStoreCallbacks
): Promise<void> {
  await replaceCollection(repo, unzipSync(colpkgBytes)['collection.anki21']);
  await importMediaZip(colpkgBytes, mediaCallbacks);
}

/** Replaces notes, cards, decks and history with those of another collection, keeping every id. */
async function replaceCollection(repo: AnkiRepository, sqliteBytes: Uint8Array): Promise<void> {
  const srcDb = await openTempMemoryDriver(sqliteBytes);
  try {
    const col = await srcDb.getFirst<Record<string, unknown>>('SELECT * FROM col');
    if (!col || !String(col.models)) throw new Error('This backup is in a format Kardo cannot read.');

    await repo.db.withTransaction(async () => {
      await repo.db.run('DELETE FROM graves');
      for (const [table, columnList] of Object.entries(COLLECTION_TABLES)) {
        const columns = columnList.split(', ');
        const rows = await srcDb.getAll<Record<string, string | number>>(`SELECT ${columnList} FROM ${table}`);
        await repo.db.run(`DELETE FROM ${table}`);
        for (const row of rows) {
          await repo.db.run(
            `INSERT INTO ${table} (${columnList}) VALUES (${columns.map(() => '?').join(', ')})`,
            columns.map((c) => row[c])
          );
        }
      }
      await repo.db.run(
        `UPDATE col SET crt = ?, mod = ?, scm = ?, usn = ?, ls = ?, conf = ?, models = ?, decks = ?, dconf = ? WHERE id = 1`,
        [col.crt, col.mod, col.scm, col.usn, col.mod, col.conf, col.models, col.decks, col.dconf] as (string | number)[]
      );
    });
    await repo.reloadMeta();
  } finally {
    await srcDb.close();
  }
}

export type { AnkiCard, AnkiNote, RevlogEntry };
export { FIELD_SEPARATOR };
