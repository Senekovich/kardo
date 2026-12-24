import {
  exportApkgBuffer,
  importApkgBuffer,
  importMediaZip,
  listReferencedMedia,
  zipMedia,
  type MediaStoreCallbacks,
} from '../apkg/codec';
import type { AnkiRepository } from '../database/repository';
import { ServerError, type KardoServer, type SharedDeck } from './api';
import { syncProgress } from './progress';

/** Small enough for a phone to hold in memory. */
const PART_BYTES = 20_000_000;

/** A deck on this device that is also on the server. Decks that are not listed here never leave the device. */
interface LinkedDeck {
  version: string;
  guids: string[];
  localDeckId?: number; // set on the device that shared it
  kept?: string[]; // notes that were on this device before the download, so they are never deleted with the deck
  removed?: boolean; // deleted on this device by its user, so it is not downloaded again by itself
}

export type LinkedDecks = Record<string, LinkedDeck>;

/** A downloaded deck that was deleted from the server and may still be on this device. */
export interface EndedDeck {
  id: string;
  name: string;
  notes: number[];
}

type OnProgress = (done: number, total: number) => void;

export async function getLinkedDecks(repo: AnkiRepository): Promise<LinkedDecks> {
  return JSON.parse((await repo.getKv('shared_decks')) ?? '{}') as LinkedDecks;
}

async function getLocalGuids(repo: AnkiRepository): Promise<Set<string>> {
  return new Set((await repo.db.getAll<{ guid: string }>('SELECT guid FROM notes')).map((n) => n.guid));
}

async function linkDeck(repo: AnkiRepository, id: string, link: LinkedDeck | undefined): Promise<void> {
  await repo.setKv('shared_decks', JSON.stringify({ ...(await getLinkedDecks(repo)), [id]: link }));
}

export async function downloadDeck(
  server: KardoServer,
  repo: AnkiRepository,
  deck: SharedDeck,
  mediaCallbacks: MediaStoreCallbacks,
  onProgress: OnProgress
): Promise<void> {
  onProgress(0, deck.parts);
  // Media first, so an interrupted download never leaves cards without their images.
  for (let part = 1; part < deck.parts; part++) {
    await importMediaZip(await server.getPart(deck, part), mediaCallbacks);
    onProgress(part, deck.parts);
  }
  const collection = await server.getPart(deck, 0);
  const links = await getLinkedDecks(repo);
  const own = await getLocalGuids(repo);
  for (const link of Object.values(links)) {
    if (link.localDeckId) continue;
    const kept = new Set(link.kept);
    for (const guid of link.guids) if (!kept.has(guid)) own.delete(guid);
  }
  const { noteGuids } = await importApkgBuffer(repo, collection);
  await linkDeck(repo, deck.id, {
    version: deck.version,
    guids: noteGuids,
    localDeckId: links[deck.id]?.localDeckId,
    kept: noteGuids.filter((guid) => own.has(guid)),
  });
  await syncProgress(server, repo, deck.id, noteGuids);
}

export async function shareDeck(
  server: KardoServer,
  repo: AnkiRepository,
  localDeckId: number,
  readMediaFile: (filename: string) => Promise<Uint8Array | null>,
  onProgress: OnProgress
): Promise<void> {
  const deckIds = repo.getDeckAndSubdeckIds(localDeckId);
  const inDecks = `(CASE WHEN odid > 0 THEN odid ELSE did END) IN (${deckIds.map(() => '?').join(',')})`;
  const cards = await repo.db.getAll<{ nid: number }>(`SELECT nid FROM cards WHERE ${inDecks}`, deckIds);
  const notes = await repo.db.getAll<{ guid: string; flds: string }>(
    `SELECT guid, flds FROM notes WHERE id IN (SELECT nid FROM cards WHERE ${inDecks})`,
    deckIds
  );

  const collection = await exportApkgBuffer(repo, { deckId: localDeckId, includeScheduling: false });
  const groups: string[][] = [];
  let bytes = collection.length;
  let groupBytes = Infinity;
  for (const filename of new Set(notes.flatMap((n) => listReferencedMedia(n.flds)))) {
    const size = (await readMediaFile(filename))?.length;
    if (!size) continue;
    if (groupBytes + size > PART_BYTES) {
      groups.push([]);
      groupBytes = 0;
    }
    groups[groups.length - 1].push(filename);
    groupBytes += size;
    // Zip headers and the name list take a little space for each file.
    bytes += size + 1000 + filename.length * 12;
  }

  const parts = groups.length + 1;
  const linked = Object.entries(await getLinkedDecks(repo)).find(([, link]) => link.localDeckId === localDeckId);
  const upload = {
    name: repo.getDecks().find((d) => d.id === localDeckId)!.name.replaceAll('::', ' / '),
    cards: cards.length,
    parts,
    bytes: bytes + 1000,
  };
  const { deck, version } = await server.startUpload({ ...upload, deck: linked?.[0] }).catch(async (err) => {
    if (!linked || !(err instanceof ServerError && err.status === 404)) throw err;
    // The earlier copy was deleted from the server, so this one starts afresh.
    await linkDeck(repo, linked[0], undefined);
    return server.startUpload(upload);
  });

  onProgress(0, parts);
  await server.putPart(version, 0, collection);
  onProgress(1, parts);
  for (const [i, group] of groups.entries()) {
    const files: [string, Uint8Array][] = [];
    for (const filename of group) files.push([filename, (await readMediaFile(filename))!]);
    await server.putPart(version, i + 1, zipMedia(files));
    onProgress(i + 2, parts);
  }
  await server.publish(version);
  await linkDeck(repo, deck, { version, guids: notes.map((n) => n.guid), localDeckId });
}

