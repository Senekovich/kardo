import katex from 'katex';
import { stripHtml } from '../database/repository';
import type { AnkiCard, AnkiDeck, AnkiNote, NoteType } from '../types';
import { KATEX_CSS } from './katexCss.generated';

export interface RenderCardInput {
  card: AnkiCard;
  note: AnkiNote;
  noteType: NoteType;
  deck: AnkiDeck;
  side: 'front' | 'back';
  typedAnswer?: string;
  isDark?: boolean;
  isOled?: boolean;
  fontScale?: number;
  resolveMediaUri?: (filename: string) => string;
}

export interface RenderedCardResult {
  html: string;
  bodyHtml: string;
  soundFiles: string[];
  /** Leaves out clips that already played with the question. */
  autoplayFiles: string[];
  hasTypeInput: boolean;
  expectedTypeAnswer: string | null;
}

const SOUND_REGEX = /\[sound:([^\]]+)\]/gi;

export function extractSoundFiles(html: string): string[] {
  const files: string[] = [];
  let match: RegExpExecArray | null;
  const rx = new RegExp(SOUND_REGEX.source, 'gi');
  while ((match = rx.exec(html)) !== null) {
    const file = match[1].trim();
    if (file && !files.includes(file)) files.push(file);
  }
  return files;
}

export function renderFurigana(text: string, mode: 'furigana' | 'kana' | 'kanji'): string {
  // 1. Kanji-anchored furigana (handles inline Japanese without spaces: 日本語[にほんご]を勉強[べんきょう]する)
  let out = text.replace(/([\u4e00-\u9faf\u3400-\u4dbf々ヶ]+)\[(?!sound:)([^\]]+?)\]/g, (_m, base, reading) => {
    if (mode === 'kana') return reading;
    if (mode === 'kanji') return base;
    return `<ruby>${base}<rt>${reading}</rt></ruby>`;
  });
  // 2. General space/punctuation-delimited furigana (e.g. "word[reading]")
  out = out.replace(/(^|[\s>、。,.!?「」『』()（）])([^\s<>\[\]]+?)\[(?!sound:)([^\]]+?)\]/g, (_m, lead, base, reading) => {
    if (mode === 'kana') return `${lead}${reading}`;
    if (mode === 'kanji') return `${lead}${base}`;
    return `${lead}<ruby>${base}<rt>${reading}</rt></ruby>`;
  });
  return out;
}

export function renderCloze(text: string, activeOrdinal: number, side: 'front' | 'back'): string {
  const targetNum = activeOrdinal + 1;
  // Supports nested braces safely via non-greedy match on {{cN::answer(::hint)?}}
  return text.replace(/\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi, (_m, numStr, answer, hint) => {
    const num = parseInt(numStr, 10);
    if (num !== targetNum) {
      return answer;
    }
    if (side === 'front') {
      const display = hint && hint.trim().length > 0 ? `[${hint.trim()}]` : '[...]';
      return `<span class="cloze cloze-blank">${display}</span>`;
    }
    return `<span class="cloze cloze-answer">${answer}</span>`;
  });
}

function clozeAnswers(text: string, activeOrdinal: number): string {
  return Array.from(text.matchAll(/\{\{c(\d+)::([\s\S]*?)(?:::[\s\S]*?)?\}\}/gi))
    .filter((m) => parseInt(m[1], 10) === activeOrdinal + 1)
    .map((m) => m[2])
    .join(', ');
}

const MATH_PATTERNS: { regex: RegExp; displayMode: boolean }[] = [
  { regex: /\[latex\]([\s\S]+?)\[\/latex\]/gi, displayMode: true },
  { regex: /\[\$\$\]([\s\S]+?)\[\/\$\$\]/g, displayMode: true },
  { regex: /\[\$\]([\s\S]+?)\[\/\$\]/g, displayMode: false },
  { regex: /\\\[([\s\S]+?)\\\]/g, displayMode: true },
  { regex: /\$\$([\s\S]+?)\$\$/g, displayMode: true },
  { regex: /\\\(([\s\S]+?)\\\)/g, displayMode: false },
];

