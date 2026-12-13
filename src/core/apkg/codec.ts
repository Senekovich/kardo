import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decompress as zstdDecompress } from 'fzstd';
import { openTempMemoryDriver, type SqlDriver } from '../database/driver';
import { AnkiRepository, FIELD_SEPARATOR } from '../database/repository';
import { ANKI_SCHEMA_SQL, createDefaultDeckConfig } from '../database/schema';
import type { AnkiCard, AnkiDeck, AnkiNote, CardFlag, DeckConfig, NoteType, Rating, RevlogEntry } from '../types';

export interface ApkgImportResult {
  notesImported: number;
  notesUpdated: number;
  cardsImported: number;
  decksImported: number;
  mediaFilesImported: number;
  sourceFormat: 'anki21b' | 'anki21' | 'anki2';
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
          // Template config in v18 is a small protobuf containing qfmt (field 1) and afmt (field 2)
          const cfg = t.config instanceof Uint8Array ? extractProtobufStrings(t.config) : [];
          return {
            name: String(t.name || `Card ${Number(t.ord) + 1}`),
            ord: Number(t.ord),
            qfmt: cfg[0] || `{{${flds[0]?.name ?? 'Front'}}}`,
            afmt: cfg[1] || `{{FrontSide}}<hr id="answer">{{${flds[1]?.name ?? 'Back'}}}`,
          };
        });

      const isCloze = /cloze/i.test(name) || tmpls.some((t) => /\{\{cloze:/i.test(t.qfmt));
      models[String(id)] = {
        id,
        name,
        type: isCloze ? 1 : 0,
        mod: Number(nt.mtime_secs ?? Math.floor(Date.now() / 1000)),
        usn: -1,
        sortf: 0,
        did: 1,
        css: '',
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
        dyn: 0,
        newToday: [0, 0],
        revToday: [0, 0],
        lrnToday: [0, 0],
        timeToday: [0, 0],
      };
    }
  }

  return { models, decks, dconf };
}

