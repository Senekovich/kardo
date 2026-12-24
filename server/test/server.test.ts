import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaStoreCallbacks } from '../../src/core/apkg/codec';
import { MemorySqliteDriver } from '../../src/core/database/driver';
import { AnkiRepository } from '../../src/core/database/repository';
import { DEFAULT_BASIC_MODEL_ID } from '../../src/core/database/schema';
import { KardoServer, ServerError, type SharedDeck } from '../../src/core/server/api';
import { collectProgress } from '../../src/core/server/progress';
import {
  deleteEndedDecks,
  downloadDeck,
  getLinkedDecks,
  keepEndedDecks,
  shareDeck,
  syncLinkedDecks,
} from '../../src/core/server/sharedDecks';

const URL = 'http://127.0.0.1:8799';
const WRANGLER = path.resolve('node_modules/wrangler/bin/wrangler.js');
const codes = ['--var', 'INVITE_CODE:invite', '--var', 'ADMIN_CODE:admin'];
let worker: ChildProcess;

beforeAll(async () => {
  const state = mkdtempSync(path.join(tmpdir(), 'kardo-server-'));
  execFileSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', 'kardo', '--local', '--persist-to', state]);
  worker = spawn(process.execPath, [WRANGLER, 'dev', '--port', '8799', '--persist-to', state, ...codes], { stdio: 'pipe' });
  await new Promise<void>((resolve) => {
    worker.stdout!.on('data', (text) => String(text).includes('Ready on') && resolve());
  });
}, 60_000);

afterAll(() => {
  worker.kill();
});

async function join(code: string, name: string): Promise<KardoServer> {
  return new KardoServer(URL, (await new KardoServer(URL).join(code, name)).key);
}

async function createDevice() {
  const repo = new AnkiRepository(await MemorySqliteDriver.create());
  await repo.init();
  const media = new Map<string, Uint8Array>();
  const callbacks: MediaStoreCallbacks = {
    saveMediaFile: async (name, data) => void media.set(name, data),
  };
  return { repo, media, callbacks, read: async (name: string) => media.get(name) ?? null };
}

type Device = Awaited<ReturnType<typeof createDevice>>;

async function addCard(device: Device, deckName: string, front: string, back = 'back') {
  const deck = await device.repo.ensureDeck(deckName);
  const { note } = await device.repo.addNote({ deckId: deck.id, noteTypeId: DEFAULT_BASIC_MODEL_ID, fields: [front, back], tags: [] });
  return { deck, note };
}

async function download(server: KardoServer, device: Device, name: string): Promise<SharedDeck> {
  const deck = (await server.listDecks()).decks.find((d) => d.name === name)!;
  await downloadDeck(server, device.repo, deck, device.callbacks, () => {});
  return deck;
}

async function answer(device: Device, front: string, rating: 1 | 2 | 3 | 4, nowMs = Date.now()) {
  const row = await device.repo.db.getFirst<{ id: number }>(
    'SELECT cards.id FROM cards JOIN notes ON notes.id = nid WHERE sfld = ?',
    [front]
  );
  const card = (await device.repo.getCard(row!.id))!;
  await device.repo.commitAnswer({ card, rating, answerDurationMs: 1000, nowMs });
}

const status = (promise: Promise<unknown>) =>
  promise.then(
    () => 200,
    (err) => (err as ServerError).status
  );

describe('accounts', () => {
  it('needs an invite code to join and a personal key for everything else', async () => {
    const guest = new KardoServer(URL);
    expect(await status(guest.join('wrong', 'Mallory'))).toBe(403);
    expect(await status(guest.listDecks())).toBe(401);
    expect(await status(new KardoServer(URL, 'AAAA-BBBB').listDecks())).toBe(401);

    const account = await guest.join('invite', 'Aki');
    const typed = account.key.toLowerCase().replaceAll('-', ' ');
    expect(await new KardoServer(URL, typed).getAccount()).toMatchObject({ name: 'Aki', admin: false });
    expect((await guest.join('admin', 'Boss')).admin).toBe(true);
  });

  it('forgets a deleted account', async () => {
    const server = await join('invite', 'Gone');
    await server.deleteAccount();
    expect(await status(server.getAccount())).toBe(401);
  });
});

