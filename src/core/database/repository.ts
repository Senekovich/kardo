import type {
  AnkiCard,
  AnkiDeck,
  AnkiNote,
  AppPreferences,
  CardFlag,
  CardWithNote,
  CollectionMeta,
  DailyReviewStat,
  DeckConfig,
  DeckTreeNode,
  GraveType,
  NoteType,
  Rating,
  RevlogEntry,
  StudyCounts,
  StudyStats,
  UndoRecord,
} from '../types';
import { answerCard, parseFsrsData, rescheduleCardsWithFsrs } from '../scheduler/scheduler';
import type { SqlDriver } from './driver';
import {
  ANKI_SCHEMA_SQL,
  DEFAULT_BASIC_MODEL_ID,
  DEFAULT_CLOZE_MODEL_ID,
  DEFAULT_PREFERENCES,
  DEFAULT_TYPE_MODEL_ID,
  createDefaultCollectionConf,
  createDefaultDeckConfig,
  createDefaultDecks,
  createDefaultNoteTypes,
} from './schema';

export const FIELD_SEPARATOR = '\u001f';
const DAY_SECONDS = 86400;

let idCounter = 0;

export function generateUniqueId(nowMs = Date.now()): number {
  idCounter = (idCounter + 1) % 1000;
  return nowMs * 1 + idCounter;
}

