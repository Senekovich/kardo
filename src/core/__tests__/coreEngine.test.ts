import { gzipSync, strToU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { decodeAnki21bMediaProtobuf, exportApkgBuffer, importApkgBuffer, restoreBackupBuffer } from '../apkg/codec';
import { MemorySqliteDriver } from '../database/driver';
import { AnkiRepository, generateUniqueId } from '../database/repository';
import { DEFAULT_BASIC_MODEL_ID, DEFAULT_CLOZE_MODEL_ID, DEFAULT_TYPE_MODEL_ID } from '../database/schema';
import { computeTypeDiffHtml, renderCard, renderCloze, renderFurigana } from '../renderer/cardRenderer';
import { UndoStack, formatInterval, previewRatings } from '../scheduler/scheduler';
import { filterCardsByAnkiQuery } from '../search/queryParser';
import { AnkiSyncClient } from '../sync/ankiSyncClient';
import { seedSampleDecks } from './sampleDecks';

async function createTestRepo(): Promise<AnkiRepository> {
  const driver = await MemorySqliteDriver.create();
  const repo = new AnkiRepository(driver);
  await repo.init();
  return repo;
}

describe('FSRS-6 & Anki v3 SM-2 Scheduler', () => {
  it('computes realistic FSRS-6 intervals and persists stability/difficulty in card.data', async () => {
    const repo = await createTestRepo();
    const deck = await repo.ensureDeck('Biochemistry');
    const { cards } = await repo.addNote({
      deckId: deck.id,
      noteTypeId: DEFAULT_BASIC_MODEL_ID,
      fields: ['Rate-limiting enzyme of glycolysis?', 'Phosphofructokinase-1 (PFK-1)'],
      tags: ['biochem'],
    });

    const card = cards[0];
    const config = repo.getDeckConfigForDeck(deck.id);
    expect(config.fsrs.enabled).toBe(true);

    const nowMs = Date.now();
    const today = repo.getTodayDayIndex(nowMs);
    const preview = previewRatings(card, config, nowMs, today);

    expect(preview[1].intervalText).toBe('1m');
    expect(preview[3].intervalText).toBe('10m');
    expect(preview[4].nextCard.type).toBe(2);
    expect(preview[4].nextCard.ivl).toBeGreaterThanOrEqual(1);

    const fsrsData = JSON.parse(preview[4].nextCard.data);
    expect(fsrsData.s).toBeGreaterThan(0);
    expect(fsrsData.d).toBeGreaterThan(0);

    // Commit rating and verify Undo restores exact prior state
    const undoStack = new UndoStack();
    const committed = await repo.commitAnswer({
      card,
      rating: 4,
      answerDurationMs: 2400,
      nowMs,
    });
    undoStack.push(committed.undo);

    const after = await repo.getCard(card.id);
    expect(after?.type).toBe(2);
    expect(after?.reps).toBe(1);

    const popped = undoStack.pop()!;
    await repo.undoAnswer(popped);
    const restored = await repo.getCard(card.id);
    expect(restored?.type).toBe(0);
    expect(restored?.reps).toBe(0);
    expect((await repo.getCardRevlog(card.id)).length).toBe(0);
  });

  it('supports Anki v3 SM-2 scheduler with lapse leech detection', async () => {
    const repo = await createTestRepo();
    const deck = await repo.ensureDeck('SM2 Test');
    const cfg = repo.getDeckConfigForDeck(deck.id);
    cfg.fsrs.enabled = false;
    cfg.lapse.leechFails = 2;
    await repo.saveDeckConfig(cfg);

    const { cards } = await repo.addNote({
      deckId: deck.id,
      noteTypeId: DEFAULT_BASIC_MODEL_ID,
      fields: ['Q', 'A'],
    });

    const nowMs = Date.now();
    // Graduate immediately via Easy
    const step1 = await repo.commitAnswer({ card: cards[0], rating: 4, answerDurationMs: 1200, nowMs });
    expect(step1.updatedCard.ivl).toBe(4);
    expect(step1.updatedCard.type).toBe(2);

    // Lapse twice to trigger leech tag
    const cLapse1 = { ...step1.updatedCard, type: 2 as const, queue: 2 as const };
    const r1 = await repo.commitAnswer({ card: cLapse1, rating: 1, answerDurationMs: 1500, nowMs: nowMs + 5000 });
    expect(r1.isLeech).toBe(false);

    const cLapse2 = { ...r1.updatedCard, type: 2 as const, queue: 2 as const };
    const r2 = await repo.commitAnswer({ card: cLapse2, rating: 1, answerDurationMs: 1500, nowMs: nowMs + 10000 });
    expect(r2.isLeech).toBe(true);

    const note = await repo.getNote(cards[0].nid);
    expect(note?.tags).toContain('leech');
  });

  it('formats negative second intervals and positive day/month/year intervals cleanly', () => {
    expect(formatInterval(-45)).toBe('<45s');
    expect(formatInterval(-600)).toBe('10m');
    expect(formatInterval(1)).toBe('1d');
    expect(formatInterval(45)).toBe('1.5mo');
    expect(formatInterval(730)).toBe('2y');
  });
});

describe('Card Renderer (Mustache, Cloze, Furigana, Type-Diff, Audio)', () => {
  it('renders Cloze deletions with hints on front and reveals active cloze on back', () => {
    const text = 'The {{c1::mitochondria::organelle}} produces {{c2::ATP}}.';
    expect(renderCloze(text, 0, 'front')).toContain('[organelle]');
    expect(renderCloze(text, 0, 'front')).toContain('ATP');
    expect(renderCloze(text, 0, 'back')).toContain('cloze-answer">mitochondria</span>');
    expect(renderCloze(text, 1, 'front')).toContain('[...]');
  });

  it('renders Japanese furigana, kana, and kanji filters accurately', () => {
    const sample = '日本語[にほんご]を勉強[べんきょう]する';
    expect(renderFurigana(sample, 'furigana')).toContain('<ruby>日本語<rt>にほんご</rt></ruby>');
    expect(renderFurigana(sample, 'kana')).toBe('にほんごをべんきょうする');
    expect(renderFurigana(sample, 'kanji')).toBe('日本語を勉強する');
  });

  it('computes character-level diff for type-in-the-answer cards', () => {
    const diff = computeTypeDiffHtml('kardo', 'kardio');
    expect(diff).toContain('typeGood');
    expect(diff).toContain('typeMissed');
  });

  it('extracts [sound:...] clips and renders interactive audio pills & type inputs', async () => {
    const repo = await createTestRepo();
    const deck = await repo.ensureDeck('AudioDeck');
    const { note, cards } = await repo.addNote({
      deckId: deck.id,
      noteTypeId: DEFAULT_TYPE_MODEL_ID,
      fields: ['Listen: [sound:hello.mp3]', 'bonjour'],
    });
    const noteType = repo.getNoteType(note.mid)!;

    const front = renderCard({ card: cards[0], note, noteType, deck, side: 'front' });
    expect(front.soundFiles).toEqual(['hello.mp3']);
    expect(front.hasTypeInput).toBe(true);
    expect(front.bodyHtml).toContain('kardo-audio-pill');

    const back = renderCard({
      card: cards[0],
      note,
      noteType,
      deck,
      side: 'back',
      typedAnswer: 'bonjur',
    });
    expect(back.bodyHtml).toContain('type-diff');
  });
});

describe('Anki Query Search Parser', () => {
  it('filters cards by deck, tag, is:state, flag, prop, negation, and OR', async () => {
    const repo = await createTestRepo();
    await seedSampleDecks(repo);
    const all = await repo.getAllCardsWithNotes();
    const ctx = { todayDayIndex: repo.getTodayDayIndex(), nowSec: Math.floor(Date.now() / 1000) };

    const medCards = filterCardsByAnkiQuery(all, 'deck:"Starter::Medicine & Physiology"', ctx);
    expect(medCards.length).toBeGreaterThanOrEqual(4);

    const clozeOnly = filterCardsByAnkiQuery(all, 'note:Cloze tag:cardiology', ctx);
    expect(clozeOnly.length).toBe(3);

    await repo.setCardFlag(all[0].card.id, 2);
    const updated = await repo.getAllCardsWithNotes();
    const flagged = filterCardsByAnkiQuery(updated, 'flag:2', ctx);
    expect(flagged.length).toBe(1);

    const negated = filterCardsByAnkiQuery(updated, '-flag:2', ctx);
    expect(negated.length).toBe(updated.length - 1);

    const orSearch = filterCardsByAnkiQuery(updated, 'tag:math OR tag:n3', ctx);
    expect(orSearch.length).toBe(2);
  });
});

describe('.apkg / .colpkg Bidirectional Codec & .anki21b Protobuf Media', () => {
  it('round-trips a deck with Cloze cards, scheduling, and media files through .apkg', async () => {
    const sourceRepo = await createTestRepo();
    const deck = await sourceRepo.ensureDeck('Peers::Organic Chemistry');
    const { cards } = await sourceRepo.addNote({
      deckId: deck.id,
      noteTypeId: DEFAULT_CLOZE_MODEL_ID,
      fields: [
        'SN2 reactions proceed with {{c1::inversion of configuration}} <img src="sn2.png"> [sound:sn2.mp3]',
        'Backside nucleophilic attack.',
      ],
      tags: ['orgo', 'exam1'],
    });

    await sourceRepo.commitAnswer({ card: cards[0], rating: 4, answerDurationMs: 1800 });

    const sourceMedia = new Map<string, Uint8Array>([
      ['sn2.png', new Uint8Array([137, 80, 78, 71])],
      ['sn2.mp3', new Uint8Array([73, 68, 51, 3])],
    ]);

    const apkgBytes = await exportApkgBuffer(sourceRepo, {
      deckId: deck.id,
      includeScheduling: true,
      mediaCallbacks: {
        saveMediaFile: async () => {},
        readMediaFile: async (f) => sourceMedia.get(f) ?? null,
      },
    });

    // Verify ZIP structure
    const unzipped = unzipSync(apkgBytes);
    expect(unzipped['collection.anki21']).toBeDefined();
    expect(unzipped['media']).toBeDefined();

    // Import into a brand new empty collection
    const targetRepo = await createTestRepo();
    const importedMedia = new Map<string, Uint8Array>();

    const summary = await importApkgBuffer(targetRepo, apkgBytes, {
      preserveScheduling: true,
      mediaCallbacks: {
        saveMediaFile: async (f, data) => {
          importedMedia.set(f, data);
        },
      },
    });

    expect(summary.notesImported).toBe(1);
    expect(summary.cardsImported).toBe(1);
    expect(summary.mediaFilesImported).toBe(2);
    expect(importedMedia.get('sn2.png')).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(importedMedia.get('sn2.mp3')).toEqual(new Uint8Array([73, 68, 51, 3]));

    const importedCards = await targetRepo.getAllCardsWithNotes();
    expect(importedCards.length).toBe(1);
    expect(importedCards[0].card.reps).toBe(1);
    expect(importedCards[0].deck.name).toBe('Peers::Organic Chemistry');
  });

  it('decodes Anki 23.10+ protobuf MediaEntries map', () => {
    // Wire format: field 1 (entry) -> field 1 (string name="diagram.webp")
    const nameBytes = strToU8('diagram.webp');
    const entry = new Uint8Array([0x0a, nameBytes.length, ...nameBytes]);
    const outer = new Uint8Array([0x0a, entry.length, ...entry]);
    const map = decodeAnki21bMediaProtobuf(outer);
    expect(map['0']).toBe('diagram.webp');
  });
});

describe('Anki sync client', () => {
  it('logs in, exchanges incremental chunks, and marks local entities clean', async () => {
    const repo = await createTestRepo();
    const deck = await repo.ensureDeck('SyncDeck');
    await repo.addNote({
      deckId: deck.id,
      noteTypeId: DEFAULT_BASIC_MODEL_ID,
      fields: ['Front sync', 'Back sync'],
    });

    // Set matching schema & initial usn=1 so incremental path runs
    await repo.db.run('UPDATE col SET usn = 1, scm = 123456 WHERE id = 1');
    await repo.reloadMeta();

    const calledEndpoints: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const endpoint = url.split('/').slice(-2).join('/');
      calledEndpoints.push(endpoint);
      expect(new Headers(init?.headers).get('Content-Type')).toContain('multipart/form-data');

      const respond = (obj: unknown) =>
        new Response(gzipSync(strToU8(JSON.stringify(obj))), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });

      if (endpoint === 'sync/hostKey') return respond({ key: 'secret_host_key', endpoint: 'https://sync2.example.com/' });
      if (endpoint === 'sync/meta') return respond({ scm: 123456, ts: 1000, mod: 999999, usn: 2, musn: 0, cont: true });
      if (endpoint === 'sync/start') return respond({ cards: [], notes: [], decks: [] });
      if (endpoint === 'sync/finish') return respond(1_700_000_000_000);
      if (endpoint === 'sync/applyChanges') return respond({ models: [], decks: [[], []] });
      if (endpoint === 'sync/chunk') return respond({ done: true, notes: [], cards: [], revlog: [] });
      if (endpoint === 'sync/applyChunk') return respond({});
      if (endpoint === 'sync/sanityCheck2') return respond({ status: 'ok' });
      return respond({});
    };

    const client = new AnkiSyncClient(mockFetch);
    const auth = await client.login('https://sync.example.com/', 'alice', 'pw123');
    expect(auth.hostKey).toBe('secret_host_key');
    expect(auth.endpoint).toBe('https://sync2.example.com/');

    const res = await client.sync(repo, auth, { syncMedia: false });
    expect(res.status).toBe('success');
    if (res.status === 'success') {
      expect(res.mode).toBe('incremental');
      expect(res.newUsn).toBe(3);
    }

    expect(calledEndpoints).toContain('sync/meta');
    expect(calledEndpoints).toContain('sync/applyChunk');
    expect(calledEndpoints).toContain('sync/sanityCheck2');
    expect(calledEndpoints).toContain('sync/finish');

    // Verify dirty notes/cards were stamped with newUsn=3
    const dirtyNotes = await repo.db.getFirst<{ c: number }>('SELECT COUNT(*) as c FROM notes WHERE usn = -1');
    expect(Number(dirtyNotes?.c)).toBe(0);
  });
});