function renderMath(html: string): string {
  return MATH_PATTERNS.reduce(
    (out, { regex, displayMode }) =>
      out.replace(regex, (_m, tex: string) =>
        katex.renderToString(stripHtml(tex).replace(/^\$+|\$+$/g, ''), { displayMode, throwOnError: false })
      ),
    html
  );
}

export function computeTypeDiffHtml(typed: string, expected: string): string {
  const cleanExpected = stripHtml(expected).trim();
  const cleanTyped = typed.trim();

  if (!cleanTyped) {
    return `<div class="type-diff"><div class="type-expected">${escapeHtml(cleanExpected)}</div></div>`;
  }

  if (cleanTyped === cleanExpected) {
    return `<div class="type-diff"><span class="typeGood">${escapeHtml(cleanExpected)}</span></div>`;
  }

  // LCS character-level diff matching Anki's type-in-answer feedback
  const a = Array.from(cleanTyped);
  const b = Array.from(cleanExpected);
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let typedHtml = '';
  let expectedHtml = '';
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      const ch = escapeHtml(a[i]);
      typedHtml += `<span class="typeGood">${ch}</span>`;
      expectedHtml += `<span class="typeGood">${ch}</span>`;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      typedHtml += `<span class="typeBad">${escapeHtml(a[i])}</span>`;
      i++;
    } else {
      typedHtml += `<span class="typeMissed">-</span>`;
      expectedHtml += `<span class="typeMissed">${escapeHtml(b[j])}</span>`;
      j++;
    }
  }
  while (i < m) {
    typedHtml += `<span class="typeBad">${escapeHtml(a[i++])}</span>`;
  }
  while (j < n) {
    typedHtml += `<span class="typeMissed">-</span>`;
    expectedHtml += `<span class="typeMissed">${escapeHtml(b[j++])}</span>`;
  }

  return `<div class="type-diff"><div class="type-row">${typedHtml}</div><div class="type-arrow">↓</div><div class="type-row">${expectedHtml}</div></div>`;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildFieldMap(
  note: AnkiNote,
  noteType: NoteType,
  deck: AnkiDeck,
  card: AnkiCard
): Record<string, string> {
  const map: Record<string, string> = {};
  for (let i = 0; i < noteType.flds.length; i++) {
    const fld = noteType.flds[i];
    map[fld.name] = note.flds[i] ?? '';
  }

  const deckParts = deck.name.split('::');
  const tmpl =
    noteType.type === 1
      ? noteType.tmpls[0]
      : noteType.tmpls.find((t) => t.ord === card.ord) ?? noteType.tmpls[0];

  map['Deck'] = deck.name;
  map['Subdeck'] = deckParts[deckParts.length - 1] ?? deck.name;
  map['Tags'] = note.tags.join(' ');
  map['Type'] = noteType.name;
  map['Card'] = noteType.type === 1 ? `Cloze ${card.ord + 1}` : tmpl?.name ?? `Card ${card.ord + 1}`;
  map['CardFlag'] = card.flags > 0 ? `flag${card.flags}` : '';

  return map;
}

