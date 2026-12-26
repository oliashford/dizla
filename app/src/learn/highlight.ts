import type { Item } from './types';

/** Where the card's item sits in its sentence, as [start, end) indexes of the sentence text. */
export type Span = { start: number; end: number };

/** A word of a text: a run of letters or digits (a hyphen or an apostrophe ends it), folded, with where it sits. */
type Word = { folded: string; start: number; end: number };

/** Most words a frame's blank stands for. */
const MAX_SLOT_WORDS = 6;

/** Articles a pack writer puts in front of a noun or a phrase (packs.ts ARTICLE_GENDER). */
const ARTICLES = new Set(['o', 'a', 'os', 'as', 'um', 'uma']);

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function wordsOf(text: string): Word[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ folded: fold(m[0]), start: m.index, end: m.index + m[0].length }));
}

/**
 * A pattern: runs of folded words, with a blank (1 to MAX_SLOT_WORDS words) between each run and
 * the next, and, when `slotAfter`, one more blank after the last run.
 */
type Pattern = { runs: string[][]; slotAfter: boolean };

const plain = (text: string): Pattern => ({ runs: [wordsOf(text).map((w) => w.folded)], slotAfter: false });

/** Where `p` first matches `words` (start index, end index exclusive), or null. */
function match(words: Word[], p: Pattern): [number, number] | null {
  if (p.runs.length === 0 || p.runs.some((r) => r.length === 0)) return null;
  const runAt = (run: string[], at: number) => run.every((w, k) => words[at + k]?.folded === w);
  // From `at`, matches runs[r..] (run r starting exactly at `at`); the index just past the match.
  const rest = (r: number, at: number): number | null => {
    if (!runAt(p.runs[r], at)) return null;
    const after = at + p.runs[r].length;
    if (r === p.runs.length - 1) return !p.slotAfter || after < words.length ? after : null;
    for (let gap = 1; gap <= MAX_SLOT_WORDS; gap++) {
      const end = rest(r + 1, after + gap);
      if (end !== null) return end;
    }
    return null;
  };
  for (let at = 0; at < words.length; at++) {
    const end = rest(0, at);
    if (end !== null) return [at, end];
  }
  return null;
}

/**
 * What to look for, in order:
 * - a frame: its fixed words in order, the blank standing for 1 to MAX_SLOT_WORDS words (a blank
 *   at the end still needs a word after); it highlights its first fixed word to its last, so a
 *   blank between them is highlighted too;
 * - otherwise its pt, then (a verb) each listed form, then (a pt that starts with an article and
 *   has more words) the pt without its article ("a mesa" in "uma mesa").
 */
function patternsOf(item: Item): Pattern[] {
  if (item.type === 'frame') {
    const parts = item.pt.split(/_+/).map((part) => wordsOf(part).map((w) => w.folded));
    const slotAfter = parts.length > 1 && parts[parts.length - 1].length === 0;
    return [{ runs: parts.filter((r) => r.length > 0), slotAfter }];
  }
  const out = [plain(item.pt), ...(item.forms ?? []).map(plain)];
  const words = wordsOf(item.pt);
  if (words.length > 1 && ARTICLES.has(words[0].folded)) out.push({ runs: [words.slice(1).map((w) => w.folded)], slotAfter: false });
  return out;
}

/**
 * Where `item` first appears in `sentence`: case, accents and punctuation ignored, whole words
 * only (patternsOf says what is looked for). Null when it isn't found: the caller shows the
 * sentence without a highlight.
 */
export function findHighlight(sentence: string, item: Item): Span | null {
  const words = wordsOf(sentence);
  for (const p of patternsOf(item)) {
    const found = match(words, p);
    if (found !== null) return { start: words[found[0]].start, end: words[found[1] - 1].end };
  }
  return null;
}