describe('Regressions', () => {
  it('keeps ids unique when many notes are added in the same millisecond', () => {
    const ids = Array.from({ length: 5000 }, () => generateUniqueId(1_700_000_000_000));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('starts empty, with only the default deck', async () => {
    const repo = await createTestRepo();
    expect(repo.getDecks().map((d) => d.id)).toEqual([1]);
    expect(await repo.getAllCardsWithNotes()).toEqual([]);
  });

  it('refuses to rename a deck onto another deck or into itself', async () => {
    const repo = await createTestRepo();
    const a = await repo.ensureDeck('A');
    await repo.ensureDeck('B');
    await expect(repo.renameDeck(a.id, 'B')).rejects.toThrow();
    await expect(repo.renameDeck(a.id, 'A::Inner')).rejects.toThrow();
  });

  it('returns borrowed cards when a filtered deck is deleted', async () => {
    const repo = await createTestRepo();
    const home = await repo.ensureDeck('Home');
    const { cards } = await repo.addNote({ deckId: home.id, noteTypeId: DEFAULT_BASIC_MODEL_ID, fields: ['q', 'a'] });
    const cram = await repo.createFilteredDeck('Cram', [cards[0].id], false);
    expect((await repo.getCard(cards[0].id))?.did).toBe(cram.id);
    await repo.deleteDeck(cram.id);
    expect(await repo.getCard(cards[0].id)).toMatchObject({ did: home.id, odid: 0, due: cards[0].due });
  });

  it('counts a parent deck limit across its subdecks', async () => {
    const repo = await createTestRepo();
    const parent = await repo.ensureDeck('P');
    const childIds = [(await repo.ensureDeck('P::1')).id, (await repo.ensureDeck('P::2')).id];
    const conf = repo.getDeckConfigForDeck(parent.id);
    await repo.saveDeckConfig({ ...conf, new: { ...conf.new, perDay: 3 } });
    for (const deckId of childIds) {
      for (let i = 0; i < 3; i++) {
        await repo.addNote({ deckId, noteTypeId: DEFAULT_BASIC_MODEL_ID, fields: [`${deckId}-${i}`, 'a'] });
      }
    }
    expect((await repo.getDeckCounts(parent.id)).newCount).toBe(3);
  });

  it('renders the same card to the same HTML and keeps $ signs from the front', async () => {
    const repo = await createTestRepo();
    const deck = await repo.ensureDeck('R');
    const { cards } = await repo.addNote({
      deckId: deck.id,
      noteTypeId: DEFAULT_BASIC_MODEL_ID,
      fields: ["costs $$ and $' each", '[sound:back.mp3]'],
    });
    const item = (await repo.getCardWithNote(cards[0].id))!;
    const render = () => renderCard({ ...item, side: 'back', typedAnswer: '', isDark: false, isOled: false, fontScale: 1 });
    expect(render().html).toBe(render().html);
    expect(render().bodyHtml).toContain("$' each");
    expect(render().autoplayFiles).toEqual(['back.mp3']);
  });

  it('restores a backup over newer changes', async () => {
    const repo = await createTestRepo();
    await seedSampleDecks(repo);
    const before = await repo.getAllCardsWithNotes();
    const media = { saveMediaFile: async () => {}, readMediaFile: async () => null, listMediaFiles: async () => [] };
    const backup = await exportApkgBuffer(repo, { mediaCallbacks: media });
    await repo.deleteDeck(repo.getDeckByName('Starter')!.id);
    expect(await repo.getAllCardsWithNotes()).toEqual([]);
    await restoreBackupBuffer(repo, backup, media);
    const ids = (items: typeof before) => items.map((i) => i.card.id).sort();
    expect(ids(await repo.getAllCardsWithNotes())).toEqual(ids(before));
    expect(repo.getDeckByName('Starter::Japanese Core')).toBeDefined();
  });
});
