import {
  FSRS6Algorithm,
  FSRS6_DEFAULT_WEIGHTS,
  FSRS6_MODEL_BOUNDS,
  migrateFSRS6Parameters,
} from 'ts-fsrs/models/fsrs-6';
import { normalizeStartOfDay } from '../database/repository';
import type {
  AnkiCard,
  DeckConfig,
  FsrsCardData,
  Rating,
  RevlogEntry,
  RevlogType,
  ScheduleOption,
  SchedulePreview,
  UndoRecord,
} from '../types';

const DAY_SECONDS = 86400;

function lastReviewMs(data: FsrsCardData): number | null {
  if (data.lrt) return data.lrt * 1000;
  return data.l || null;
}

/** FSRS counts whole study days: 0 selects its same-day formula, which fractions would miss. */
function studyDaysBetween(fromMs: number, toMs: number, rolloverHour: number): number {
  const from = normalizeStartOfDay(fromMs, rolloverHour);
  const to = normalizeStartOfDay(toMs, rolloverHour);
  return Math.max(0, Math.round((to - from) / DAY_SECONDS));
}

export function parseFsrsData(dataStr: string): FsrsCardData {
  if (!dataStr || dataStr === '{}') return {};
  try {
    const parsed = JSON.parse(dataStr);
    if (parsed && typeof parsed === 'object') {
      return parsed as FsrsCardData;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

export function serializeFsrsData(data: FsrsCardData): string {
  return JSON.stringify(data);
}

export function normalizeFsrsWeights(weights: number[] | undefined): number[] {
  if (!weights || weights.length === 0) {
    return [...FSRS6_DEFAULT_WEIGHTS];
  }
  if (weights.length === FSRS6_DEFAULT_WEIGHTS.length) {
    return [...weights];
  }
  try {
    const migrated = migrateFSRS6Parameters(weights);
    if (migrated && migrated.length === FSRS6_DEFAULT_WEIGHTS.length) {
      return [...migrated];
    }
  } catch {
    // fallback below
  }
  return [...FSRS6_DEFAULT_WEIGHTS];
}

export function createFsrsAlgorithm(config: DeckConfig): FSRS6Algorithm {
  const weights = normalizeFsrsWeights(config.fsrs.weights);
  return new FSRS6Algorithm(weights, config.fsrs.enableShortTerm, FSRS6_MODEL_BOUNDS);
}

export function computeRetrievability(card: AnkiCard, config: DeckConfig, nowMs: number): number | null {
  const data = parseFsrsData(card.data);
  if (typeof data.s !== 'number' || data.s <= 0) return null;
  const lastMs = lastReviewMs(data) ?? card.mod * 1000;
  const elapsedDays = Math.max(0, (nowMs - lastMs) / (DAY_SECONDS * 1000));
  const algo = createFsrsAlgorithm(config);
  return algo.forgetting_curve(elapsedDays, data.s);
}

export function formatInterval(ivl: number): string {
  // Negative ivl means seconds (learning/relearning steps); positive means days
  if (ivl < 0) {
    const secs = Math.abs(ivl);
    if (secs < 60) return `<${Math.max(1, Math.round(secs))}s`;
    const mins = Math.round(secs / 60);
    if (mins < 60) return `${mins}m`;
    const hrs = Math.round((mins / 60) * 10) / 10;
    return `${hrs}h`;
  }
  if (ivl === 0) return '<1m';
  if (ivl < 30) return `${ivl}d`;
  if (ivl < 365) {
    const months = Math.round((ivl / 30) * 10) / 10;
    return `${months}mo`;
  }
  const years = Math.round((ivl / 365) * 10) / 10;
  return `${years}y`;
}

function deterministicFuzz(baseDays: number, cardId: number, reps: number, maxIvl: number, enabled: boolean): number {
  if (!enabled || baseDays < 2.5) {
    return Math.min(maxIvl, Math.max(1, Math.round(baseDays)));
  }
  let delta = 1;
  if (baseDays < 7) {
    delta = Math.max(1, Math.round(baseDays * 0.15));
  } else if (baseDays < 30) {
    delta = Math.max(1, Math.round(baseDays * 0.1));
  } else {
    delta = Math.max(1, Math.round(baseDays * 0.05));
  }
  const minIvl = Math.max(2, Math.round(baseDays - delta));
  const maxBounded = Math.min(maxIvl, Math.round(baseDays + delta));
  if (maxBounded <= minIvl) return minIvl;
  // Deterministic PRNG seeded by cardId + reps so previews match committed schedules
  const hash = Math.abs(((cardId * 2654435761) ^ (reps * 2246822519)) % 10000) / 10000;
  return Math.min(maxIvl, Math.max(1, Math.floor(minIvl + hash * (maxBounded - minIvl + 1))));
}

function encodeLeft(remaining: number): number {
  const r = Math.max(0, remaining);
  return r * 1000 + r;
}

function decodeLeft(left: number): number {
  return left % 1000;
}

function ratingLabel(rating: Rating): string {
  switch (rating) {
    case 1:
      return 'Again';
    case 2:
      return 'Hard';
    case 3:
      return 'Good';
    case 4:
      return 'Easy';
  }
}

function scheduleSm2Option(
  card: AnkiCard,
  rating: Rating,
  config: DeckConfig,
  nowMs: number,
  todayDayIndex: number
): ScheduleOption {
  const nowSec = Math.floor(nowMs / 1000);
  const next: AnkiCard = {
    ...card,
    mod: nowSec,
    usn: -1,
    reps: card.reps + 1,
  };

  const learnSteps = config.new.delays.length > 0 ? config.new.delays : [1, 10];
  const relearnSteps = config.lapse.delays.length > 0 ? config.lapse.delays : [10];
  const maxIvl = config.rev.maxIvl || 36500;
  const ivlFct = config.rev.ivlFct || 1.0;
  const hardFactor = config.rev.hardFactor || 1.2;
  const easyBonus = config.rev.ease4 || 1.3;
  const initialFactor = config.new.initialFactor || 2500;

  let revlogIvl = 0;
  let revlogType: RevlogType = 0;
  let isLeech = false;

  // Case 1: New or Learning card
  if (card.type === 0 || card.type === 1) {
    revlogType = 0;
    const totalSteps = learnSteps.length;
    const remainingBefore = card.type === 0 ? totalSteps : Math.max(1, decodeLeft(card.left));
    const currentStepIdx = Math.max(0, Math.min(totalSteps - 1, totalSteps - remainingBefore));

    if (rating === 1) {
      const delaySecs = Math.max(15, Math.round(learnSteps[0] * 60));
      next.type = 1;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(totalSteps);
      next.factor = card.factor || initialFactor;
      revlogIvl = -delaySecs;
    } else if (rating === 2) {
      const stepMins =
        currentStepIdx === 0 && totalSteps > 1
          ? (learnSteps[0] + learnSteps[1]) / 2
          : currentStepIdx === 0
            ? learnSteps[0] * 1.5
            : learnSteps[currentStepIdx];
      const delaySecs = Math.max(30, Math.round(stepMins * 60));
      next.type = 1;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(remainingBefore);
      next.factor = card.factor || initialFactor;
      revlogIvl = -delaySecs;
    } else if (rating === 3) {
      const nextStepIdx = currentStepIdx + 1;
      if (nextStepIdx < totalSteps) {
        const delaySecs = Math.max(30, Math.round(learnSteps[nextStepIdx] * 60));
        next.type = 1;
        next.queue = delaySecs >= DAY_SECONDS ? 3 : 1;
        next.due = delaySecs >= DAY_SECONDS ? todayDayIndex + Math.round(delaySecs / DAY_SECONDS) : nowSec + delaySecs;
        next.left = encodeLeft(totalSteps - nextStepIdx);
        next.factor = card.factor || initialFactor;
        revlogIvl = -delaySecs;
      } else {
        // Graduate to review
        const gradIvl = Math.min(maxIvl, Math.max(1, config.new.ints[0] || 1));
        next.type = 2;
        next.queue = 2;
        next.ivl = gradIvl;
        next.due = todayDayIndex + gradIvl;
        next.factor = card.factor || initialFactor;
        next.left = 0;
        revlogIvl = gradIvl;
      }
    } else {
      // Easy: immediate graduation
      const easyIvl = Math.min(maxIvl, Math.max(1, config.new.ints[1] || 4));
      next.type = 2;
      next.queue = 2;
      next.ivl = easyIvl;
      next.due = todayDayIndex + easyIvl;
      next.factor = card.factor || initialFactor;
      next.left = 0;
      revlogIvl = easyIvl;
    }
  } else if (card.type === 3) {
    // Case 2: Relearning card
    revlogType = 2;
    const totalSteps = relearnSteps.length;
    const remainingBefore = Math.max(1, decodeLeft(card.left));
    const currentStepIdx = Math.max(0, Math.min(totalSteps - 1, totalSteps - remainingBefore));
    const postLapseIvl = Math.max(config.lapse.minInt || 1, card.ivl || 1);

    if (rating === 1) {
      const delaySecs = Math.max(15, Math.round(relearnSteps[0] * 60));
      next.type = 3;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(totalSteps);
      revlogIvl = -delaySecs;
    } else if (rating === 2) {
      const stepMins =
        currentStepIdx === 0 && totalSteps > 1
          ? (relearnSteps[0] + relearnSteps[1]) / 2
          : relearnSteps[currentStepIdx] * 1.5;
      const delaySecs = Math.max(30, Math.round(stepMins * 60));
      next.type = 3;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(remainingBefore);
      revlogIvl = -delaySecs;
    } else if (rating === 3) {
      const nextStepIdx = currentStepIdx + 1;
      if (nextStepIdx < totalSteps) {
        const delaySecs = Math.max(30, Math.round(relearnSteps[nextStepIdx] * 60));
        next.type = 3;
        next.queue = delaySecs >= DAY_SECONDS ? 3 : 1;
        next.due = delaySecs >= DAY_SECONDS ? todayDayIndex + Math.round(delaySecs / DAY_SECONDS) : nowSec + delaySecs;
        next.left = encodeLeft(totalSteps - nextStepIdx);
        revlogIvl = -delaySecs;
      } else {
        next.type = 2;
        next.queue = 2;
        next.ivl = Math.min(maxIvl, postLapseIvl);
        next.due = todayDayIndex + next.ivl;
        next.left = 0;
        revlogIvl = next.ivl;
      }
    } else {
      const easyIvl = Math.min(maxIvl, postLapseIvl + 1);
      next.type = 2;
      next.queue = 2;
      next.ivl = easyIvl;
      next.due = todayDayIndex + easyIvl;
      next.left = 0;
      revlogIvl = easyIvl;
    }
  } else {
    // Case 3: Review card (type === 2)
    revlogType = 1;
    const curIvl = Math.max(1, card.ivl);
    const delay = Math.max(0, todayDayIndex - card.due);
    const curFactor = Math.max(1300, card.factor || initialFactor);
    const ease = curFactor / 1000;

    if (rating === 1) {
      // Lapse
      next.lapses = card.lapses + 1;
      next.factor = Math.max(1300, curFactor - 200);
      const newIvl = Math.max(config.lapse.minInt || 1, Math.round(curIvl * (config.lapse.mult ?? 0)));
      next.ivl = Math.min(maxIvl, newIvl);

      if (config.lapse.leechFails > 0 && next.lapses >= config.lapse.leechFails) {
        const half = Math.max(1, Math.ceil(config.lapse.leechFails / 2));
        if (next.lapses === config.lapse.leechFails || (next.lapses - config.lapse.leechFails) % half === 0) {
          isLeech = true;
        }
      }

      if (relearnSteps.length > 0) {
        const delaySecs = Math.max(15, Math.round(relearnSteps[0] * 60));
        next.type = 3;
        next.queue = isLeech && config.lapse.leechAction === 0 ? -1 : 1;
        next.due = nowSec + delaySecs;
        next.left = encodeLeft(relearnSteps.length);
        revlogIvl = -delaySecs;
      } else {
        next.type = 2;
        next.queue = isLeech && config.lapse.leechAction === 0 ? -1 : 2;
        next.due = todayDayIndex + next.ivl;
        next.left = 0;
        revlogIvl = next.ivl;
      }
    } else {
      const hardIvl = Math.max(1, Math.round(curIvl * hardFactor * ivlFct));
      const goodIvl = Math.max(hardIvl + 1, Math.round((curIvl + delay / 2) * ease * ivlFct));
      const easyIvl = Math.max(goodIvl + 1, Math.round((curIvl + delay) * ease * easyBonus * ivlFct));

      if (rating === 2) {
        next.factor = Math.max(1300, curFactor - 150);
        next.ivl = deterministicFuzz(hardIvl, card.id, next.reps, maxIvl, true);
      } else if (rating === 3) {
        next.factor = curFactor;
        next.ivl = deterministicFuzz(goodIvl, card.id, next.reps, maxIvl, true);
      } else {
        next.factor = curFactor + 150;
        next.ivl = deterministicFuzz(easyIvl, card.id, next.reps, maxIvl, true);
      }
      next.type = 2;
      next.queue = 2;
      next.due = todayDayIndex + next.ivl;
      next.left = 0;
      revlogIvl = next.ivl;
    }
  }

  return {
    rating,
    label: ratingLabel(rating),
    intervalText: formatInterval(revlogIvl),
    nextCard: next,
    revlogIvl,
    revlogType,
    isLeech,
  };
}

function scheduleFsrsOption(
  card: AnkiCard,
  rating: Rating,
  config: DeckConfig,
  nowMs: number,
  todayDayIndex: number,
  rolloverHour: number
): ScheduleOption {
  const nowSec = Math.floor(nowMs / 1000);
  const algo = createFsrsAlgorithm(config);
  const desiredRetention = Math.min(0.97, Math.max(0.7, config.fsrs.desiredRetention || 0.9));
  const maxIvl = Math.min(36500, Math.max(1, config.fsrs.maximumInterval || config.rev.maxIvl || 36500));
  const existingData = parseFsrsData(card.data);

  const hasMemoryState = typeof existingData.s === 'number' && existingData.s > 0 && typeof existingData.d === 'number';
  const prevState = hasMemoryState ? { stability: existingData.s!, difficulty: existingData.d! } : null;

  let elapsedDays = 0;
  if (hasMemoryState) {
    const lastMs = lastReviewMs(existingData);
    if (lastMs) {
      elapsedDays = studyDaysBetween(lastMs, nowMs, rolloverHour);
    } else if (card.type === 2 && card.ivl > 0) {
      elapsedDays = Math.max(0, card.ivl + (todayDayIndex - card.due));
    }
  }

  const nextState = algo.next_state(prevState, elapsedDays, rating);
  const rawNextInterval = algo.next_interval(nextState.stability, desiredRetention);

  const nextData: FsrsCardData = {
    s: Number(nextState.stability.toFixed(4)),
    d: Number(nextState.difficulty.toFixed(4)),
    dr: desiredRetention,
    lrt: nowSec,
  };

  const next: AnkiCard = {
    ...card,
    mod: nowSec,
    usn: -1,
    reps: card.reps + 1,
    data: serializeFsrsData(nextData),
  };

  const learnSteps = config.new.delays;
  const relearnSteps = config.lapse.delays;

  let revlogIvl = 0;
  let revlogType: RevlogType = card.type === 2 ? 1 : card.type === 3 ? 2 : 0;
  let isLeech = false;

  // Helper for FSRS day interval with monotonic guarantee & fuzz
  const computeReviewDays = (targetDays: number, floorDays: number): number => {
    const clamped = Math.max(floorDays, Math.min(maxIvl, targetDays));
    return deterministicFuzz(clamped, card.id, next.reps, maxIvl, config.fsrs.enableFuzz);
  };

  if (card.type === 0 || card.type === 1) {
    // New / Learning
    revlogType = 0;
    const totalSteps = learnSteps.length;
    const remainingBefore = card.type === 0 ? totalSteps : Math.max(1, decodeLeft(card.left));
    const currentStepIdx = totalSteps > 0 ? Math.max(0, Math.min(totalSteps - 1, totalSteps - remainingBefore)) : 0;

    if (rating === 1 && totalSteps > 0) {
      const delaySecs = Math.max(15, Math.round(learnSteps[0] * 60));
      next.type = 1;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(totalSteps);
      revlogIvl = -delaySecs;
    } else if (rating === 2 && totalSteps > 0) {
      const stepMins =
        currentStepIdx === 0 && totalSteps > 1
          ? (learnSteps[0] + learnSteps[1]) / 2
          : currentStepIdx === 0
            ? learnSteps[0] * 1.5
            : learnSteps[currentStepIdx];
      const delaySecs = Math.max(30, Math.round(stepMins * 60));
      next.type = 1;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(remainingBefore);
      revlogIvl = -delaySecs;
    } else if (rating === 3 && totalSteps > 0 && currentStepIdx + 1 < totalSteps) {
      const delaySecs = Math.max(30, Math.round(learnSteps[currentStepIdx + 1] * 60));
      next.type = 1;
      next.queue = delaySecs >= DAY_SECONDS ? 3 : 1;
      next.due = delaySecs >= DAY_SECONDS ? todayDayIndex + Math.round(delaySecs / DAY_SECONDS) : nowSec + delaySecs;
      next.left = encodeLeft(totalSteps - (currentStepIdx + 1));
      revlogIvl = -delaySecs;
    } else {
      // Graduate directly to FSRS review schedule
      const ivlDays = computeReviewDays(rawNextInterval, 1);
      next.type = 2;
      next.queue = 2;
      next.ivl = ivlDays;
      next.due = todayDayIndex + ivlDays;
      next.left = 0;
      next.factor = card.factor || config.new.initialFactor || 2500;
      revlogIvl = ivlDays;
    }
  } else if (card.type === 3) {
    // Relearning
    revlogType = 2;
    const totalSteps = relearnSteps.length;
    const remainingBefore = Math.max(1, decodeLeft(card.left));
    const currentStepIdx = totalSteps > 0 ? Math.max(0, Math.min(totalSteps - 1, totalSteps - remainingBefore)) : 0;

    if (rating === 1 && totalSteps > 0) {
      const delaySecs = Math.max(15, Math.round(relearnSteps[0] * 60));
      next.type = 3;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(totalSteps);
      revlogIvl = -delaySecs;
    } else if (rating === 2 && totalSteps > 0) {
      const stepMins =
        currentStepIdx === 0 && totalSteps > 1
          ? (relearnSteps[0] + relearnSteps[1]) / 2
          : relearnSteps[currentStepIdx] * 1.5;
      const delaySecs = Math.max(30, Math.round(stepMins * 60));
      next.type = 3;
      next.queue = 1;
      next.due = nowSec + delaySecs;
      next.left = encodeLeft(remainingBefore);
      revlogIvl = -delaySecs;
    } else if (rating === 3 && totalSteps > 0 && currentStepIdx + 1 < totalSteps) {
      const delaySecs = Math.max(30, Math.round(relearnSteps[currentStepIdx + 1] * 60));
      next.type = 3;
      next.queue = delaySecs >= DAY_SECONDS ? 3 : 1;
      next.due = delaySecs >= DAY_SECONDS ? todayDayIndex + Math.round(delaySecs / DAY_SECONDS) : nowSec + delaySecs;
      next.left = encodeLeft(totalSteps - (currentStepIdx + 1));
      revlogIvl = -delaySecs;
    } else {
      const ivlDays = computeReviewDays(rawNextInterval, 1);
      next.type = 2;
      next.queue = 2;
      next.ivl = ivlDays;
      next.due = todayDayIndex + ivlDays;
      next.left = 0;
      revlogIvl = ivlDays;
    }
  } else {
    // Review card
    revlogType = 1;
    if (rating === 1) {
      next.lapses = card.lapses + 1;
      if (config.lapse.leechFails > 0 && next.lapses >= config.lapse.leechFails) {
        const half = Math.max(1, Math.ceil(config.lapse.leechFails / 2));
        if (next.lapses === config.lapse.leechFails || (next.lapses - config.lapse.leechFails) % half === 0) {
          isLeech = true;
        }
      }

      const lapseIvl = computeReviewDays(rawNextInterval, 1);
      next.ivl = lapseIvl;

      if (relearnSteps.length > 0) {
        const delaySecs = Math.max(15, Math.round(relearnSteps[0] * 60));
        next.type = 3;
        next.queue = isLeech && config.lapse.leechAction === 0 ? -1 : 1;
        next.due = nowSec + delaySecs;
        next.left = encodeLeft(relearnSteps.length);
        revlogIvl = -delaySecs;
      } else {
        next.type = 2;
        next.queue = isLeech && config.lapse.leechAction === 0 ? -1 : 2;
        next.due = todayDayIndex + lapseIvl;
        next.left = 0;
        revlogIvl = lapseIvl;
      }
    } else {
      // Enforce Hard <= Good <= Easy interval monotonicity
      const ivlDays = computeReviewDays(rawNextInterval, 1);
      next.type = 2;
      next.queue = 2;
      next.ivl = ivlDays;
      next.due = todayDayIndex + ivlDays;
      next.left = 0;
      revlogIvl = ivlDays;
    }
  }

  return {
    rating,
    label: ratingLabel(rating),
    intervalText: formatInterval(revlogIvl),
    nextCard: next,
    revlogIvl,
    revlogType,
    isLeech,
  };
}

export function previewRatings(
  card: AnkiCard,
  config: DeckConfig,
  nowMs: number,
  todayDayIndex: number,
  rolloverHour = 4
): SchedulePreview {
  const fn = config.fsrs.enabled ? scheduleFsrsOption : scheduleSm2Option;
  const r1 = fn(card, 1, config, nowMs, todayDayIndex, rolloverHour);
  const r2 = fn(card, 2, config, nowMs, todayDayIndex, rolloverHour);
  const r3 = fn(card, 3, config, nowMs, todayDayIndex, rolloverHour);
  const r4 = fn(card, 4, config, nowMs, todayDayIndex, rolloverHour);

  // Enforce monotonic positive day intervals for review cards (Hard <= Good < Easy when FSRS is active)
  if (card.type === 2 && config.fsrs.enabled) {
    if (r3.nextCard.ivl < r2.nextCard.ivl) {
      r3.nextCard.ivl = r2.nextCard.ivl;
      r3.nextCard.due = todayDayIndex + r3.nextCard.ivl;
      r3.revlogIvl = r3.nextCard.ivl;
      r3.intervalText = formatInterval(r3.revlogIvl);
    }
    if (r4.nextCard.ivl <= r3.nextCard.ivl) {
      r4.nextCard.ivl = Math.min(config.fsrs.maximumInterval || 36500, r3.nextCard.ivl + 1);
      r4.nextCard.due = todayDayIndex + r4.nextCard.ivl;
      r4.revlogIvl = r4.nextCard.ivl;
      r4.intervalText = formatInterval(r4.revlogIvl);
    }
  }

  return { 1: r1, 2: r2, 3: r3, 4: r4 };
}

export function answerCard(
  card: AnkiCard,
  rating: Rating,
  preview: SchedulePreview,
  config: DeckConfig,
  nowMs: number,
  answerDurationMs: number
): {
  option: ScheduleOption;
  revlog: RevlogEntry;
} {
  const option = preview[rating];
  const cappedTime = Math.max(100, Math.min(answerDurationMs, (config.maxTaken || 60) * 1000));

  const revlog: RevlogEntry = {
    id: nowMs,
    cid: card.id,
    usn: -1,
    ease: rating,
    ivl: option.revlogIvl,
    lastIvl: card.type === 0 ? 0 : card.ivl,
    factor: option.nextCard.factor,
    time: Math.round(cappedTime),
    type: option.revlogType,
  };

  return { option, revlog };
}

export function rescheduleCardsWithFsrs(
  cards: AnkiCard[],
  revlogsByCard: Map<number, RevlogEntry[]>,
  config: DeckConfig,
  nowMs: number,
  todayDayIndex: number,
  rolloverHour: number
): AnkiCard[] {
  const algo = createFsrsAlgorithm(config);
  const desiredRetention = Math.min(0.97, Math.max(0.7, config.fsrs.desiredRetention || 0.9));
  const maxIvl = Math.min(36500, Math.max(1, config.fsrs.maximumInterval || 36500));
  const nowSec = Math.floor(nowMs / 1000);
  const updated: AnkiCard[] = [];

  for (const card of cards) {
    if (card.type !== 2) continue;
    // Previews in a filtered deck and manual edits never changed the memory state.
    const logs = (revlogsByCard.get(card.id) ?? [])
      .filter((log) => log.type < 3 && log.ease > 0)
      .sort((a, b) => a.id - b.id);
    if (logs.length === 0) continue;

    let state: { stability: number; difficulty: number } | null = null;
    let lastTs = logs[0].id;

    for (let i = 0; i < logs.length; i++) {
      const log = logs[i];
      const elapsed = i === 0 ? 0 : studyDaysBetween(lastTs, log.id, rolloverHour);
      state = algo.next_state(state, elapsed, log.ease);
      lastTs = log.id;
    }

    if (!state) continue;
    const newIvl = deterministicFuzz(
      Math.max(1, algo.next_interval(state.stability, desiredRetention)),
      card.id,
      card.reps,
      maxIvl,
      config.fsrs.enableFuzz
    );
    const daysSinceLast = studyDaysBetween(lastTs, nowMs, rolloverHour);
    const newDue = Math.max(todayDayIndex - 365, todayDayIndex - daysSinceLast + newIvl);

    updated.push({
      ...card,
      mod: nowSec,
      usn: -1,
      ivl: newIvl,
      due: newDue,
      data: serializeFsrsData({
        s: Number(state.stability.toFixed(4)),
        d: Number(state.difficulty.toFixed(4)),
        dr: desiredRetention,
        lrt: Math.floor(lastTs / 1000),
      }),
    });
  }

  return updated;
}

export class UndoStack {
  private items: UndoRecord[] = [];
  private maxDepth: number;

  constructor(maxDepth = 50) {
    this.maxDepth = maxDepth;
  }

  push(record: UndoRecord): void {
    this.items.push(record);
    if (this.items.length > this.maxDepth) {
      this.items.shift();
    }
  }

  pop(): UndoRecord | undefined {
    return this.items.pop();
  }

  peek(): UndoRecord | undefined {
    return this.items[this.items.length - 1];
  }

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }
}
