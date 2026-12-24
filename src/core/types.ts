export type CardType = 0 | 1 | 2 | 3; // 0=new, 1=learn, 2=review, 3=relearn

export type CardQueue =
  | -3 // scheduler buried
  | -2 // user buried
  | -1 // suspended
  | 0  // new
  | 1  // intraday learning
  | 2  // review
  | 3  // interday learning (day learn)
  | 4; // preview / cram

export type Rating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export type CardFlag = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type RevlogType = 0 | 1 | 2 | 3 | 4; // 0=learn, 1=review, 2=relearn, 3=filtered, 4=manual

export type GraveType = 0 | 1 | 2; // 0=card, 1=note, 2=deck

export interface NoteFieldDef {
  name: string;
  ord: number;
  sticky: boolean;
  rtl: boolean;
  font: string;
  size: number;
  description?: string;
}

export interface CardTemplateDef {
  name: string;
  ord: number;
  qfmt: string;
  afmt: string;
  bqfmt?: string;
  bafmt?: string;
  did?: number | null;
}

export interface NoteType {
  id: number;
  name: string;
  type: 0 | 1; // 0=standard, 1=cloze
  mod: number;
  usn: number;
  sortf: number;
  did: number | null;
  flds: NoteFieldDef[];
  tmpls: CardTemplateDef[];
  css: string;
  latexPre?: string;
  latexPost?: string;
}

export interface DeckConfig {
  id: number;
  name: string;
  mod: number;
  usn: number;
  maxTaken: number;
  autoplay: boolean;
  timer: 0 | 1;
  replayq: boolean;
  new: {
    perDay: number;
    delays: number[]; // minutes
    ints: [number, number, number]; // [graduating, easy, unused]
    initialFactor: number; // e.g., 2500 (250%)
    order: 0 | 1; // 0=random, 1=due
    bury: boolean;
  };
  rev: {
    perDay: number;
    ease4: number; // easy bonus (1.3)
    ivlFct: number; // interval modifier (1.0)
    maxIvl: number; // 36500
    hardFactor: number; // 1.2
    bury: boolean;
  };
  lapse: {
    delays: number[]; // minutes
    mult: number; // 0.0
    minInt: number; // 1
    leechFails: number; // 8
    leechAction: 0 | 1; // 0=suspend, 1=tag only
  };
  fsrs: {
    enabled: boolean;
    desiredRetention: number; // 0.70 - 0.97 (default 0.90)
    weights: number[]; // FSRS-6 (21 weights) or FSRS-5 (19 weights)
    maximumInterval: number;
    enableFuzz: boolean;
    enableShortTerm: boolean;
  };
}

export interface AnkiDeck {
  id: number;
  name: string;
  mod: number;
  usn: number;
  conf: number; // DeckConfig id
  desc: string;
  collapsed: boolean;
  dyn: 0 | 1; // 1 = filtered deck
  terms?: [string, number, number][]; // filtered deck search terms
  resched?: boolean;
  separate?: boolean; // required by Anki's filtered deck format
  newToday: [number, number]; // [dayIndex, count]
  revToday: [number, number];
  lrnToday: [number, number];
  timeToday: [number, number];
}

export interface AnkiNote {
  id: number;
  guid: string;
  mid: number;
  mod: number;
  usn: number;
  tags: string[];
  flds: string[];
  sfld: string;
  csum: number;
  flags: number;
  data: string;
}

export interface FsrsCardData {
  s?: number; // stability
  d?: number; // difficulty
  dr?: number; // desired retention at last review
  lrt?: number; // last review timestamp (s), as written by Anki
  l?: number; // last review timestamp (ms), written by Kardo 1.0.0
  decay?: number;
}

export interface AnkiCard {
  id: number;
  nid: number;
  did: number;
  ord: number;
  mod: number;
  usn: number;
  type: CardType;
  queue: CardQueue;
  due: number; // new: position; learn: epoch seconds; review: day index since crt
  ivl: number; // positive = days, negative = seconds
  factor: number; // permille ease (2500 = 250%)
  reps: number;
  lapses: number;
  left: number; // (remaining_today * 1000) + remaining_total
  odue: number;
  odid: number;
  flags: CardFlag;
  data: string; // JSON string containing FsrsCardData
}

