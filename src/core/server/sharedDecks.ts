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
}

export type LinkedDecks = Record<string, LinkedDeck>;
type OnProgress = (done: number, total: number) => void;

export async function getLinkedDecks(repo: AnkiRepository): Promise<LinkedDecks> {
  return JSON.parse((await repo.getKv('shared_decks')) ?? '{}') as LinkedDecks;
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
  const { noteGuids } = await importApkgBuffer(repo, await server.getPart(deck, 0));
  const localDeckId = (await getLinkedDecks(repo))[deck.id]?.localDeckId;
  await linkDeck(repo, deck.id, { version: deck.version, guids: noteGuids, localDeckId });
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

/** Syncs study records of shared decks only. */
export async function syncLinkedDecks(server: KardoServer, repo: AnkiRepository): Promise<void> {
  for (const [id, { guids }] of Object.entries(await getLinkedDecks(repo))) {
    try {
      await syncProgress(server, repo, id, guids);
    } catch (err) {
      if (!(err instanceof ServerError && err.status === 404)) throw err;
      // No longer shared. The deck stays on this device as an ordinary one.
      await linkDeck(repo, id, undefined);
    }
  }
}
