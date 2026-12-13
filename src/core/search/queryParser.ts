import { stripHtml } from '../database/repository';
import type { CardWithNote } from '../types';

export interface SearchContext {
  todayDayIndex: number;
  nowSec: number;
}

type Predicate = (item: CardWithNote, ctx: SearchContext) => boolean;

function tokenizeQuery(query: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (/\s/.test(ch) && !inQuotes) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function unquote(value: string): string {
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    return value.slice(1, -1);
  }
  return value;
}

function compareNumeric(actual: number, op: string, target: number): boolean {
  switch (op) {
    case '>':
      return actual > target;
    case '>=':
      return actual >= target;
    case '<':
      return actual < target;
    case '<=':
      return actual <= target;
    case '=':
    case '==':
      return actual === target;
    case '!=':
      return actual !== target;
    default:
      return false;
  }
}

function buildTokenPredicate(rawToken: string): Predicate {
  let negated = false;
  let token = rawToken;
  if (token.startsWith('-') && token.length > 1) {
    negated = true;
    token = token.slice(1);
  }

  let pred: Predicate;
  const colonIdx = token.indexOf(':');

  if (colonIdx > 0 && !token.startsWith('"')) {
    const prefix = token.slice(0, colonIdx).toLowerCase();
    const rawValue = unquote(token.slice(colonIdx + 1));
    const valueLower = rawValue.toLowerCase();

    if (prefix === 'deck') {
      pred = ({ deck }) => {
        const dName = deck.name.toLowerCase();
        return dName === valueLower || dName.startsWith(`${valueLower}::`);
      };
    } else if (prefix === 'tag') {
      if (valueLower === 'none') {
        pred = ({ note }) => note.tags.length === 0;
      } else {
        pred = ({ note }) =>
          note.tags.some((t) => {
            const tl = t.toLowerCase();
            return tl === valueLower || tl.startsWith(`${valueLower}::`) || tl.includes(valueLower);
          });
      }
    } else if (prefix === 'note' || prefix === 'mid') {
      pred = ({ noteType }) => noteType.name.toLowerCase().includes(valueLower);
    } else if (prefix === 'flag') {
      const flagNum = parseInt(valueLower, 10);
      pred = ({ card }) => (!Number.isNaN(flagNum) ? card.flags === flagNum : card.flags > 0);
    } else if (prefix === 'is') {
      switch (valueLower) {
        case 'due':
          pred = ({ card }, ctx) =>
            (card.queue === 2 && card.due <= ctx.todayDayIndex) ||
            (card.queue === 1 && card.due <= ctx.nowSec + 1200) ||
            (card.queue === 3 && card.due <= ctx.todayDayIndex);
          break;
        case 'new':
          pred = ({ card }) => card.queue === 0;
          break;
        case 'learn':
          pred = ({ card }) => card.queue === 1 || card.queue === 3;
          break;
        case 'review':
          pred = ({ card }) => card.type === 2;
          break;
        case 'suspended':
          pred = ({ card }) => card.queue === -1;
          break;
        case 'buried':
          pred = ({ card }) => card.queue === -2 || card.queue === -3;
          break;
        case 'marked':
          pred = ({ note }) => note.tags.includes('marked');
          break;
        case 'leech':
          pred = ({ note }) => note.tags.includes('leech');
          break;
        case 'mature':
          pred = ({ card }) => card.type === 2 && card.ivl >= 21;
          break;
        case 'young':
          pred = ({ card }) => card.type === 2 && card.ivl < 21;
          break;
        default:
          pred = () => true;
      }
    } else if (prefix === 'prop') {
      const match = /^([a-z]+)\s*(>=|<=|!=|==|=|>|<)\s*(-?\d+(?:\.\d+)?)$/i.exec(rawValue);
      if (match) {
        const propName = match[1].toLowerCase();
        const op = match[2];
        const target = parseFloat(match[3]);
        pred = ({ card }, ctx) => {
          if (propName === 'ivl') return compareNumeric(card.ivl, op, target);
          if (propName === 'lapses') return compareNumeric(card.lapses, op, target);
          if (propName === 'reps') return compareNumeric(card.reps, op, target);
          if (propName === 'ease') return compareNumeric(card.factor / 1000, op, target);
          if (propName === 'due') return compareNumeric(card.due - ctx.todayDayIndex, op, target);
          return false;
        };
      } else {
        pred = () => true;
      }
    } else {
      // Field-specific search, e.g. Front:cardiology
      pred = ({ note, noteType }) => {
        const idx = noteType.flds.findIndex((f) => f.name.toLowerCase() === prefix);
        if (idx === -1) return false;
        return stripHtml(note.flds[idx] ?? '').toLowerCase().includes(valueLower);
      };
    }
  } else {
    const needle = unquote(token).toLowerCase();
    pred = ({ note, deck }) => {
      if (deck.name.toLowerCase().includes(needle)) return true;
      if (note.tags.some((t) => t.toLowerCase().includes(needle))) return true;
      return note.flds.some((f) => stripHtml(f).toLowerCase().includes(needle));
    };
  }

  return negated ? (item, ctx) => !pred(item, ctx) : pred;
}

export function filterCardsByAnkiQuery(
  items: CardWithNote[],
  query: string,
  ctx: SearchContext
): CardWithNote[] {
  const trimmed = query.trim();
  if (!trimmed) return items;

  const tokens = tokenizeQuery(trimmed);
  if (tokens.length === 0) return items;

  // Support OR groups: A B OR C D => (A && B) || (C && D)
  const orGroups: Predicate[][] = [[]];
  for (const tok of tokens) {
    if (tok === 'OR' || tok === 'or') {
      if (orGroups[orGroups.length - 1].length > 0) {
        orGroups.push([]);
      }
      continue;
    }
    orGroups[orGroups.length - 1].push(buildTokenPredicate(tok));
  }

  const activeGroups = orGroups.filter((g) => g.length > 0);
  if (activeGroups.length === 0) return items;

  return items.filter((item) =>
    activeGroups.some((andGroup) => andGroup.every((pred) => pred(item, ctx)))
  );
}