export interface RevlogEntry {
  id: number; // epoch ms
  cid: number;
  usn: number;
  ease: Rating;
  ivl: number; // positive=days, negative=seconds
  lastIvl: number;
  factor: number;
  time: number; // ms spent answering (capped at maxTaken * 1000)
  type: RevlogType;
}

export interface GraveEntry {
  usn: number;
  oid: number;
  type: GraveType;
}

export interface CollectionMeta {
  id: number;
  crt: number; // creation epoch seconds (normalized to rollover hour)
  mod: number; // last modified ms
  scm: number; // schema mod time ms
  ver: number; // schema version (11)
  dty: number;
  usn: number;
  ls: number; // last sync ms
  conf: {
    activeDecks: number[];
    curDeck: number;
    newSpread: number;
    collapseTime: number; // seconds (default 1200 = 20m)
    timeLim: number;
    estTimes: boolean;
    dueCounts: boolean;
    curModel: number;
    nextPos: number;
    sortType: string;
    sortBackwards: boolean;
    addToCur: boolean;
    rollover: number; // hour of day for new day (default 4)
    schedVer: number;
    sched2021: boolean;
  };
}

export interface StudyCounts {
  newCount: number;
  learnCount: number;
  reviewCount: number;
  totalCards: number;
}

export interface DeckTreeNode {
  deck: AnkiDeck;
  shortName: string;
  depth: number;
  counts: StudyCounts;
  children: DeckTreeNode[];
}

export interface CardWithNote {
  card: AnkiCard;
  note: AnkiNote;
  noteType: NoteType;
  deck: AnkiDeck;
}

export interface ScheduleOption {
  rating: Rating;
  label: string;
  intervalText: string;
  nextCard: AnkiCard;
  revlogIvl: number;
  revlogType: RevlogType;
  isLeech: boolean;
}

export interface SchedulePreview {
  1: ScheduleOption;
  2: ScheduleOption;
  3: ScheduleOption;
  4: ScheduleOption;
}

export interface UndoRecord {
  cardBefore: AnkiCard;
  revlogId: number;
  deckId: number;
  wasNew: boolean;
  wasReview: boolean;
  wasLearn: boolean;
  leechTagAdded: boolean;
  noteId: number;
  buriedSiblingIds: number[];
}

export type ThemeMode = 'system' | 'light' | 'dark' | 'oled';

export type GestureAction =
  | 'none'
  | 'flip_or_good'
  | 'again'
  | 'hard'
  | 'good'
  | 'easy'
  | 'undo'
  | 'bury_card'
  | 'suspend_card'
  | 'toggle_whiteboard'
  | 'play_audio'
  | 'flag_red';

export interface AppPreferences {
  themeMode: ThemeMode;
  hapticsEnabled: boolean;
  showRemainingCounts: boolean;
  showButtonTimes: boolean;
  showAnswerTimer: boolean;
  autoplayAudio: boolean;
  audioSpeed: number;
  cardFontScale: number;
  gestures: {
    swipeLeft: GestureAction;
    swipeRight: GestureAction;
    swipeUp: GestureAction;
    swipeDown: GestureAction;
    doubleTap: GestureAction;
  };
  sync: {
    serverUrl: string; // default https://sync.ankiweb.net/
    username: string;
    autoSyncOnOpen: boolean;
    syncMedia: boolean;
    lastSyncAt: number;
  };
}

export interface DailyReviewStat {
  dateKey: string; // YYYY-MM-DD
  dayIndex: number;
  reviews: number;
  againCount: number;
  goodCount: number;
  timeMs: number;
}

export interface StudyStats {
  totalCards: number;
  newCards: number;
  learningCards: number;
  youngCards: number;
  matureCards: number;
  suspendedCards: number;
  buriedCards: number;
  reviewedToday: number;
  timeTodayMs: number;
  currentStreakDays: number;
  longestStreakDays: number;
  dailyAverageReviews: number;
  trueRetentionPct: number | null;
  matureRetentionPct: number | null;
  heatmap: DailyReviewStat[]; // last 140 days
  forecast: { dayOffset: number; count: number; matureCount: number }[]; // next 30 days
  hourlyBreakdown: { hour: number; reviews: number; passRate: number }[];
  buttonCounts: { 1: number; 2: number; 3: number; 4: number };
  avgStabilityDays: number;
  avgDifficulty: number;
}
