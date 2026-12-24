import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { dayIndexSince, type AnkiRepository } from '../database/repository';
import { ServerError, type KardoServer } from './api';

interface CardProgress {
  lastReview: number;
  mod: number;
  type: number;
  queue: number;
  due: number; // days are counted from 1970, because each collection counts from its own creation date
  ivl: number;
  factor: number;
  reps: number;
  lapses: number;
  left: number;
  flags: number;
  data: string;
}

interface Review {
  card: string;
  ease: number;
  ivl: number;
  lastIvl: number;
  factor: number;
  time: number;
  type: number;
}

/** Cards are named by note guid and template, the only ids that are equal on every device. */
export interface Progress {
  cards: Record<string, CardProgress>;
  reviews: Record<string, Review>;
}

interface CardRow {
  id: number;
  nid: number;
  did: number;
  ord: number;
  mod: number;
  type: number;
  queue: number;
  due: number;
  ivl: number;
  factor: number;
  reps: number;
  lapses: number;
  left: number;
  odue: number;
  odid: number;
  flags: number;
  data: string;
}

const isDay = (type: number, due: number) => type === 2 || due < 1_000_000_000;

function daysBeforeCollection(repo: AnkiRepository): number {
  const now = Date.now();
  return dayIndexSince(0, now, repo.getMeta().conf.rollover) - repo.getTodayDayIndex(now);
}

/** Buried cards and cards on loan to a filtered deck are only out of their queue on this device. */
function homeQueue(card: CardRow, due: number): number {
  if (card.queue === -1) return -1;
  if (card.type === 2) return 2;
  return isDay(card.type, due) ? 3 : 1;
}

async function readCards(repo: AnkiRepository, guids: string[]): Promise<Map<string, CardRow>> {
  const wanted = new Set(guids);
  const notes = await repo.db.getAll<{ id: number; guid: string }>('SELECT id, guid FROM notes');
  const guidById = new Map(notes.filter((n) => wanted.has(n.guid)).map((n) => [n.id, n.guid]));
  const cards = await repo.db.getAll<CardRow & Record<string, unknown>>('SELECT * FROM cards');
  return new Map(cards.filter((c) => guidById.has(c.nid)).map((c) => [`${guidById.get(c.nid)}|${c.ord}`, c]));
}

export async function collectProgress(repo: AnkiRepository, guids: string[]): Promise<Progress> {
  const rows = await readCards(repo, guids);
  const nameById = new Map(Array.from(rows, ([name, card]) => [card.id, name]));
  const dayShift = daysBeforeCollection(repo);
  const progress: Progress = { cards: {}, reviews: {} };
  const lastReview = new Map<string, number>();

  for (const r of await repo.db.getAll<Record<string, number>>('SELECT * FROM revlog ORDER BY id')) {
    const card = nameById.get(r.cid);
    if (!card) continue;
    // Study ahead (type 3) leaves the schedule alone, so it must not outrank a real review elsewhere.
    if (r.type !== 3) lastReview.set(card, r.id);
    progress.reviews[r.id] = {
      card,
      ease: r.ease,
      ivl: r.ivl,
      lastIvl: r.lastIvl,
      factor: r.factor,
      time: r.time,
      type: r.type,
    };
  }

  for (const [name, card] of rows) {
    if (card.type === 0) continue;
    const due = card.odid ? card.odue : card.due;
    progress.cards[name] = {
      lastReview: lastReview.get(name) ?? 0,
      mod: card.mod,
      type: card.type,
      queue: homeQueue(card, due),
      due: isDay(card.type, due) ? due + dayShift : due,
      ivl: card.ivl,
      factor: card.factor,
      reps: card.reps,
      lapses: card.lapses,
      left: card.left,
      flags: card.flags,
      data: card.data,
    };
  }
  return progress;
}

const isNewer = (a: CardProgress, b: CardProgress | undefined) =>
  !b || a.lastReview > b.lastReview || (a.lastReview === b.lastReview && a.mod > b.mod);

/** Adds what one side knows to the other. Returns null when it had nothing to add. */
export function mergeProgress(base: Progress, extra: Progress): Progress | null {
  const cards = Object.entries(extra.cards).filter(([name, card]) => isNewer(card, base.cards[name]));
  const reviews = Object.entries(extra.reviews).filter(([id]) => !base.reviews[id]);
  if (cards.length === 0 && reviews.length === 0) return null;
  return {
    cards: { ...base.cards, ...Object.fromEntries(cards) },
    reviews: { ...base.reviews, ...Object.fromEntries(reviews) },
  };
}

export async function applyProgress(repo: AnkiRepository, guids: string[], remote: Progress): Promise<void> {
  const local = await collectProgress(repo, guids);
  const rows = await readCards(repo, guids);
  const dayShift = daysBeforeCollection(repo);
  const cards = Object.entries(remote.cards).filter(([name, c]) => rows.has(name) && isNewer(c, local.cards[name]));
  const reviews = Object.entries(remote.reviews).filter(([id, r]) => rows.has(r.card) && !local.reviews[id]);
  if (cards.length === 0 && reviews.length === 0) return;

  await repo.db.withTransaction(async () => {
    for (const [name, c] of cards) {
      await repo.db.run(
        `UPDATE cards SET did = CASE WHEN odid > 0 THEN odid ELSE did END, odid = 0, odue = 0, mod = ?, usn = -1,
           type = ?, queue = ?, due = ?, ivl = ?, factor = ?, reps = ?, lapses = ?, left = ?, flags = ?, data = ?
         WHERE id = ?`,
        [
          c.mod,
          c.type,
          c.queue,
          isDay(c.type, c.due) ? c.due - dayShift : c.due,
          c.ivl,
          c.factor,
          c.reps,
          c.lapses,
          c.left,
          c.flags,
          c.data,
          rows.get(name)!.id,
        ]
      );
    }
    for (const [id, r] of reviews) {
      await repo.db.run(
        `INSERT OR IGNORE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)
         VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)`,
        [Number(id), rows.get(r.card)!.id, r.ease, r.ivl, r.lastIvl, r.factor, r.time, r.type]
      );
    }
  });

  const today = repo.getTodayDayIndex();
  const isToday = (id: string) => repo.getTodayDayIndex(Number(id)) === today;
  const firstReview = new Map<string, number>();
  for (const [id, r] of Object.entries({ ...remote.reviews, ...local.reviews })) {
    firstReview.set(r.card, Math.min(Number(id), firstReview.get(r.card) ?? Infinity));
  }
  for (const [id, r] of reviews) {
    if (!isToday(id)) continue;
    const { did, odid } = rows.get(r.card)!;
    const isFirst = firstReview.get(r.card) === Number(id);
    repo.addToTodayCounts(odid || did, Number(isFirst), Number(!isFirst && r.type === 1));
  }
  await repo.saveMeta();
}

const encode = (progress: Progress) => gzipSync(strToU8(JSON.stringify(progress)));
const decode = (bytes: Uint8Array) => JSON.parse(strFromU8(gunzipSync(bytes))) as Progress;

export async function syncProgress(
  server: KardoServer,
  repo: AnkiRepository,
  deck: string,
  guids: string[]
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const stored = await server.getProgress(deck);
    const remote: Progress = stored ? decode(stored.bytes) : { cards: {}, reviews: {} };
    await applyProgress(repo, guids, remote);
    const merged = mergeProgress(remote, await collectProgress(repo, guids));
    if (!merged) return;
    try {
      return await server.putProgress(deck, encode(merged), stored?.version);
    } catch (err) {
      if (!(err instanceof ServerError && err.status === 412) || attempt === 2) throw err;
    }
  }
}