function resolveConditionals(template: string, fields: Record<string, string>): string {
  let out = template;
  let guard = 0;
  const condRegex = /\{\{([#^])([^}]+)\}\}([\s\S]*?)\{\{\/\2\}\}/g;
  while (condRegex.test(out) && guard < 12) {
    guard++;
    out = out.replace(condRegex, (_m, op: string, rawKey: string, inner: string) => {
      const key = rawKey.trim();
      const val = fields[key] ?? '';
      const hasVal = stripHtml(val).length > 0 || /<(img|audio|video|svg)|\[sound:/i.test(val);
      if (op === '#') return hasVal ? inner : '';
      return !hasVal ? inner : '';
    });
  }
  return out;
}

export function renderCard(input: RenderCardInput): RenderedCardResult {
  const { card, note, noteType, deck, side } = input;
  const fields = buildFieldMap(note, noteType, deck, card);
  const tmpl =
    noteType.type === 1
      ? noteType.tmpls[0]
      : noteType.tmpls.find((t) => t.ord === card.ord) ?? noteType.tmpls[0];

  if (!tmpl) {
    return {
      html: wrapHtmlDocument('<p>Empty card template</p>', noteType.css, input),
      bodyHtml: '<p>Empty card template</p>',
      soundFiles: [],
      autoplayFiles: [],
      hasTypeInput: false,
      expectedTypeAnswer: null,
    };
  }

  let hasTypeInput = false;
  let hintCount = 0;
  let expectedTypeAnswer: string | null = null;

  const renderTemplatePass = (rawTemplate: string, passSide: 'front' | 'back', frontSideHtml?: string): string => {
    let html = resolveConditionals(rawTemplate, fields);

    // Replace {{filter1:filter2:FieldName}} and {{FieldName}}
    html = html.replace(/\{\{([^{}]+)\}\}/g, (_m, tokenRaw: string) => {
      const token = tokenRaw.trim();
      if (token.startsWith('#') || token.startsWith('^') || token.startsWith('/')) return '';
      if (token === 'FrontSide') return frontSideHtml ?? '';

      const parts = token.split(':');
      const fieldName = parts[parts.length - 1].trim();
      const filters = parts.slice(0, -1).map((f) => f.trim().toLowerCase());
      let value = fields[fieldName] ?? '';

      // Apply filters right-to-left (Anki standard order)
      for (let i = filters.length - 1; i >= 0; i--) {
        const filter = filters[i];
        if (filter === 'cloze' || filter === 'cloze-only') {
          value = renderCloze(value, card.ord, passSide);
        } else if (filter === 'text') {
          value = escapeHtml(stripHtml(value));
        } else if (filter === 'furigana') {
          value = renderFurigana(value, 'furigana');
        } else if (filter === 'kana') {
          value = renderFurigana(value, 'kana');
        } else if (filter === 'kanji') {
          value = renderFurigana(value, 'kanji');
        } else if (filter === 'hint') {
          if (stripHtml(value).length > 0) {
            const hintId = `hint_${hintCount++}`;
            value = `<div class="kardo-hint-wrap"><button class="kardo-hint-btn" onclick="this.style.display='none';document.getElementById('${hintId}').style.display='block'">Show ${escapeHtml(fieldName)}</button><div id="${hintId}" class="kardo-hint-body" style="display:none">${value}</div></div>`;
          }
        } else if (filter === 'type') {
          hasTypeInput = true;
          const expected = filters.includes('cloze') ? clozeAnswers(fields[fieldName] ?? '', card.ord) : value;
          expectedTypeAnswer = stripHtml(expected).trim();
          if (passSide === 'front') {
            value = `<div class="kardo-type-box"><input id="typeans" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Type your answer..." value="${escapeHtml(input.typedAnswer ?? '')}" oninput="window.__kardoPost({type:'typeInput',value:this.value})" onkeydown="if(event.key==='Enter'){window.__kardoPost({type:'submitAnswer'})}" /></div>`;
          } else {
            value = computeTypeDiffHtml(input.typedAnswer ?? '', expected);
          }
        }
      }

      // Auto-convert Japanese inline furigana bracket syntax if no explicit kana/kanji filter stripped it
      if (!filters.includes('kana') && !filters.includes('kanji') && !filters.includes('type')) {
        if (/[\u3040-\u30ff\u4e00-\u9faf]\[(?!sound:)[^\]]+\]/.test(value)) {
          value = renderFurigana(value, 'furigana');
        }
      }

      return value;
    });

    return html;
  };

  const frontHtml = renderTemplatePass(tmpl.qfmt, 'front');
  let bodyHtml = side === 'front' ? frontHtml : renderTemplatePass(tmpl.afmt, 'back', frontHtml);

  // Extract sound clips from active side
  const soundFiles = extractSoundFiles(bodyHtml);
  const questionFiles = side === 'back' ? extractSoundFiles(frontHtml) : [];
  const autoplayFiles = soundFiles.filter((file) => !questionFiles.includes(file));

  // Replace [sound:...] tags with native-wired tactile audio pills
  bodyHtml = bodyHtml.replace(SOUND_REGEX, (_m, fileRaw: string) => {
    const file = fileRaw.trim();
    const safeFile = escapeHtml(file);
    return `<button type="button" class="kardo-audio-pill" onclick="window.__kardoPost({type:'playAudio',file:'${safeFile.replace(/'/g, "\\'")}'})"><svg class="kardo-audio-icon" width="12" height="14" viewBox="0 0 12 14" aria-hidden="true"><path fill="currentColor" d="M1 1.6v10.8a.8.8 0 0 0 1.2.7l9-5.4a.8.8 0 0 0 0-1.4l-9-5.4A.8.8 0 0 0 1 1.6z"/></svg><span class="kardo-audio-label">${safeFile}</span></button>`;
  });

  bodyHtml = renderMath(bodyHtml);

  // Rewrite relative media src attributes if resolver provided
  if (input.resolveMediaUri) {
    bodyHtml = bodyHtml.replace(
      /(<(?:img|audio|video|source)[^>]+src=["'])([^"']+)(["'])/gi,
      (full, prefix, src, suffix) => {
        if (/^(https?:|data:|file:|blob:)/i.test(src)) return full;
        const resolved = input.resolveMediaUri!(src);
        return `${prefix}${resolved}${suffix}`;
      }
    );
  }

  return {
    html: wrapHtmlDocument(bodyHtml, noteType.css, input),
    bodyHtml,
    soundFiles,
    autoplayFiles,
    hasTypeInput,
    expectedTypeAnswer,
  };
}

function wrapHtmlDocument(bodyHtml: string, cardCss: string, input: RenderCardInput): string {
  const isDark = Boolean(input.isDark);
  const isOled = Boolean(input.isOled);
  const fontScale = input.fontScale ?? 1.0;

  const bg = isOled ? '#0C0D10' : isDark ? '#1A1C21' : '#FFFFFF';
  const fg = isDark ? '#F3F1EC' : '#18181B';
  const muted = isDark ? '#9CA3AF' : '#52525B';
  const surface = isOled ? '#121214' : isDark ? '#1E2025' : '#F1ECE3';
  const border = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(24,24,27,0.12)';

  const mathCss = bodyHtml.includes('class="katex') ? KATEX_CSS : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0" />
  <style>
    ${mathCss}
    :root {
      color-scheme: ${isDark ? 'dark' : 'light'};
      --bg: ${bg};
      --fg: ${fg};
      --muted: ${muted};
      --surface: ${surface};
      --border: ${border};
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--fg);
      min-height: 100%;
      -webkit-font-smoothing: antialiased;
    }
    body {
      min-height: 100vh;
      touch-action: manipulation;
      padding: 32px clamp(16px, 6vw, 36px);
      line-height: 1.62;
      text-align: center;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      align-items: stretch;
      font-size: ${Math.round(20 * fontScale)}px;
    }
    #kardo-card {
      width: 100%;
      max-width: 680px;
      margin: auto;
      flex: none;
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }
    img {
      max-width: 100%;
      height: auto;
      border-radius: 10px;
      margin: 8px auto;
    }
    hr#answer {
      border: none;
      height: 1px;
      background: var(--border);
    }
    hr#answer::after {
      content: "";
      display: block;
      margin: auto;
      width: 30px;
      height: 2px;
      background: var(--muted);
      border-radius: 2px;
    }
    .katex-display {
      overflow-x: auto;
      overflow-y: hidden;
      padding: .4em 0;
      margin: .75em 0;
    }
    .katex-display > .katex { min-width: max-content; }
    @media (max-width: 420px) {
      .katex-display { font-size: .84em; }
    }
    ruby { ruby-position: over; line-height: 2.05; }
    ruby rt {
      font-size: 0.56em;
      letter-spacing: .04em;
      color: var(--muted);
      font-weight: 500;
    }
    .cloze-blank {
      display: inline-block;
      max-width: 100%;
      min-width: 2.5em;
      padding: 0 .48em;
      border-radius: 8px;
      background: ${isDark ? 'rgba(96, 165, 250, 0.18)' : 'rgba(37, 99, 235, 0.11)'};
      border: 1px solid ${isDark ? 'rgba(96, 165, 250, 0.45)' : 'rgba(37, 99, 235, 0.3)'};
      color: ${isDark ? '#93C5FD' : '#1D4ED8'};
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .cloze-answer {
      padding: .06em .24em;
      border-radius: .3em;
      background: ${isDark ? 'rgba(96,165,250,.16)' : 'rgba(37,99,235,.09)'};
      -webkit-box-decoration-break: clone;
      box-decoration-break: clone;
      color: ${isDark ? '#60A5FA' : '#2563EB'};
      font-weight: 700;
    }
    .kardo-audio-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin: 6px 4px;
      padding: 8px 14px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--fg);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .kardo-audio-icon { color: ${isDark ? '#93C5FD' : '#1D4ED8'}; }
    .kardo-hint-wrap { margin: 12px 0; }
    .kardo-hint-btn {
      padding: 8px 14px;
      border-radius: 10px;
      border: 1px dashed var(--border);
      background: var(--surface);
      color: var(--muted);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .kardo-type-box { margin: 16px 0; }
    #typeans {
      width: 100%;
      padding: 14px 16px;
      border-radius: 12px;
      border: 1.5px solid var(--border);
      background: var(--surface);
      color: var(--fg);
      font-size: 18px;
      text-align: center;
      outline: none;
    }
    #typeans:focus { border-color: #3977EB; box-shadow: 0 0 0 3px rgba(57,119,235,.16); }
    .type-diff {
      margin: 14px 0;
      padding: 14px 16px;
      border-radius: 12px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 18px;
      line-height: 1.6;
    }
    .type-arrow { font-size: 13px; color: var(--muted); margin: 4px 0; }
    .typeGood { background: rgba(16, 185, 129, 0.22); color: ${isDark ? '#6EE7B7' : '#047857'}; padding: 1px 3px; border-radius: 4px; }
    .typeBad { background: rgba(239, 68, 68, 0.25); color: ${isDark ? '#FCA5A5' : '#B91C1C'}; padding: 1px 3px; border-radius: 4px; text-decoration: line-through; }
    .typeMissed { background: rgba(156, 163, 175, 0.25); color: var(--muted); padding: 1px 3px; border-radius: 4px; }
    ${cardCss}
    /* Many shared decks hard-code black on white for .card; a deck's own .card.nightMode rule still wins. */
    ${isDark ? 'body.nightMode { background: var(--bg); color: var(--fg); }' : ''}
  </style>
  <script>
    window.__kardoPost = function(payload) {
      try {
        var msg = JSON.stringify(payload);
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(msg);
        } else if (window.parent && window.parent !== window) {
          window.parent.postMessage(msg, '*');
        }
      } catch (e) {}
    };

    // The card fills the screen in its own document, so the app never sees touches made on it.
    (function() {
      var start = null;
      var lastTap = 0;
      var interactive = 'a,button,input,textarea,select,audio,video,.katex-display';
      addEventListener('touchstart', function(e) {
        var t = e.touches[0];
        start = e.touches.length === 1 && !e.target.closest(interactive) ? { x: t.clientX, y: t.clientY } : null;
      }, { passive: true });
      addEventListener('touchend', function(e) {
        if (!start) return;
        var dx = e.changedTouches[0].clientX - start.x;
        var dy = e.changedTouches[0].clientY - start.y;
        start = null;
        if (String(getSelection())) return;
        var ax = Math.abs(dx), ay = Math.abs(dy);
        var scrolls = document.documentElement.scrollHeight > innerHeight + 4;
        if (ax > 65 && ax > ay * 1.4) {
          __kardoPost({ type: 'gesture', gesture: dx > 0 ? 'swipeRight' : 'swipeLeft' });
        } else if (ay > 75 && ay > ax * 1.4 && !scrolls) {
          __kardoPost({ type: 'gesture', gesture: dy < 0 ? 'swipeUp' : 'swipeDown' });
        } else if (ax < 10 && ay < 10) {
          var now = Date.now();
          if (now - lastTap < 300) { lastTap = 0; __kardoPost({ type: 'gesture', gesture: 'doubleTap' }); }
          else lastTap = now;
        }
      }, { passive: true });
    })();
  </script>
</head>
<body class="card ${isDark ? 'nightMode night_mode' : ''}">
  <div id="kardo-card">${bodyHtml}</div>
</body>
</html>`;
}
