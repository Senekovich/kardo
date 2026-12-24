import { FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6';
import type { AnkiDeck, AppPreferences, CollectionMeta, DeckConfig, NoteType } from '../types';

export const ANKI_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS col (
    id              integer primary key,
    crt             integer not null,
    mod             integer not null,
    scm             integer not null,
    ver             integer not null,
    dty             integer not null,
    usn             integer not null,
    ls              integer not null,
    conf            text not null,
    models          text not null,
    decks           text not null,
    dconf           text not null,
    tags            text not null
);

CREATE TABLE IF NOT EXISTS notes (
    id              integer primary key,
    guid            text not null,
    mid             integer not null,
    mod             integer not null,
    usn             integer not null,
    tags            text not null,
    flds            text not null,
    sfld            text not null,
    csum            integer not null,
    flags           integer not null,
    data            text not null
);

CREATE TABLE IF NOT EXISTS cards (
    id              integer primary key,
    nid             integer not null,
    did             integer not null,
    ord             integer not null,
    mod             integer not null,
    usn             integer not null,
    type            integer not null,
    queue           integer not null,
    due             integer not null,
    ivl             integer not null,
    factor          integer not null,
    reps            integer not null,
    lapses          integer not null,
    left            integer not null,
    odue            integer not null,
    odid            integer not null,
    flags           integer not null,
    data            text not null
);

CREATE TABLE IF NOT EXISTS revlog (
    id              integer primary key,
    cid             integer not null,
    usn             integer not null,
    ease            integer not null,
    ivl             integer not null,
    lastIvl         integer not null,
    factor          integer not null,
    time            integer not null,
    type            integer not null
);

CREATE TABLE IF NOT EXISTS graves (
    usn             integer not null,
    oid             integer not null,
    type            integer not null
);

CREATE TABLE IF NOT EXISTS kardo_meta (
    key             text primary key,
    value           text not null
);

CREATE INDEX IF NOT EXISTS ix_notes_usn ON notes (usn);
CREATE INDEX IF NOT EXISTS ix_notes_csum ON notes (csum);
CREATE INDEX IF NOT EXISTS ix_cards_usn ON cards (usn);
CREATE INDEX IF NOT EXISTS ix_cards_nid ON cards (nid);
CREATE INDEX IF NOT EXISTS ix_cards_sched ON cards (did, queue, due);
CREATE INDEX IF NOT EXISTS ix_revlog_usn ON revlog (usn);
CREATE INDEX IF NOT EXISTS ix_revlog_cid ON revlog (cid);
`;

export const DEFAULT_CARD_CSS = `.card {
  font-family: -apple-system, BlinkMacSystemFont, "Plus Jakarta Sans", "Hiragino Sans", sans-serif;
  font-size: 21px;
  line-height: 1.55;
  text-align: center;
  color: inherit;
}
.cloze {
  font-weight: 700;
  color: #2563EB;
}
.nightMode .cloze {
  color: #60A5FA;
}
hr#answer {
  border: 0;
  height: 1px;
  background: rgba(128, 128, 128, 0.25);
  margin: 18px 0;
}
.extra {
  margin-top: 14px;
  font-size: 16px;
  opacity: 0.78;
}
`;

export const DEFAULT_BASIC_MODEL_ID = 1700000000001;
export const DEFAULT_REVERSED_MODEL_ID = 1700000000002;
export const DEFAULT_TYPE_MODEL_ID = 1700000000003;
export const DEFAULT_CLOZE_MODEL_ID = 1700000000004;

export function createDefaultNoteTypes(nowSec: number): Record<string, NoteType> {
  return {
    [String(DEFAULT_BASIC_MODEL_ID)]: {
      id: DEFAULT_BASIC_MODEL_ID,
      name: 'Basic',
      type: 0,
      mod: nowSec,
      usn: -1,
      sortf: 0,
      did: 1,
      css: DEFAULT_CARD_CSS,
      flds: [
        { name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 },
        { name: 'Back', ord: 1, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 },
      ],
      tmpls: [
        {
          name: 'Card 1',
          ord: 0,
          qfmt: '{{Front}}',
          afmt: '{{FrontSide}}\n\n<hr id="answer">\n\n{{Back}}',
        },
      ],
    },
    [String(DEFAULT_REVERSED_MODEL_ID)]: {
      id: DEFAULT_REVERSED_MODEL_ID,
      name: 'Basic (and reversed card)',
      type: 0,
      mod: nowSec,
      usn: -1,
      sortf: 0,
      did: 1,
      css: DEFAULT_CARD_CSS,
      flds: [
        { name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 },
        { name: 'Back', ord: 1, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 },
      ],
      tmpls: [
        {
          name: 'Card 1',
          ord: 0,
          qfmt: '{{Front}}',
          afmt: '{{FrontSide}}\n\n<hr id="answer">\n\n{{Back}}',
        },
        {
          name: 'Card 2',
          ord: 1,
          qfmt: '{{Back}}',
          afmt: '{{FrontSide}}\n\n<hr id="answer">\n\n{{Front}}',
        },
      ],
    },
    [String(DEFAULT_TYPE_MODEL_ID)]: {
      id: DEFAULT_TYPE_MODEL_ID,
      name: 'Basic (type in the answer)',
      type: 0,
      mod: nowSec,
      usn: -1,
      sortf: 0,
      did: 1,
      css: DEFAULT_CARD_CSS,
      flds: [
        { name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 },
        { name: 'Back', ord: 1, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 },
      ],
      tmpls: [
        {
          name: 'Card 1',
          ord: 0,
          qfmt: '{{Front}}\n\n{{type:Back}}',
          afmt: '{{Front}}\n\n<hr id="answer">\n\n{{type:Back}}',
        },
      ],
    },
    [String(DEFAULT_CLOZE_MODEL_ID)]: {
      id: DEFAULT_CLOZE_MODEL_ID,
      name: 'Cloze',
      type: 1,
      mod: nowSec,
      usn: -1,
      sortf: 0,
      did: 1,
      css: DEFAULT_CARD_CSS,
      flds: [
        { name: 'Text', ord: 0, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 20 },
        { name: 'Back Extra', ord: 1, sticky: false, rtl: false, font: 'Plus Jakarta Sans', size: 18 },
      ],
      tmpls: [
        {
          name: 'Cloze',
          ord: 0,
          qfmt: '{{cloze:Text}}',
          afmt: '{{cloze:Text}}<div class="extra">{{Back Extra}}</div>',
        },
      ],
    },
  };
}

export function createDefaultDeckConfig(nowSec: number): Record<string, DeckConfig> {
  return {
    '1': {
      id: 1,
      name: 'Default',
      mod: nowSec,
      usn: -1,
      maxTaken: 60,
      autoplay: true,
      timer: 0,
      replayq: true,
      new: {
        perDay: 20,
        delays: [1, 10],
        ints: [1, 4, 7],
        initialFactor: 2500,
        order: 1,
        bury: true,
      },
      rev: {
        perDay: 200,
        ease4: 1.3,
        ivlFct: 1.0,
        maxIvl: 36500,
        hardFactor: 1.2,
        bury: true,
      },
      lapse: {
        delays: [10],
        mult: 0.0,
        minInt: 1,
        leechFails: 8,
        leechAction: 1,
      },
      fsrs: {
        enabled: true,
        desiredRetention: 0.9,
        weights: [...FSRS6_DEFAULT_WEIGHTS],
        maximumInterval: 36500,
        enableFuzz: true,
        enableShortTerm: true,
      },
    },
  };
}

export function createDefaultDecks(nowSec: number): Record<string, AnkiDeck> {
  return {
    '1': {
      id: 1,
      name: 'Default',
      mod: nowSec,
      usn: -1,
      conf: 1,
      desc: '',
      collapsed: false,
      dyn: 0,
      newToday: [0, 0],
      revToday: [0, 0],
      lrnToday: [0, 0],
      timeToday: [0, 0],
    },
  };
}

export function createDefaultCollectionConf(): CollectionMeta['conf'] {
  return {
    activeDecks: [1],
    curDeck: 1,
    newSpread: 0,
    collapseTime: 1200,
    timeLim: 0,
    estTimes: true,
    dueCounts: true,
    curModel: DEFAULT_BASIC_MODEL_ID,
    nextPos: 1,
    sortType: 'noteFld',
    sortBackwards: false,
    addToCur: true,
    rollover: 4,
    // Without these, Anki treats the collection as using its discontinued v1 scheduler.
    schedVer: 2,
    sched2021: true,
  };
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  themeMode: 'system',
  hapticsEnabled: true,
  showRemainingCounts: true,
  showButtonTimes: true,
  showAnswerTimer: true,
  autoplayAudio: true,
  audioSpeed: 1.0,
  cardFontScale: 1.0,
  gestures: {
    swipeLeft: 'again',
    swipeRight: 'good',
    swipeUp: 'easy',
    swipeDown: 'undo',
    doubleTap: 'toggle_whiteboard',
  },
  sync: {
    serverUrl: 'https://sync.ankiweb.net/',
    username: '',
    autoSyncOnOpen: false,
    syncMedia: true,
    lastSyncAt: 0,
  },
};