async function findEndedDeck(repo: AnkiRepository, id: string, links: LinkedDecks): Promise<EndedDeck> {
  const spared = new Set(links[id].kept);
  for (const [other, link] of Object.entries(links)) {
    if (other !== id) for (const guid of link.guids) spared.add(guid);
  }
  const deletable = new Set(links[id].guids.filter((guid) => !spared.has(guid)));
  const rows = await repo.db.getAll<{ id: number; guid: string; did: number }>(
    'SELECT notes.id, guid, CASE WHEN odid > 0 THEN odid ELSE did END AS did FROM notes JOIN cards ON nid = notes.id'
  );
  const cards = rows.filter((row) => deletable.has(row.guid));
  const names = cards.map((row) => repo.getDeck(row.did)!.name).sort((a, b) => a.length - b.length);
  return { id, name: names[0] ?? '', notes: [...new Set(cards.map((row) => row.id))] };
}

/** Syncs study records, and tells which decks to download and which were deleted from the server. */
export async function syncLinkedDecks(
  server: KardoServer,
  repo: AnkiRepository
): Promise<{ pending: SharedDeck[]; ended: EndedDeck[] }> {
  const { decks } = await server.listDecks();
  const localGuids = await getLocalGuids(repo);
  const ended: EndedDeck[] = [];

  for (const [id, link] of Object.entries(await getLinkedDecks(repo))) {
    if (!decks.some((deck) => deck.id === id)) {
      const deck = await findEndedDeck(repo, id, await getLinkedDecks(repo));
      // The device that shared the deck holds the original, which stays without asking.
      if (link.localDeckId || deck.notes.length === 0) await linkDeck(repo, id, undefined);
      else ended.push(deck);
    } else if (!link.guids.some((guid) => localGuids.has(guid))) {
      if (!link.removed) await linkDeck(repo, id, { ...link, removed: true });
    } else {
      await syncProgress(server, repo, id, link.guids);
    }
  }

  const links = await getLinkedDecks(repo);
  return { pending: decks.filter((deck) => links[deck.id]?.version !== deck.version && !links[deck.id]?.removed), ended };
}

/** Leaves the decks on this device as ordinary ones. */
export async function keepEndedDecks(repo: AnkiRepository, ended: EndedDeck[]): Promise<void> {
  for (const { id } of ended) await linkDeck(repo, id, undefined);
}

/** Deletes only what was downloaded. Cards the user added to such a deck stay, and so does the deck then. */
export async function deleteEndedDecks(
  repo: AnkiRepository,
  ended: EndedDeck[],
  deleteMedia: (filenames: string[]) => Promise<void>
): Promise<void> {
  const noteIds = new Set(ended.flatMap((deck) => deck.notes));
  const notes = await repo.db.getAll<{ id: number; flds: string }>('SELECT id, flds FROM notes');
  const media = new Set(notes.filter((n) => noteIds.has(n.id)).flatMap((n) => listReferencedMedia(n.flds)));
  for (const n of notes) {
    if (!noteIds.has(n.id)) for (const filename of listReferencedMedia(n.flds)) media.delete(filename);
  }
  const homes = await repo.db.getAll<{ nid: number; did: number }>(
    'SELECT nid, CASE WHEN odid > 0 THEN odid ELSE did END AS did FROM cards'
  );
  const homeNames = homes.filter((card) => noteIds.has(card.nid)).map((card) => repo.getDeck(card.did)!.name);

  await repo.deleteNotes([...noteIds]);
  for (const deck of repo.getDecks()) {
    const wasHome = homeNames.some((name) => name === deck.name || name.startsWith(`${deck.name}::`));
    if (!wasHome || deck.id === 1 || !repo.getDeck(deck.id)) continue;
    const ids = repo.getDeckAndSubdeckIds(deck.id);
    const left = await repo.db.getFirst(
      `SELECT id FROM cards WHERE did IN (${ids.map(() => '?').join(',')}) OR odid IN (${ids.map(() => '?').join(',')})`,
      [...ids, ...ids]
    );
    if (!left) await repo.deleteDeck(deck.id);
  }
  await deleteMedia([...media]);
  await keepEndedDecks(repo, ended);
}