describe('shared decks', () => {
  it('delivers cards and media, but no study records or personal decks', async () => {
    const teacher = await join('invite', 'Teacher');
    const pc = await createDevice();
    // Two files of 12 MB do not fit in one part.
    for (const name of ['heart.png', 'heart.mp3']) pc.media.set(name, new Uint8Array(12_000_000).fill(name.length));
    const { deck } = await addCard(pc, 'Biology', 'heart', '<img src="heart.png"> [sound:heart.mp3]');
    await addCard(pc, 'Private exam notes', 'secret');
    await answer(pc, 'heart', 4);
    await shareDeck(teacher, pc.repo, deck.id, pc.read, () => {});

    const student = await join('invite', 'Student');
    const phone = await createDevice();
    const shared = await download(student, phone, 'Biology');
    expect(shared).toMatchObject({ parts: 3, cards: 1, ownerName: 'Teacher', mine: false, canDelete: false });
    expect(phone.media).toEqual(pc.media);
    expect((await phone.repo.getAllCardsWithNotes()).map((c) => [c.note.sfld, c.card.type])).toEqual([['heart', 0]]);
    expect((await student.listDecks()).decks.map((d) => d.name)).toEqual(['Biology']);
  });

  it('replaces the shared copy when its owner shares again', async () => {
    const teacher = await join('invite', 'Teacher');
    const pc = await createDevice();
    const { deck } = await addCard(pc, 'History', '1492');
    await shareDeck(teacher, pc.repo, deck.id, pc.read, () => {});
    const phone = await createDevice();
    const student = await join('invite', 'Student');
    const before = await download(student, phone, 'History');

    await addCard(pc, 'History', '1789');
    await shareDeck(teacher, pc.repo, deck.id, pc.read, () => {});
    expect(await status(student.getPart(before, 0))).toBe(404);
    expect((await student.listDecks()).decks.filter((d) => d.name === 'History')).toHaveLength(1);
    await download(student, phone, 'History');
    expect((await phone.repo.getAllCardsWithNotes()).map((c) => c.note.sfld).sort()).toEqual(['1492', '1789']);
    expect(await status(student.startUpload({ deck: before.id, name: 'x', cards: 1, parts: 1, bytes: 1 }))).toBe(403);
  });

  it('can be deleted by its owner or an admin, which frees the space at once', async () => {
    const teacher = await join('invite', 'Teacher');
    const admin = await join('admin', 'Boss');
    const student = await join('invite', 'Student');
    const pc = await createDevice();
    const phone = await createDevice();
    const { deck } = await addCard(pc, 'Trial', 'q');
    const used = (await admin.listDecks()).usedBytes;
    await shareDeck(teacher, pc.repo, deck.id, pc.read, () => {});
    const shared = await download(student, phone, 'Trial');
    await answer(phone, 'q', 3);
    await syncLinkedDecks(student, phone.repo);
    expect(await student.getProgress(shared.id)).not.toBeNull();

    expect(await status(student.deleteDeck(shared.id))).toBe(403);
    await admin.deleteDeck(shared.id);
    expect((await admin.listDecks()).usedBytes).toBe(used);
    expect(await status(student.getPart(shared, 0))).toBe(404);
    expect(await student.getProgress(shared.id)).toBeNull();

    // The phone asks, and asks again until there is an answer. The original stays without a question.
    for (let i = 0; i < 2; i++) {
      expect((await syncLinkedDecks(student, phone.repo)).ended).toMatchObject([{ id: shared.id, name: 'Trial' }]);
    }
    await keepEndedDecks(phone.repo, (await syncLinkedDecks(student, phone.repo)).ended);
    expect(await getLinkedDecks(phone.repo)).toEqual({});
    expect(await phone.repo.getAllCardsWithNotes()).toHaveLength(1);
    expect((await syncLinkedDecks(teacher, pc.repo)).ended).toEqual([]);
    expect(await getLinkedDecks(pc.repo)).toEqual({});
    await shareDeck(teacher, pc.repo, deck.id, pc.read, () => {});
    expect((await student.listDecks()).decks.some((d) => d.name === 'Trial')).toBe(true);
  });

  it('offers new and updated decks, but not one that was deleted on the device', async () => {
    const teacher = await join('invite', 'Teacher');
    const student = await join('invite', 'Student');
    const pc = await createDevice();
    const phone = await createDevice();
    const pendingNames = async (server: KardoServer, device: Device) =>
      (await syncLinkedDecks(server, device.repo)).pending.map((d) => d.name).filter((name) => name === 'Auto');

    const { deck } = await addCard(pc, 'Auto', 'auto 1');
    await shareDeck(teacher, pc.repo, deck.id, pc.read, () => {});
    expect(await pendingNames(teacher, pc)).toEqual([]);
    expect(await pendingNames(student, phone)).toEqual(['Auto']);
    await download(student, phone, 'Auto');
    expect(await pendingNames(student, phone)).toEqual([]);

    await addCard(pc, 'Auto', 'auto 2');
    await shareDeck(teacher, pc.repo, deck.id, pc.read, () => {});
    expect(await pendingNames(student, phone)).toEqual(['Auto']);

    await phone.repo.deleteDeck(phone.repo.getDeckByName('Auto')!.id);
    expect(await pendingNames(student, phone)).toEqual([]);
    await download(student, phone, 'Auto');
    expect(await phone.repo.getAllCardsWithNotes()).toHaveLength(2);
    expect(Object.values(await getLinkedDecks(phone.repo))[0].removed).toBeUndefined();
  });

  it('deletes only what was downloaded when a deck has ended', async () => {
    const teacher = await join('invite', 'Teacher');
    const student = await join('invite', 'Student');
    const pc = await createDevice();
    const phone = await createDevice();
    for (const name of ['a.png', 'b.png', 'c.png']) pc.media.set(name, new Uint8Array(10));
    const { deck } = await addCard(pc, 'Exam::One', 'one', '<img src="a.png"> <img src="b.png">');
    const { deck: early } = await addCard(pc, 'Early', 'early', '<img src="c.png">');
    const { deck: live } = await addCard(pc, 'Live', 'live');

    // This note was on the phone before it was shared, and these cards are the user's own.
    const { importApkgBuffer, exportApkgBuffer } = await import('../../src/core/apkg/codec');
    await importApkgBuffer(phone.repo, await exportApkgBuffer(pc.repo, { deckId: early.id, includeScheduling: false }));
    await addCard(phone, 'Mine', 'mine', '<img src="b.png">');
    await addCard(phone, 'Early', 'added by me');

    for (const id of [deck.id, early.id, live.id]) await shareDeck(teacher, pc.repo, id, pc.read, () => {});
    const shared = [await download(student, phone, 'Exam / One'), await download(student, phone, 'Early')];
    await download(student, phone, 'Live');
    for (const { id } of shared) await teacher.deleteDeck(id);

    const { ended } = await syncLinkedDecks(student, phone.repo);
    expect(ended.map((d) => d.name)).toEqual(['Exam::One']);
    await deleteEndedDecks(phone.repo, ended, async (names) => names.forEach((name) => phone.media.delete(name)));
    expect((await phone.repo.getAllCardsWithNotes()).map((c) => c.note.sfld).sort()).toEqual([
      'added by me',
      'early',
      'live',
      'mine',
    ]);
    expect(phone.repo.getDecks().map((d) => d.name).sort()).toEqual(['Default', 'Early', 'Live', 'Mine']);
    expect([...phone.media.keys()].sort()).toEqual(['b.png', 'c.png']);
    expect(Object.keys(await getLinkedDecks(phone.repo))).toHaveLength(1);
  });

  it('refuses uploads that are incomplete or exceed the free space', async () => {
    const server = await join('invite', 'Uploader');
    const { version } = await server.startUpload({ name: 'Half', cards: 1, parts: 2, bytes: 100 });
    await server.putPart(version, 0, new Uint8Array(10));
    expect(await status(server.putPart(version, 1, new Uint8Array(101)))).toBe(413);
    expect(await status(server.publish(version))).toBe(409);

    const { usedBytes } = await server.listDecks();
    await server.startUpload({ name: 'Half again', cards: 1, parts: 2, bytes: 100 });
    expect((await server.listDecks()).usedBytes).toBe(usedBytes);
    expect(await status(server.publish(version))).toBe(404);
    expect(await status(server.startUpload({ name: 'Huge', cards: 1, parts: 9, bytes: 9_500_000_000 }))).toBe(507);
  });
});