export function generateGuid(): string {
  const alphabet =
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+,-./:;<=>?@[]^_`{|}~';
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function stripHtml(input: string): string {
  return input
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeFieldChecksum(sortField: string): number {
  const clean = stripHtml(sortField);
  // Deterministic 32-bit unsigned FNV-1a checksum matching Anki integer column bounds
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function extractClozeOrdinals(fields: string[]): number[] {
  const combined = fields.join(' ');
  const regex = /\{\{c(\d+)::/gi;
  const set = new Set<number>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(combined)) !== null) {
    const idx = parseInt(match[1], 10);
    if (idx >= 1) set.add(idx - 1);
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function normalizeStartOfDay(nowMs: number, rolloverHour = 4): number {
  const d = new Date(nowMs);
  d.setHours(rolloverHour, 0, 0, 0);
  if (d.getTime() > nowMs) {
    d.setDate(d.getDate() - 1);
  }
  return Math.floor(d.getTime() / 1000);
}

export class AnkiRepository {
  public readonly db: SqlDriver;
  private meta!: CollectionMeta;
  private models: Record<string, NoteType> = {};
  private decks: Record<string, AnkiDeck> = {};
  private dconf: Record<string, DeckConfig> = {};

  constructor(db: SqlDriver) {
    this.db = db;
  }

  async init(seedStarterDeck = false): Promise<void> {
    await this.db.exec(ANKI_SCHEMA_SQL);
    const existing = await this.db.getFirst<Record<string, unknown>>('SELECT * FROM col WHERE id = 1');

    if (!existing) {
      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);
      const crt = normalizeStartOfDay(nowMs, 4);
      const conf = createDefaultCollectionConf();
      const models = createDefaultNoteTypes(nowSec);
      const decks = createDefaultDecks(nowSec);
      const dconf = createDefaultDeckConfig(nowSec);

      await this.db.run(
        `INSERT INTO col (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags)
         VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')`,
        [
          crt,
          nowMs,
          nowMs,
          JSON.stringify(conf),
          JSON.stringify(models),
          JSON.stringify(decks),
          JSON.stringify(dconf),
        ]
      );

      await this.reloadMeta();
      if (seedStarterDeck) {
        await this.seedStarterContent();
      }
    } else {
      await this.reloadMeta();
    }
  }

  async reloadMeta(): Promise<void> {
    const row = await this.db.getFirst<Record<string, unknown>>('SELECT * FROM col WHERE id = 1');
    if (!row) throw new Error('Collection metadata row missing');

    const rawConf = JSON.parse(String(row.conf || '{}'));
    const defaultConf = createDefaultCollectionConf();

    this.meta = {
      id: Number(row.id),
      crt: Number(row.crt),
      mod: Number(row.mod),
      scm: Number(row.scm),
      ver: Number(row.ver),
      dty: Number(row.dty),
      usn: Number(row.usn),
      ls: Number(row.ls),
      conf: { ...defaultConf, ...rawConf },
    };

    this.models = JSON.parse(String(row.models || '{}'));
    this.decks = JSON.parse(String(row.decks || '{}'));
    const parsedDconf = JSON.parse(String(row.dconf || '{}'));
    const fallbackConf = createDefaultDeckConfig(Math.floor(Date.now() / 1000))['1'];

    this.dconf = {};
    for (const [k, v] of Object.entries(parsedDconf)) {
      const dc = v as Partial<DeckConfig>;
      this.dconf[k] = {
        ...fallbackConf,
        ...dc,
        new: { ...fallbackConf.new, ...(dc.new ?? {}) },
        rev: { ...fallbackConf.rev, ...(dc.rev ?? {}) },
        lapse: { ...fallbackConf.lapse, ...(dc.lapse ?? {}) },
        fsrs: { ...fallbackConf.fsrs, ...(dc.fsrs ?? {}) },
      };
    }
    if (!this.dconf['1']) {
      this.dconf['1'] = fallbackConf;
    }
  }

  private async saveMeta(touchMod = true): Promise<void> {
    if (touchMod) {
      this.meta.mod = Date.now();
    }
    await this.db.run(
      `UPDATE col SET crt = ?, mod = ?, scm = ?, ver = ?, dty = ?, usn = ?, ls = ?, conf = ?, models = ?, decks = ?, dconf = ? WHERE id = 1`,
      [
        this.meta.crt,
        this.meta.mod,
        this.meta.scm,
        this.meta.ver,
        this.meta.dty,
        this.meta.usn,
        this.meta.ls,
        JSON.stringify(this.meta.conf),
        JSON.stringify(this.models),
        JSON.stringify(this.decks),
        JSON.stringify(this.dconf),
      ]
    );
  }

  getMeta(): CollectionMeta {
    return this.meta;
  }

  getTodayDayIndex(nowMs = Date.now()): number {
    const startSec = normalizeStartOfDay(nowMs, this.meta.conf.rollover ?? 4);
    return Math.max(0, Math.floor((startSec - this.meta.crt) / DAY_SECONDS));
  }

  // --- Preferences ---

  async getPreferences(): Promise<AppPreferences> {
    const row = await this.db.getFirst<{ value: string }>(
      `SELECT value FROM kardo_meta WHERE key = 'preferences'`
    );
    if (!row?.value) return { ...DEFAULT_PREFERENCES };
    try {
      const parsed = JSON.parse(row.value) as Partial<AppPreferences>;
      return {
        ...DEFAULT_PREFERENCES,
        ...parsed,
        gestures: { ...DEFAULT_PREFERENCES.gestures, ...(parsed.gestures ?? {}) },
        sync: { ...DEFAULT_PREFERENCES.sync, ...(parsed.sync ?? {}) },
      };
    } catch {
      return { ...DEFAULT_PREFERENCES };
    }
  }

  async savePreferences(prefs: AppPreferences): Promise<void> {
    await this.db.run(
      `INSERT INTO kardo_meta (key, value) VALUES ('preferences', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [JSON.stringify(prefs)]
    );
  }

  async getKv(key: string): Promise<string | null> {
    const row = await this.db.getFirst<{ value: string }>(`SELECT value FROM kardo_meta WHERE key = ?`, [key]);
    return row?.value ?? null;
  }

  async setKv(key: string, value: string): Promise<void> {
    await this.db.run(
      `INSERT INTO kardo_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value]
    );
  }

  // --- Note Types ---

  getNoteTypes(): NoteType[] {
    return Object.values(this.models).sort((a, b) => a.name.localeCompare(b.name));
  }

  getNoteType(mid: number): NoteType | undefined {
    return this.models[String(mid)];
  }

  async upsertNoteType(nt: NoteType): Promise<void> {
    this.models[String(nt.id)] = {
      ...nt,
      mod: Math.floor(Date.now() / 1000),
      usn: -1,
    };
    await this.saveMeta();
  }

  // --- Deck Configs ---

  getDeckConfigs(): DeckConfig[] {
    return Object.values(this.dconf).sort((a, b) => a.id - b.id);
  }

  getDeckConfig(confId: number): DeckConfig {
    return this.dconf[String(confId)] ?? this.dconf['1'];
  }

  getDeckConfigForDeck(did: number): DeckConfig {
    const deck = this.decks[String(did)];
    return this.getDeckConfig(deck?.conf ?? 1);
  }

  async saveDeckConfig(config: DeckConfig): Promise<void> {
    this.dconf[String(config.id)] = {
      ...config,
      mod: Math.floor(Date.now() / 1000),
      usn: -1,
    };
    await this.saveMeta();
  }

  async createDeckConfig(name: string, cloneFromId = 1): Promise<DeckConfig> {
    const base = this.getDeckConfig(cloneFromId);
    const id = generateUniqueId();
    const created: DeckConfig = {
      ...JSON.parse(JSON.stringify(base)),
      id,
      name,
      mod: Math.floor(Date.now() / 1000),
      usn: -1,
    };
    this.dconf[String(id)] = created;
    await this.saveMeta();
    return created;
  }

  // --- Decks ---

  getDecks(): AnkiDeck[] {
    return Object.values(this.decks).sort((a, b) => a.name.localeCompare(b.name));
  }

  getDeck(did: number): AnkiDeck | undefined {
    return this.decks[String(did)];
  }

  getDeckByName(name: string): AnkiDeck | undefined {
    const lower = name.trim().toLowerCase();
    return Object.values(this.decks).find((d) => d.name.toLowerCase() === lower);
  }

  getDeckAndSubdeckIds(did: number): number[] {
    const root = this.decks[String(did)];
    if (!root) return [did];
    const prefix = `${root.name}::`;
    return Object.values(this.decks)
      .filter((d) => d.id === did || d.name.startsWith(prefix))
      .map((d) => d.id);
  }

  async ensureDeck(name: string, desc = ''): Promise<AnkiDeck> {
    const clean = name
      .split('::')
      .map((s) => s.trim())
      .filter(Boolean)
      .join('::');
    if (!clean) throw new Error('Deck name cannot be empty');

    // Ensure intermediate parent decks exist (matching AnkiDroid behavior)
    const parts = clean.split('::');
    let currentPath = '';
    let result!: AnkiDeck;
    const nowSec = Math.floor(Date.now() / 1000);

    for (let i = 0; i < parts.length; i++) {
      currentPath = i === 0 ? parts[0] : `${currentPath}::${parts[i]}`;
      const existing = this.getDeckByName(currentPath);
      if (existing) {
        result = existing;
      } else {
        const id = generateUniqueId(Date.now() + i);
        const deck: AnkiDeck = {
          id,
          name: currentPath,
          mod: nowSec,
          usn: -1,
          conf: 1,
          desc: i === parts.length - 1 ? desc : '',
          collapsed: false,
          dyn: 0,
          newToday: [0, 0],
          revToday: [0, 0],
          lrnToday: [0, 0],
          timeToday: [0, 0],
        };
        this.decks[String(id)] = deck;
        result = deck;
      }
    }

    await this.saveMeta();
    return result;
  }

  async renameDeck(did: number, newName: string): Promise<void> {
    const deck = this.decks[String(did)];
    if (!deck) return;
    const oldName = deck.name;
    const clean = newName.trim();
    if (!clean) throw new Error('Deck name cannot be empty');

    const nowSec = Math.floor(Date.now() / 1000);
    for (const d of Object.values(this.decks)) {
      if (d.id === did) {
        d.name = clean;
        d.mod = nowSec;
        d.usn = -1;
      } else if (d.name.startsWith(`${oldName}::`)) {
        d.name = `${clean}${d.name.slice(oldName.length)}`;
        d.mod = nowSec;
        d.usn = -1;
      }
    }
    await this.saveMeta();
  }

  async setDeckCollapsed(did: number, collapsed: boolean): Promise<void> {
    const deck = this.decks[String(did)];
    if (!deck) return;
    deck.collapsed = collapsed;
    await this.saveMeta(false);
  }

  async setDeckConfigId(did: number, confId: number): Promise<void> {
    const deck = this.decks[String(did)];
    if (!deck) return;
    deck.conf = confId;
    deck.mod = Math.floor(Date.now() / 1000);
    deck.usn = -1;
    await this.saveMeta();
  }

  async deleteDeck(did: number): Promise<void> {
    const ids = this.getDeckAndSubdeckIds(did);
    const placeholders = ids.map(() => '?').join(',');

    await this.db.withTransaction(async () => {
      const cards = await this.db.getAll<{ id: number; nid: number }>(
        `SELECT id, nid FROM cards WHERE did IN (${placeholders})`,
        ids
      );
      for (const c of cards) {
        await this.recordGrave(c.id, 0);
      }
      await this.db.run(`DELETE FROM cards WHERE did IN (${placeholders})`, ids);

      // Delete orphaned notes that no longer have any cards
      const nids = Array.from(new Set(cards.map((c) => c.nid)));
      for (const nid of nids) {
        const rem = await this.db.getFirst<{ cnt: number }>('SELECT COUNT(*) as cnt FROM cards WHERE nid = ?', [nid]);
        if (!rem || Number(rem.cnt) === 0) {
          await this.db.run('DELETE FROM notes WHERE id = ?', [nid]);
          await this.recordGrave(nid, 1);
        }
      }

      for (const id of ids) {
        if (id !== 1) {
          delete this.decks[String(id)];
          await this.recordGrave(id, 2);
        }
      }
    });

    await this.saveMeta();
  }

  // --- Filtered / Custom Study Decks ---

  async createFilteredDeck(name: string, cardIds: number[], resched = true): Promise<AnkiDeck> {
    const existing = this.getDeckByName(name);
    if (existing && existing.dyn === 1) {
      await this.emptyFilteredDeck(existing.id);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const id = existing ? existing.id : generateUniqueId();
    const deck: AnkiDeck = {
      id,
      name,
      mod: nowSec,
      usn: -1,
      conf: 1,
      desc: 'Custom Study / Filtered Deck',
      collapsed: false,
      dyn: 1,
      resched,
      newToday: [0, 0],
      revToday: [0, 0],
      lrnToday: [0, 0],
      timeToday: [0, 0],
    };
    this.decks[String(id)] = deck;

    await this.db.withTransaction(async () => {
      for (let i = 0; i < cardIds.length; i++) {
        const cid = cardIds[i];
        await this.db.run(
          `UPDATE cards SET odid = CASE WHEN odid = 0 THEN did ELSE odid END,
                            odue = CASE WHEN odid = 0 THEN due ELSE odue END,
                            did = ?, due = ?, mod = ?, usn = -1
           WHERE id = ? AND queue >= 0`,
          [id, i + 1, nowSec, cid]
        );
      }
    });

    await this.saveMeta();
    return deck;
  }

  async emptyFilteredDeck(did: number): Promise<void> {
    const nowSec = Math.floor(Date.now() / 1000);
    await this.db.run(
      `UPDATE cards SET did = CASE WHEN odid > 0 THEN odid ELSE 1 END,
                        due = CASE WHEN odid > 0 THEN odue ELSE due END,
                        odid = 0, odue = 0, mod = ?, usn = -1
       WHERE did = ?`,
      [nowSec, did]
    );
  }

  // --- Notes & Cards ---

  async addNote(params: {
    deckId: number;
    noteTypeId: number;
    fields: string[];
    tags?: string[];
    guid?: string;
  }): Promise<{ note: AnkiNote; cards: AnkiCard[] }> {
    const noteType = this.models[String(params.noteTypeId)];
    if (!noteType) throw new Error(`Note type ${params.noteTypeId} not found`);

    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const nid = generateUniqueId(nowMs);
    const normalizedFields = noteType.flds.map((_, idx) => params.fields[idx] ?? '');
    const sfld = stripHtml(normalizedFields[noteType.sortf] ?? normalizedFields[0] ?? '');
    const csum = computeFieldChecksum(sfld);
    const cleanTags = Array.from(new Set((params.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    const tagsStr = cleanTags.length > 0 ? ` ${cleanTags.join(' ')} ` : '';

    const note: AnkiNote = {
      id: nid,
      guid: params.guid ?? generateGuid(),
      mid: noteType.id,
      mod: nowSec,
      usn: -1,
      tags: cleanTags,
      flds: normalizedFields,
      sfld,
      csum,
      flags: 0,
      data: '',
    };

    const ordinals =
      noteType.type === 1
        ? extractClozeOrdinals(normalizedFields)
        : noteType.tmpls.map((t) => t.ord);

    const effectiveOrdinals = ordinals.length > 0 ? ordinals : [0];
    const cards: AnkiCard[] = [];

    await this.db.withTransaction(async () => {
      await this.db.run(
        `INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          note.id,
          note.guid,
          note.mid,
          note.mod,
          note.usn,
          tagsStr,
          note.flds.join(FIELD_SEPARATOR),
          note.sfld,
          note.csum,
          note.flags,
          note.data,
        ]
      );

      for (let i = 0; i < effectiveOrdinals.length; i++) {
        const ord = effectiveOrdinals[i];
        const duePos = this.meta.conf.nextPos++;
        const card: AnkiCard = {
          id: generateUniqueId(nowMs + i + 1),
          nid: note.id,
          did: params.deckId,
          ord,
          mod: nowSec,
          usn: -1,
          type: 0,
          queue: 0,
          due: duePos,
          ivl: 0,
          factor: 0,
          reps: 0,
          lapses: 0,
          left: 0,
          odue: 0,
          odid: 0,
          flags: 0,
          data: '{}',
        };
        await this.insertCardRow(card);
        cards.push(card);
      }
    });

    await this.saveMeta();
    return { note, cards };
  }

  async updateNote(
    nid: number,
    updates: { fields?: string[]; tags?: string[]; deckId?: number }
  ): Promise<AnkiNote | null> {
    const existing = await this.getNote(nid);
    if (!existing) return null;
    const noteType = this.models[String(existing.mid)];
    if (!noteType) return null;

    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const fields = updates.fields
      ? noteType.flds.map((_, idx) => updates.fields![idx] ?? '')
      : existing.flds;
    const tags = updates.tags
      ? Array.from(new Set(updates.tags.map((t) => t.trim()).filter(Boolean)))
      : existing.tags;
    const tagsStr = tags.length > 0 ? ` ${tags.join(' ')} ` : '';
    const sfld = stripHtml(fields[noteType.sortf] ?? fields[0] ?? '');
    const csum = computeFieldChecksum(sfld);

    await this.db.withTransaction(async () => {
      await this.db.run(
        `UPDATE notes SET mod = ?, usn = -1, tags = ?, flds = ?, sfld = ?, csum = ? WHERE id = ?`,
        [nowSec, tagsStr, fields.join(FIELD_SEPARATOR), sfld, csum, nid]
      );

      if (typeof updates.deckId === 'number') {
        await this.db.run(`UPDATE cards SET did = ?, mod = ?, usn = -1 WHERE nid = ?`, [
          updates.deckId,
          nowSec,
          nid,
        ]);
      }

      // Sync Cloze cards when cloze numbers are added/removed
      if (noteType.type === 1) {
        const desiredOrds = new Set(extractClozeOrdinals(fields));
        if (desiredOrds.size === 0) desiredOrds.add(0);
        const existingCards = await this.getCardsForNote(nid);
        const existingOrds = new Set(existingCards.map((c) => c.ord));
        const targetDeckId = updates.deckId ?? existingCards[0]?.did ?? 1;

        for (const ord of desiredOrds) {
          if (!existingOrds.has(ord)) {
            const card: AnkiCard = {
              id: generateUniqueId(nowMs + ord + 1),
              nid,
              did: targetDeckId,
              ord,
              mod: nowSec,
              usn: -1,
              type: 0,
              queue: 0,
              due: this.meta.conf.nextPos++,
              ivl: 0,
              factor: 0,
              reps: 0,
              lapses: 0,
              left: 0,
              odue: 0,
              odid: 0,
              flags: 0,
              data: '{}',
            };
            await this.insertCardRow(card);
          }
        }
      }
    });

    await this.saveMeta();
    return { ...existing, flds: fields, tags, sfld, csum, mod: nowSec, usn: -1 };
  }

  async deleteNotes(nids: number[]): Promise<void> {
    if (nids.length === 0) return;
    const placeholders = nids.map(() => '?').join(',');
    await this.db.withTransaction(async () => {
      const cards = await this.db.getAll<{ id: number }>(
        `SELECT id FROM cards WHERE nid IN (${placeholders})`,
        nids
      );
      for (const c of cards) {
        await this.recordGrave(c.id, 0);
      }
      for (const nid of nids) {
        await this.recordGrave(nid, 1);
      }
      await this.db.run(`DELETE FROM cards WHERE nid IN (${placeholders})`, nids);
      await this.db.run(`DELETE FROM notes WHERE id IN (${placeholders})`, nids);
    });
    await this.saveMeta();
  }

  private async insertCardRow(card: AnkiCard): Promise<void> {
    await this.db.run(
      `INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        card.id,
        card.nid,
        card.did,
        card.ord,
        card.mod,
        card.usn,
        card.type,
        card.queue,
        card.due,
        card.ivl,
        card.factor,
        card.reps,
        card.lapses,
        card.left,
        card.odue,
        card.odid,
        card.flags,
        card.data,
      ]
    );
  }

  private async updateCardRow(card: AnkiCard): Promise<void> {
    await this.db.run(
      `UPDATE cards SET did = ?, ord = ?, mod = ?, usn = ?, type = ?, queue = ?, due = ?, ivl = ?,
                        factor = ?, reps = ?, lapses = ?, left = ?, odue = ?, odid = ?, flags = ?, data = ?
       WHERE id = ?`,
      [
        card.did,
        card.ord,
        card.mod,
        card.usn,
        card.type,
        card.queue,
        card.due,
        card.ivl,
        card.factor,
        card.reps,
        card.lapses,
        card.left,
        card.odue,
        card.odid,
        card.flags,
        card.data,
        card.id,
      ]
    );
  }

  private async recordGrave(oid: number, type: GraveType): Promise<void> {
    await this.db.run(`INSERT INTO graves (usn, oid, type) VALUES (-1, ?, ?)`, [oid, type]);
  }

  private mapNoteRow(row: Record<string, unknown>): AnkiNote {
    return {
      id: Number(row.id),
      guid: String(row.guid),
      mid: Number(row.mid),
      mod: Number(row.mod),
      usn: Number(row.usn),
      tags: String(row.tags || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean),
      flds: String(row.flds || '').split(FIELD_SEPARATOR),
      sfld: String(row.sfld || ''),
      csum: Number(row.csum),
      flags: Number(row.flags),
      data: String(row.data || ''),
    };
  }

  private mapCardRow(row: Record<string, unknown>): AnkiCard {
    return {
      id: Number(row.id),
      nid: Number(row.nid),
      did: Number(row.did),
      ord: Number(row.ord),
      mod: Number(row.mod),
      usn: Number(row.usn),
      type: Number(row.type) as AnkiCard['type'],
      queue: Number(row.queue) as AnkiCard['queue'],
      due: Number(row.due),
      ivl: Number(row.ivl),
      factor: Number(row.factor),
      reps: Number(row.reps),
      lapses: Number(row.lapses),
      left: Number(row.left),
      odue: Number(row.odue),
      odid: Number(row.odid),
      flags: Number(row.flags) as CardFlag,
      data: String(row.data || '{}'),
    };
  }

  async getNote(nid: number): Promise<AnkiNote | null> {
    const row = await this.db.getFirst<Record<string, unknown>>('SELECT * FROM notes WHERE id = ?', [nid]);
    return row ? this.mapNoteRow(row) : null;
  }

  async getCard(cid: number): Promise<AnkiCard | null> {
    const row = await this.db.getFirst<Record<string, unknown>>('SELECT * FROM cards WHERE id = ?', [cid]);
    return row ? this.mapCardRow(row) : null;
  }

  async getCardsForNote(nid: number): Promise<AnkiCard[]> {
    const rows = await this.db.getAll<Record<string, unknown>>('SELECT * FROM cards WHERE nid = ? ORDER BY ord ASC', [
      nid,
    ]);
    return rows.map((r) => this.mapCardRow(r));
  }

  async getAllCardsWithNotes(): Promise<CardWithNote[]> {
    const cardRows = await this.db.getAll<Record<string, unknown>>('SELECT * FROM cards ORDER BY id DESC');
    const noteRows = await this.db.getAll<Record<string, unknown>>('SELECT * FROM notes');
    const noteMap = new Map<number, AnkiNote>();
    for (const nr of noteRows) {
      const n = this.mapNoteRow(nr);
      noteMap.set(n.id, n);
    }

    const result: CardWithNote[] = [];
    for (const cr of cardRows) {
      const card = this.mapCardRow(cr);
      const note = noteMap.get(card.nid);
      if (!note) continue;
      const noteType = this.models[String(note.mid)] ?? Object.values(this.models)[0];
      const deck = this.decks[String(card.did)] ?? this.decks['1'];
      if (!noteType || !deck) continue;
      result.push({ card, note, noteType, deck });
    }
    return result;
  }

  async getCardRevlog(cid: number): Promise<RevlogEntry[]> {
    const rows = await this.db.getAll<Record<string, unknown>>(
      'SELECT * FROM revlog WHERE cid = ? ORDER BY id DESC',
      [cid]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      cid: Number(r.cid),
      usn: Number(r.usn),
      ease: Number(r.ease) as Rating,
      ivl: Number(r.ivl),
      lastIvl: Number(r.lastIvl),
      factor: Number(r.factor),
      time: Number(r.time),
      type: Number(r.type) as RevlogEntry['type'],
    }));
  }

  // --- Study Queue & Counts ---

  private getTodayCount(pair: [number, number] | undefined, today: number): number {
    if (!pair || pair[0] !== today) return 0;
    return pair[1];
  }

  async unburyIfNewDay(nowMs = Date.now()): Promise<void> {
    const today = this.getTodayDayIndex(nowMs);
    const lastDayStr = await this.getKv('last_unbury_day');
    const lastDay = lastDayStr ? parseInt(lastDayStr, 10) : -1;
    if (lastDay !== today) {
      await this.db.run(
        `UPDATE cards SET queue = CASE type WHEN 0 THEN 0 WHEN 1 THEN 1 WHEN 2 THEN 2 ELSE 1 END, mod = ?, usn = -1
         WHERE queue IN (-2, -3)`,
        [Math.floor(nowMs / 1000)]
      );
      await this.setKv('last_unbury_day', String(today));
    }
  }

  async getDeckCounts(did: number, nowMs = Date.now()): Promise<StudyCounts> {
    const today = this.getTodayDayIndex(nowMs);
    const nowSec = Math.floor(nowMs / 1000);
    const collapseSec = this.meta.conf.collapseTime ?? 1200;
    const ids = this.getDeckAndSubdeckIds(did);
    const placeholders = ids.map(() => '?').join(',');
    const deck = this.decks[String(did)];
    const config = this.getDeckConfigForDeck(did);

    const newRow = await this.db.getFirst<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM cards WHERE did IN (${placeholders}) AND queue = 0`,
      ids
    );
    const learnRow = await this.db.getFirst<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM cards
       WHERE did IN (${placeholders})
         AND ((queue = 1 AND due <= ?) OR (queue = 3 AND due <= ?))`,
      [...ids, nowSec + collapseSec, today]
    );
    const revRow = await this.db.getFirst<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM cards WHERE did IN (${placeholders}) AND queue = 2 AND due <= ?`,
      [...ids, today]
    );
    const totalRow = await this.db.getFirst<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM cards WHERE did IN (${placeholders})`,
      ids
    );

    const newDone = this.getTodayCount(deck?.newToday, today);
    const revDone = this.getTodayCount(deck?.revToday, today);
    const newRemaining = Math.max(0, (config.new.perDay ?? 20) - newDone);
    const revRemaining = Math.max(0, (config.rev.perDay ?? 200) - revDone);

    return {
      newCount: Math.min(Number(newRow?.cnt ?? 0), newRemaining),
      learnCount: Number(learnRow?.cnt ?? 0),
      reviewCount: Math.min(Number(revRow?.cnt ?? 0), revRemaining),
      totalCards: Number(totalRow?.cnt ?? 0),
    };
  }

  async getDeckTree(nowMs = Date.now()): Promise<DeckTreeNode[]> {
    await this.unburyIfNewDay(nowMs);
    const allDecks = this.getDecks();
    const countsById = new Map<number, StudyCounts>();
    for (const d of allDecks) {
      countsById.set(d.id, await this.getDeckCounts(d.id, nowMs));
    }

    // Hide empty Default deck if user has other decks
    const filteredDecks = allDecks.filter((d) => {
      if (d.id === 1 && allDecks.length > 1) {
        return (countsById.get(1)?.totalCards ?? 0) > 0;
      }
      return true;
    });

    const nodeMap = new Map<string, DeckTreeNode>();
    const roots: DeckTreeNode[] = [];

    for (const deck of filteredDecks) {
      const segments = deck.name.split('::');
      const node: DeckTreeNode = {
        deck,
        shortName: segments[segments.length - 1],
        depth: segments.length - 1,
        counts: countsById.get(deck.id) ?? { newCount: 0, learnCount: 0, reviewCount: 0, totalCards: 0 },
        children: [],
      };
      nodeMap.set(deck.name, node);
    }

    for (const node of nodeMap.values()) {
      const idx = node.deck.name.lastIndexOf('::');
      if (idx === -1) {
        roots.push(node);
      } else {
        const parentName = node.deck.name.slice(0, idx);
        const parent = nodeMap.get(parentName);
        if (parent) {
          parent.children.push(node);
        } else {
          roots.push(node);
        }
      }
    }

    return roots;
  }

  async getNextStudyCard(did: number, nowMs = Date.now()): Promise<CardWithNote | null> {
    await this.unburyIfNewDay(nowMs);
    const today = this.getTodayDayIndex(nowMs);
    const nowSec = Math.floor(nowMs / 1000);
    const collapseSec = this.meta.conf.collapseTime ?? 1200;
    const ids = this.getDeckAndSubdeckIds(did);
    const placeholders = ids.map(() => '?').join(',');
    const deck = this.decks[String(did)];
    const config = this.getDeckConfigForDeck(did);

    // 1. Intraday learning due NOW
    let cardRow = await this.db.getFirst<Record<string, unknown>>(
      `SELECT * FROM cards WHERE did IN (${placeholders}) AND queue = 1 AND due <= ? ORDER BY due ASC LIMIT 1`,
      [...ids, nowSec]
    );

    // 2. Interday learning due today
    if (!cardRow) {
      cardRow = await this.db.getFirst<Record<string, unknown>>(
        `SELECT * FROM cards WHERE did IN (${placeholders}) AND queue = 3 AND due <= ? ORDER BY due ASC LIMIT 1`,
        [...ids, today]
      );
    }

    // 3. Review cards due today (respecting daily review limit)
    const revDone = this.getTodayCount(deck?.revToday, today);
    if (!cardRow && revDone < (config.rev.perDay ?? 200)) {
      cardRow = await this.db.getFirst<Record<string, unknown>>(
        `SELECT * FROM cards WHERE did IN (${placeholders}) AND queue = 2 AND due <= ? ORDER BY due ASC, id ASC LIMIT 1`,
        [...ids, today]
      );
    }

    // 4. New cards (respecting daily new limit)
    const newDone = this.getTodayCount(deck?.newToday, today);
    if (!cardRow && newDone < (config.new.perDay ?? 20)) {
      const orderClause = config.new.order === 0 ? 'RANDOM()' : 'due ASC, id ASC';
      cardRow = await this.db.getFirst<Record<string, unknown>>(
        `SELECT * FROM cards WHERE did IN (${placeholders}) AND queue = 0 ORDER BY ${orderClause} LIMIT 1`,
        ids
      );
    }

    // 5. Intraday learning within learn-ahead collapse window
    if (!cardRow) {
      cardRow = await this.db.getFirst<Record<string, unknown>>(
        `SELECT * FROM cards WHERE did IN (${placeholders}) AND queue = 1 AND due <= ? ORDER BY due ASC LIMIT 1`,
        [...ids, nowSec + collapseSec]
      );
    }

    if (!cardRow) return null;
    const card = this.mapCardRow(cardRow);
    const note = await this.getNote(card.nid);
    if (!note) return null;
    const noteType = this.models[String(note.mid)];
    const cardDeck = this.decks[String(card.did)] ?? this.decks['1'];
    if (!noteType || !cardDeck) return null;

    return { card, note, noteType, deck: cardDeck };
  }

  async commitAnswer(params: {
    card: AnkiCard;
    rating: Rating;
    answerDurationMs: number;
    nowMs?: number;
  }): Promise<{ updatedCard: AnkiCard; revlog: RevlogEntry; undo: UndoRecord; isLeech: boolean }> {
    const nowMs = params.nowMs ?? Date.now();
    const today = this.getTodayDayIndex(nowMs);
    const config = this.getDeckConfigForDeck(params.card.did);
    const { option, revlog } = answerCard(
      params.card,
      params.rating,
      config,
      nowMs,
      today,
      params.answerDurationMs
    );

    const wasNew = params.card.queue === 0;
    const wasReview = params.card.queue === 2;
    const wasLearn = params.card.queue === 1 || params.card.queue === 3;
    let leechTagAdded = false;
    const buriedSiblingIds: number[] = [];

    await this.db.withTransaction(async () => {
      await this.updateCardRow(option.nextCard);
      await this.db.run(
        `INSERT OR REPLACE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          revlog.id,
          revlog.cid,
          revlog.usn,
          revlog.ease,
          revlog.ivl,
          revlog.lastIvl,
          revlog.factor,
          revlog.time,
          revlog.type,
        ]
      );

      // Leech tagging
      if (option.isLeech) {
        const note = await this.getNote(params.card.nid);
        if (note && !note.tags.includes('leech')) {
          const tags = [...note.tags, 'leech'];
          await this.db.run(`UPDATE notes SET tags = ?, mod = ?, usn = -1 WHERE id = ?`, [
            ` ${tags.join(' ')} `,
            Math.floor(nowMs / 1000),
            note.id,
          ]);
          leechTagAdded = true;
        }
      }

      // Sibling burying
      const shouldBury = (wasNew && config.new.bury) || (wasReview && config.rev.bury);
      if (shouldBury) {
        const siblings = await this.db.getAll<{ id: number }>(
          `SELECT id FROM cards WHERE nid = ? AND id != ? AND queue IN (0, 2)`,
          [params.card.nid, params.card.id]
        );
        for (const sib of siblings) {
          await this.db.run(`UPDATE cards SET queue = -3, mod = ?, usn = -1 WHERE id = ?`, [
            Math.floor(nowMs / 1000),
            sib.id,
          ]);
          buriedSiblingIds.push(Number(sib.id));
        }
      }
    });

    // Update deck daily counters
    const deck = this.decks[String(params.card.did)];
    if (deck) {
      if (wasNew) {
        deck.newToday = [today, this.getTodayCount(deck.newToday, today) + 1];
      } else if (wasReview) {
        deck.revToday = [today, this.getTodayCount(deck.revToday, today) + 1];
      } else if (wasLearn) {
        deck.lrnToday = [today, this.getTodayCount(deck.lrnToday, today) + 1];
      }
      deck.timeToday = [today, this.getTodayCount(deck.timeToday, today) + revlog.time];
      await this.saveMeta(false);
    }

    return {
      updatedCard: option.nextCard,
      revlog,
      isLeech: option.isLeech,
      undo: {
        cardBefore: params.card,
        revlogId: revlog.id,
        deckId: params.card.did,
        wasNew,
        wasReview,
        wasLearn,
        leechTagAdded,
        noteId: params.card.nid,
        buriedSiblingIds,
      },
    };
  }

  async undoAnswer(record: UndoRecord): Promise<void> {
    const today = this.getTodayDayIndex();
    await this.db.withTransaction(async () => {
      await this.updateCardRow(record.cardBefore);
      await this.db.run('DELETE FROM revlog WHERE id = ?', [record.revlogId]);

      if (record.leechTagAdded) {
        const note = await this.getNote(record.noteId);
        if (note) {
          const tags = note.tags.filter((t) => t !== 'leech');
          const tagsStr = tags.length > 0 ? ` ${tags.join(' ')} ` : '';
          await this.db.run('UPDATE notes SET tags = ?, mod = ?, usn = -1 WHERE id = ?', [
            tagsStr,
            Math.floor(Date.now() / 1000),
            note.id,
          ]);
        }
      }

      for (const sibId of record.buriedSiblingIds) {
        await this.db.run(
          `UPDATE cards SET queue = CASE type WHEN 0 THEN 0 WHEN 2 THEN 2 ELSE 1 END, usn = -1 WHERE id = ?`,
          [sibId]
        );
      }
    });

    const deck = this.decks[String(record.deckId)];
    if (deck) {
      if (record.wasNew && deck.newToday[0] === today && deck.newToday[1] > 0) {
        deck.newToday[1]--;
      } else if (record.wasReview && deck.revToday[0] === today && deck.revToday[1] > 0) {
        deck.revToday[1]--;
      } else if (record.wasLearn && deck.lrnToday[0] === today && deck.lrnToday[1] > 0) {
        deck.lrnToday[1]--;
      }
      await this.saveMeta(false);
    }
  }

  // --- Card Reviewer Utility Actions ---

  async setCardFlag(cid: number, flag: CardFlag): Promise<void> {
    await this.db.run('UPDATE cards SET flags = ?, mod = ?, usn = -1 WHERE id = ?', [
      flag,
      Math.floor(Date.now() / 1000),
      cid,
    ]);
  }

  async toggleNoteMark(nid: number): Promise<boolean> {
    const note = await this.getNote(nid);
    if (!note) return false;
    const isMarked = note.tags.includes('marked');
    const tags = isMarked ? note.tags.filter((t) => t !== 'marked') : [...note.tags, 'marked'];
    await this.updateNote(nid, { tags });
    return !isMarked;
  }

  async suspendCards(cids: number[], suspend = true): Promise<void> {
    if (cids.length === 0) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const placeholders = cids.map(() => '?').join(',');
    if (suspend) {
      await this.db.run(`UPDATE cards SET queue = -1, mod = ?, usn = -1 WHERE id IN (${placeholders})`, [
        nowSec,
        ...cids,
      ]);
    } else {
      await this.db.run(
        `UPDATE cards SET queue = CASE type WHEN 0 THEN 0 WHEN 2 THEN 2 ELSE 1 END, mod = ?, usn = -1 WHERE id IN (${placeholders})`,
        [nowSec, ...cids]
      );
    }
  }

  async suspendNote(nid: number): Promise<void> {
    await this.db.run('UPDATE cards SET queue = -1, mod = ?, usn = -1 WHERE nid = ?', [
      Math.floor(Date.now() / 1000),
      nid,
    ]);
  }

  async buryCard(cid: number): Promise<void> {
    await this.db.run('UPDATE cards SET queue = -2, mod = ?, usn = -1 WHERE id = ?', [
      Math.floor(Date.now() / 1000),
      cid,
    ]);
  }

  async buryNote(nid: number): Promise<void> {
    await this.db.run('UPDATE cards SET queue = -2, mod = ?, usn = -1 WHERE nid = ?', [
      Math.floor(Date.now() / 1000),
      nid,
    ]);
  }

  async unburyDeck(did: number): Promise<void> {
    const ids = this.getDeckAndSubdeckIds(did);
    const placeholders = ids.map(() => '?').join(',');
    await this.db.run(
      `UPDATE cards SET queue = CASE type WHEN 0 THEN 0 WHEN 2 THEN 2 ELSE 1 END, mod = ?, usn = -1
       WHERE did IN (${placeholders}) AND queue IN (-2, -3)`,
      [Math.floor(Date.now() / 1000), ...ids]
    );
  }

  async moveCardsToDeck(cids: number[], targetDid: number): Promise<void> {
    if (cids.length === 0) return;
    const placeholders = cids.map(() => '?').join(',');
    await this.db.run(`UPDATE cards SET did = ?, mod = ?, usn = -1 WHERE id IN (${placeholders})`, [
      targetDid,
      Math.floor(Date.now() / 1000),
      ...cids,
    ]);
  }

  async rescheduleDeckFsrs(did: number): Promise<number> {
    const ids = this.getDeckAndSubdeckIds(did);
    const placeholders = ids.map(() => '?').join(',');
    const cardRows = await this.db.getAll<Record<string, unknown>>(
      `SELECT * FROM cards WHERE did IN (${placeholders}) AND type = 2`,
      ids
    );
    const cards = cardRows.map((r) => this.mapCardRow(r));
    if (cards.length === 0) return 0;

    const revlogsByCard = new Map<number, RevlogEntry[]>();
    for (const c of cards) {
      revlogsByCard.set(c.id, await this.getCardRevlog(c.id));
    }

    const config = this.getDeckConfigForDeck(did);
    const nowMs = Date.now();
    const today = this.getTodayDayIndex(nowMs);
    const updated = rescheduleCardsWithFsrs(cards, revlogsByCard, config, nowMs, today);

    await this.db.withTransaction(async () => {
      for (const c of updated) {
        await this.updateCardRow(c);
      }
    });
    return updated.length;
  }

  // --- Statistics ---

  async getStudyStats(did?: number, nowMs = Date.now()): Promise<StudyStats> {
    const today = this.getTodayDayIndex(nowMs);
    const rollover = this.meta.conf.rollover ?? 4;
    const todayStartMs = normalizeStartOfDay(nowMs, rollover) * 1000;

    let cardFilterSql = '';
    let filterParams: number[] = [];
    if (typeof did === 'number') {
      const ids = this.getDeckAndSubdeckIds(did);
      cardFilterSql = `WHERE did IN (${ids.map(() => '?').join(',')})`;
      filterParams = ids;
    }

    const cardRows = await this.db.getAll<Record<string, unknown>>(
      `SELECT * FROM cards ${cardFilterSql}`,
      filterParams
    );
    const cards = cardRows.map((r) => this.mapCardRow(r));
    const cardIds = new Set(cards.map((c) => c.id));

    let newCards = 0;
    let learningCards = 0;
    let youngCards = 0;
    let matureCards = 0;
    let suspendedCards = 0;
    let buriedCards = 0;
    let stabilitySum = 0;
    let stabilityCount = 0;
    let diffSum = 0;
    let diffCount = 0;

    const forecastMap = new Map<number, { count: number; matureCount: number }>();
    for (let i = 0; i < 30; i++) forecastMap.set(i, { count: 0, matureCount: 0 });

    for (const c of cards) {
      if (c.queue === -1) {
        suspendedCards++;
      } else if (c.queue === -2 || c.queue === -3) {
        buriedCards++;
      } else if (c.type === 0) {
        newCards++;
      } else if (c.type === 1 || c.type === 3) {
        learningCards++;
      } else if (c.type === 2) {
        if (c.ivl >= 21) matureCards++;
        else youngCards++;

        const offset = Math.max(0, c.due - today);
        if (offset < 30) {
          const entry = forecastMap.get(offset)!;
          entry.count++;
          if (c.ivl >= 21) entry.matureCount++;
        }
      }

      const fd = parseFsrsData(c.data);
      if (typeof fd.s === 'number' && fd.s > 0) {
        stabilitySum += fd.s;
        stabilityCount++;
      }
      if (typeof fd.d === 'number' && fd.d > 0) {
        diffSum += fd.d;
        diffCount++;
      }
    }

    const allRevlogs = await this.db.getAll<Record<string, unknown>>('SELECT * FROM revlog ORDER BY id ASC');
    const revlogs = allRevlogs
      .map((r) => ({
        id: Number(r.id),
        cid: Number(r.cid),
        ease: Number(r.ease) as Rating,
        ivl: Number(r.ivl),
        lastIvl: Number(r.lastIvl),
        time: Number(r.time),
        type: Number(r.type),
      }))
      .filter((r) => (typeof did === 'number' ? cardIds.has(r.cid) : true));

    const buttonCounts = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const hourlyMap = Array.from({ length: 24 }, (_, hour) => ({ hour, reviews: 0, passed: 0 }));
    const dayStatsMap = new Map<string, DailyReviewStat>();

    let reviewedToday = 0;
    let timeTodayMs = 0;
    let revPassed = 0;
    let revTotal = 0;
    let maturePassed = 0;
    let matureTotal = 0;

    for (const r of revlogs) {
      if (r.ease >= 1 && r.ease <= 4) {
        buttonCounts[r.ease]++;
      }
      const d = new Date(r.id);
      const hour = d.getHours();
      hourlyMap[hour].reviews++;
      if (r.ease > 1) hourlyMap[hour].passed++;

      if (r.id >= todayStartMs) {
        reviewedToday++;
        timeTodayMs += r.time;
      }

      if (r.type === 1) {
        revTotal++;
        if (r.ease > 1) revPassed++;
        if (r.lastIvl >= 21) {
          matureTotal++;
          if (r.ease > 1) maturePassed++;
        }
      }

      const dayStartSec = normalizeStartOfDay(r.id, rollover);
      const dateObj = new Date(dayStartSec * 1000);
      const dateKey = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
      const existing = dayStatsMap.get(dateKey) ?? {
        dateKey,
        dayIndex: Math.floor((dayStartSec - this.meta.crt) / DAY_SECONDS),
        reviews: 0,
        againCount: 0,
        goodCount: 0,
        timeMs: 0,
      };
      existing.reviews++;
      if (r.ease === 1) existing.againCount++;
      else existing.goodCount++;
      existing.timeMs += r.time;
      dayStatsMap.set(dateKey, existing);
    }

    // Build 140-day heatmap (20 weeks)
    const heatmap: DailyReviewStat[] = [];
    for (let i = 139; i >= 0; i--) {
      const ts = todayStartMs - i * DAY_SECONDS * 1000;
      const dt = new Date(ts);
      const dateKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      heatmap.push(
        dayStatsMap.get(dateKey) ?? {
          dateKey,
          dayIndex: today - i,
          reviews: 0,
          againCount: 0,
          goodCount: 0,
          timeMs: 0,
        }
      );
    }

    // Streaks
    let currentStreakDays = 0;
    for (let i = heatmap.length - 1; i >= 0; i--) {
      if (heatmap[i].reviews > 0) currentStreakDays++;
      else if (i === heatmap.length - 1) continue; // allow today not yet studied
      else break;
    }

    let longestStreakDays = 0;
    let running = 0;
    for (const day of heatmap) {
      if (day.reviews > 0) {
        running++;
        if (running > longestStreakDays) longestStreakDays = running;
      } else {
        running = 0;
      }
    }

    const activeDays = Array.from(dayStatsMap.values()).filter((d) => d.reviews > 0).length;
    const dailyAverageReviews = activeDays > 0 ? Math.round(revlogs.length / activeDays) : 0;

    return {
      totalCards: cards.length,
      newCards,
      learningCards,
      youngCards,
      matureCards,
      suspendedCards,
      buriedCards,
      reviewedToday,
      timeTodayMs,
      currentStreakDays,
      longestStreakDays,
      dailyAverageReviews,
      trueRetentionPct: revTotal > 0 ? Math.round((revPassed / revTotal) * 1000) / 10 : null,
      matureRetentionPct: matureTotal > 0 ? Math.round((maturePassed / matureTotal) * 1000) / 10 : null,
      heatmap,
      forecast: Array.from(forecastMap.entries()).map(([dayOffset, v]) => ({
        dayOffset,
        count: v.count,
        matureCount: v.matureCount,
      })),
      hourlyBreakdown: hourlyMap.map((h) => ({
        hour: h.hour,
        reviews: h.reviews,
        passRate: h.reviews > 0 ? Math.round((h.passed / h.reviews) * 100) : 0,
      })),
      buttonCounts,
      avgStabilityDays: stabilityCount > 0 ? Math.round((stabilitySum / stabilityCount) * 10) / 10 : 0,
      avgDifficulty: diffCount > 0 ? Math.round((diffSum / diffCount) * 100) / 100 : 0,
    };
  }

  // --- Rich Starter Content ---

  async seedStarterContent(): Promise<void> {
    const medDeck = await this.ensureDeck(
      'Starter::Medicine & Physiology',
      'Cloze deletions, clinical vignettes, and FSRS-6 scheduling demo'
    );
    const jpDeck = await this.ensureDeck(
      'Starter::Japanese Core',
      'Furigana ruby rendering, type-in-answer, and kanji whiteboard practice'
    );
    const mathDeck = await this.ensureDeck(
      'Starter::Physics & Math',
      'LaTeX / KaTeX equations and conceptual proofs'
    );

    await this.addNote({
      deckId: medDeck.id,
      noteTypeId: DEFAULT_CLOZE_MODEL_ID,
      fields: [
        'In the {{c1::Frank-Starling}} mechanism, increased ventricular {{c2::end-diastolic volume (preload)}} stretches myocardial fibers and increases {{c3::stroke volume}}.',
        'Operates on the ascending limb of the length-tension curve; fails in decompensated systolic heart failure.',
      ],
      tags: ['cardiology', 'high-yield'],
    });

    await this.addNote({
      deckId: medDeck.id,
      noteTypeId: DEFAULT_CLOZE_MODEL_ID,
      fields: [
        'Loop diuretics (e.g., furosemide) inhibit the {{c1::Na⁺-K⁺-2Cl⁻ cotransporter (NKCC2)}} in the {{c2::thick ascending limb}} of the loop of Henle.',
        'Mnemonic: "Loops Lose Calcium" — abolishes lumen-positive potential needed for paracellular Ca²⁺ & Mg²⁺ reabsorption.',
      ],
      tags: ['pharmacology', 'renal'],
    });

    await this.addNote({
      deckId: medDeck.id,
      noteTypeId: DEFAULT_BASIC_MODEL_ID,
      fields: [
        '<b>Which cranial nerve exits the brainstem dorsally?</b><br><span style="font-size:15px;opacity:0.7">Clinical hint: patients tilt their head away from the affected side.</span>',
        '<b>CN IV — Trochlear nerve</b><br>Innervates the superior oblique muscle (intorts, depresses in adduction). Longest intracranial course.',
      ],
      tags: ['neuroanatomy'],
    });

    await this.addNote({
      deckId: jpDeck.id,
      noteTypeId: DEFAULT_BASIC_MODEL_ID,
      fields: [
        '<div style="font-size:38px;margin-bottom:8px">記憶[きおく]</div><div style="font-size:15px;opacity:0.65">Try drawing the kanji with the Whiteboard button above!</div>',
        '<b>Memory; recollection</b><br><span style="opacity:0.8">きおく (kioku)</span><br><br>例: 記憶[きおく]を辿[たど]る — to trace one\'s memory',
      ],
      tags: ['japanese', 'n3'],
    });

    await this.addNote({
      deckId: jpDeck.id,
      noteTypeId: DEFAULT_TYPE_MODEL_ID,
      fields: ['Type the reading for <b>継続</b> (continuation):', 'けいぞく'],
      tags: ['japanese', 'typing'],
    });

    await this.addNote({
      deckId: mathDeck.id,
      noteTypeId: DEFAULT_BASIC_MODEL_ID,
      fields: [
        'State the <b>FSRS Power Forgetting Curve</b> relating Retrievability \\(R\\), elapsed time \\(t\\), and Stability \\(S\\).',
        '\\[R(t, S) = \\left(1 + \\text{factor} \\cdot \\frac{t}{S}\\right)^{-w_{20}}\\]<br>When \\(t = S\\), retrievability equals exactly <b>90%</b>.',
      ],
      tags: ['math', 'fsrs'],
    });
  }
}