function extractProtobufStrings(bytes: Uint8Array): string[] {
  const decoder = new TextDecoder('utf-8');
  const results: string[] = [];
  let offset = 0;

  const readVarint = (): number => {
    let val = 0;
    let shift = 0;
    while (offset < bytes.length) {
      const b = bytes[offset++];
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    return val >>> 0;
  };

  while (offset < bytes.length) {
    const tag = readVarint();
    const wire = tag & 0x07;
    if (wire === 2) {
      const len = readVarint();
      if (offset + len > bytes.length) break;
      results.push(decoder.decode(bytes.subarray(offset, offset + len)));
      offset += len;
    } else if (wire === 0) {
      readVarint();
    } else if (wire === 5) {
      offset += 4;
    } else if (wire === 1) {
      offset += 8;
    } else {
      break;
    }
  }
  return results;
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
    sqliteBytes = isZstdCompressed(raw) ? zstdDecompress(raw) : raw;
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

  try {
    const { models, decks } = await readModelsAndDecksFromSourceDb(srcDb);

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
      const cleanName = String(d.name || 'Imported').replace(/\u001f/g, '::');
      const ensured = await repo.ensureDeck(cleanName, d.desc || '');
      deckIdMap.set(oldId, ensured.id);
      decksImported++;
    }

    // 3. Import Notes & Cards
    const srcNotes = await srcDb.getAll<Record<string, unknown>>('SELECT * FROM notes');
    const srcCards = await srcDb.getAll<Record<string, unknown>>('SELECT * FROM cards');
    const srcRevlogs = options?.preserveScheduling
      ? await srcDb.getAll<Record<string, unknown>>('SELECT * FROM revlog')
      : [];

    const existingGuidRows = await repo.db.getAll<{ id: number; guid: string }>('SELECT id, guid FROM notes');
    const existingByGuid = new Map<string, number>();
    for (const r of existingGuidRows) {
      existingByGuid.set(String(r.guid), Number(r.id));
    }

    const noteIdMap = new Map<number, number>();
    const cardIdMap = new Map<number, number>();
    const preserve = Boolean(options?.preserveScheduling);
    const nowSec = Math.floor(Date.now() / 1000);

    await repo.db.withTransaction(async () => {
      for (const n of srcNotes) {
        const oldNid = Number(n.id);
        const guid = String(n.guid);
        const existingNid = existingByGuid.get(guid);

        if (existingNid) {
          await repo.db.run(
            `UPDATE notes SET mod = ?, usn = -1, tags = ?, flds = ?, sfld = ?, csum = ? WHERE id = ?`,
            [nowSec, String(n.tags ?? ''), String(n.flds ?? ''), String(n.sfld ?? ''), Number(n.csum ?? 0), existingNid]
          );
          noteIdMap.set(oldNid, existingNid);
          notesUpdated++;
        } else {
          // Avoid primary key collision
          const clash = await repo.db.getFirst<{ id: number }>('SELECT id FROM notes WHERE id = ?', [oldNid]);
          const newNid = clash ? Date.now() + Math.floor(Math.random() * 100000) : oldNid;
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
        const targetDid = deckIdMap.get(Number(c.did)) ?? 1;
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
        const newCid = clash ? Date.now() + Math.floor(Math.random() * 100000) : oldCid;

        await repo.db.run(
          `INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
           VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newCid,
            targetNid,
            targetDid,
            ord,
            nowSec,
            preserve ? Number(c.type ?? 0) : 0,
            preserve ? Number(c.queue ?? 0) : 0,
            preserve ? Number(c.due ?? 1) : repo.getMeta().conf.nextPos++,
            preserve ? Number(c.ivl ?? 0) : 0,
            preserve ? Number(c.factor ?? 0) : 0,
            preserve ? Number(c.reps ?? 0) : 0,
            preserve ? Number(c.lapses ?? 0) : 0,
            preserve ? Number(c.left ?? 0) : 0,
            preserve ? Number(c.odue ?? 0) : 0,
            preserve ? Number(c.odid ?? 0) : 0,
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

  await repo.reloadMeta();
  return {
    notesImported,
    notesUpdated,
    cardsImported,
    decksImported,
    mediaFilesImported,
    sourceFormat,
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
        : repo.getDecks().map((d) => d.id);
    const deckIdSet = new Set(deckIds);

    const exportedDecks: Record<string, AnkiDeck> = {};
    for (const d of repo.getDecks()) {
      if (deckIdSet.has(d.id) || d.id === 1) {
        exportedDecks[String(d.id)] = d;
      }
    }

    const placeholders = deckIds.map(() => '?').join(',');
    const cardRows =
      deckIds.length > 0
        ? await repo.db.getAll<Record<string, unknown>>(
            `SELECT * FROM cards WHERE did IN (${placeholders})`,
            deckIds
          )
        : [];

    const noteIds = Array.from(new Set(cardRows.map((c) => Number(c.nid))));
    const notePlaceholders = noteIds.map(() => '?').join(',');
    const noteRows =
      noteIds.length > 0
        ? await repo.db.getAll<Record<string, unknown>>(
            `SELECT * FROM notes WHERE id IN (${notePlaceholders})`,
            noteIds
          )
        : [];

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

    const referencedMedia = new Set<string>();
    const imgRegex = /src=["']([^"']+)["']/gi;
    const soundRegex = /\[sound:([^\]]+)\]/gi;

    await exportDb.withTransaction(async () => {
      for (const n of noteRows) {
        const flds = String(n.flds ?? '');
        let m: RegExpExecArray | null;
        while ((m = imgRegex.exec(flds)) !== null) {
          if (!/^(https?:|data:)/i.test(m[1])) referencedMedia.add(m[1]);
        }
        while ((m = soundRegex.exec(flds)) !== null) {
          referencedMedia.add(m[1].trim());
        }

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

      const exportedCids: number[] = [];
      for (const c of cardRows) {
        const cid = Number(c.id);
        exportedCids.push(cid);
        await exportDb.run(
          `INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
           VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            cid,
            Number(c.nid),
            Number(c.did),
            Number(c.ord),
            Number(c.mod),
            includeScheduling ? Number(c.type) : 0,
            includeScheduling ? Number(c.queue) : 0,
            includeScheduling ? Number(c.due) : cid,
            includeScheduling ? Number(c.ivl) : 0,
            includeScheduling ? Number(c.factor) : 0,
            includeScheduling ? Number(c.reps) : 0,
            includeScheduling ? Number(c.lapses) : 0,
            includeScheduling ? Number(c.left) : 0,
            includeScheduling ? Number(c.odue) : 0,
            includeScheduling ? Number(c.odid) : 0,
            Number(c.flags),
            includeScheduling ? String(c.data || '{}') : '{}',
          ]
        );
      }

      if (includeScheduling && exportedCids.length > 0) {
        const cidPlaceholders = exportedCids.map(() => '?').join(',');
        const revRows = await repo.db.getAll<Record<string, unknown>>(
          `SELECT * FROM revlog WHERE cid IN (${cidPlaceholders})`,
          exportedCids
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

export type { AnkiCard, AnkiNote, RevlogEntry };
export { FIELD_SEPARATOR };