describe('study records', () => {
  it('merges what two devices of one person learned and keeps it from everyone else', async () => {
    const teacher = await join('invite', 'Teacher');
    const pc = await createDevice();
    for (const front of ['a', 'b', 'c']) await addCard(pc, 'Merge', front);
    await shareDeck(teacher, pc.repo, (await pc.repo.ensureDeck('Merge')).id, pc.read, () => {});

    const student = await join('invite', 'Student');
    const [phone, tablet, other] = [await createDevice(), await createDevice(), await createDevice()];
    // Collections made on different days count due dates from different origins.
    await tablet.repo.db.run('UPDATE col SET crt = crt - 86400 * 40');
    await tablet.repo.reloadMeta();
    await download(student, phone, 'Merge');
    await download(student, tablet, 'Merge');
    await download(await join('invite', 'Other'), other, 'Merge');

    const now = Date.now();
    await answer(phone, 'a', 4, now - 3000);
    await answer(tablet, 'b', 4, now - 2000);
    await answer(tablet, 'a', 1, now - 1000); // the later answer to the same card wins
    await syncLinkedDecks(student, phone.repo);
    await syncLinkedDecks(student, tablet.repo);
    await syncLinkedDecks(student, phone.repo);

    const { guids } = Object.values(await getLinkedDecks(phone.repo))[0];
    const onPhone = await collectProgress(phone.repo, guids);
    expect(onPhone).toEqual(await collectProgress(tablet.repo, guids));
    expect(Object.keys(onPhone.reviews)).toHaveLength(3);
    const deck = await phone.repo.ensureDeck('Merge');
    expect(await phone.repo.getDeckCounts(deck.id)).toEqual(
      await tablet.repo.getDeckCounts((await tablet.repo.ensureDeck('Merge')).id)
    );
    expect(phone.repo.getDecks().find((d) => d.id === deck.id)!.newToday[1]).toBe(2);
    expect((await collectProgress(other.repo, guids)).reviews).toEqual({});

    // A new phone gets everything back.
    const replacement = await createDevice();
    await download(student, replacement, 'Merge');
    expect(await collectProgress(replacement.repo, guids)).toEqual(onPhone);
  });

  it('notices when another device saved in between', async () => {
    const server = await join('invite', 'Racer');
    const pc = await createDevice();
    const { deck } = await addCard(pc, 'Race', 'q');
    await shareDeck(server, pc.repo, deck.id, pc.read, () => {});
    const [id] = Object.keys(await getLinkedDecks(pc.repo));
    await server.putProgress(id, new Uint8Array([1]));
    expect(await status(server.putProgress(id, new Uint8Array([2])))).toBe(412);
    const { version } = (await server.getProgress(id))!;
    await server.putProgress(id, new Uint8Array([3]), version);
    expect(await status(server.putProgress(id, new Uint8Array([4]), version))).toBe(412);
  });
});
