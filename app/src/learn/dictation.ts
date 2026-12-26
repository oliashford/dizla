import { PACKS, SENTENCES } from '../content/packs';
import { fold } from './search';

/**
 * Dictation marking (Hear steps 2 and 3): what was typed for a heard sentence, word by word.
 * - right: the word as said, ignoring case and the punctuation around it.
 * - typo: right but for the spelling, shown with the correct spelling. Either only accents differ
 *   ("nao" for "Não"), or, for a word of 5+ letters, one edit away (Damerau–Levenshtein ≤ 1:
 *   one letter added, dropped, changed, or two side by side swapped), unless what was typed is
 *   another word dizla knows (a different real word is never a typo: "tenha" for "tenho").
 * - wrong: another word in its place. - missing: nothing typed for it.
 */
export type DictationStatus = 'right' | 'typo' | 'wrong' | 'missing';
/**
 * `extra`: words typed that the sentence doesn't have, in typed order; `before` is the index in
 * `words` of the word each was typed in front of (`words.length`: after the last word).
 */
export type DictationResult = {
  ok: boolean;
  words: { said: string; typed: string | null; status: DictationStatus }[];
  extra: { typed: string; before: number }[];
};

/** Letters a word needs before one edit counts as a typo. */
const TYPO_MIN_LETTERS = 5;
/** Alignment costs: a typo is nearly a match, so it is preferred to a gap; a wrong word costs as one gap. */
const COST = { right: 0, typo: 0.5, wrong: 1, gap: 1 } as const;

/** The words of `s`, punctuation around each removed (a hyphen or apostrophe inside stays: "dar-me"). */
function wordsOf(s: string): string[] {
  return s
    .normalize('NFC')
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((w) => w !== '');
}

/** Folded (no accents, lower case) with only letters and digits left. */
function key(w: string): string {
  return fold(w).replace(/[^\p{L}\p{N}]/gu, '');
}

/** Optimal string alignment distance (Damerau–Levenshtein with adjacent swaps). */
function osa(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Every word in the shipped content (items, their forms, sentences and their changes), folded. */
function contentLexicon(): Set<string> {
  const texts = [
    ...PACKS.flatMap((p) => p.items.flatMap((i) => [i.pt, ...(i.forms ?? []).map((f) => f.pt)])),
    ...SENTENCES.flatMap((s) => [s.pt, ...(s.change !== undefined ? [s.change.pt] : [])]),
  ];
  return new Set(texts.flatMap(wordsOf).map(key));
}

let LEXICON: Set<string> | null = null;
function defaultLexicon(): Set<string> {
  LEXICON ??= contentLexicon();
  return LEXICON;
}

function compare(said: string, typed: string, lexicon: Set<string>): 'right' | 'typo' | 'wrong' {
  if (said.toLowerCase() === typed.toLowerCase()) return 'right';
  const s = key(said);
  const t = key(typed);
  if (s === t) return 'typo';
  if (s.length >= TYPO_MIN_LETTERS && osa(s, t) <= 1 && !lexicon.has(t)) return 'typo';
  return 'wrong';
}

/**
 * Marks `typed` against the sentence `target`. Words are aligned by least edit cost over whole
 * words (a word dropped, added or put in another's place), so one dropped word doesn't shift the
 * rest out of line. `ok`: no word wrong or missing, and no word typed beyond the sentence's.
 * `lexicon`: folded words that are real words (default: every word in dizla's content).
 */
export function markDictation(target: string, typed: string, lexicon: Set<string> = defaultLexicon()): DictationResult {
  const said = wordsOf(target);
  const got = wordsOf(typed);
  if (said.length === 0) throw new Error(`markDictation: the sentence "${target}" has no words`);
  const n = said.length;
  const m = got.length;
  const verdict = said.map((w) => got.map((g) => compare(w, g, lexicon)));
  // cost[i][j]: the best alignment of said[i..] with got[j..].
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n && j === m) continue;
      const options: number[] = [];
      if (i < n && j < m) options.push(COST[verdict[i][j]] + cost[i + 1][j + 1]);
      if (i < n) options.push(COST.gap + cost[i + 1][j]);
      if (j < m) options.push(COST.gap + cost[i][j + 1]);
      cost[i][j] = Math.min(...options);
    }
  }
  const words: DictationResult['words'] = [];
  const extra: DictationResult['extra'] = [];
  let i = 0;
  let j = 0;
  // Ties go to pairing the words, then to a word missing, then to a word added.
  while (i < n || j < m) {
    if (i < n && j < m && cost[i][j] === COST[verdict[i][j]] + cost[i + 1][j + 1]) {
      words.push({ said: said[i], typed: got[j], status: verdict[i][j] });
      i++;
      j++;
    } else if (i < n && cost[i][j] === COST.gap + cost[i + 1][j]) {
      words.push({ said: said[i], typed: null, status: 'missing' });
      i++;
    } else {
      extra.push({ typed: got[j], before: words.length });
      j++;
    }
  }
  const ok = extra.length === 0 && words.every((w) => w.status === 'right' || w.status === 'typo');
  return { ok, words, extra };
}

const got = (w: DictationResult['words'][number]) => w.status === 'right' || w.status === 'typo';

/**
 * The retry hint. With a word wrong or missing: the words got (correctly spelt), and only the
 * first letter of each wrong or missing one ("Não t… t…"). With words typed that aren't in the
 * sentence: "Not in the sentence: muito, hoje". When every word said was got, only the extras
 * are named, so the hint never gives the sentence away.
 */
export function dictationHint(r: DictationResult): string {
  const parts: string[] = [];
  if (!r.words.every(got)) parts.push(r.words.map((w) => (got(w) ? w.said : `${w.said[0]}…`)).join(' '));
  if (r.extra.length > 0) parts.push(`Not in the sentence: ${r.extra.map((e) => e.typed).join(', ')}`);
  return parts.join(' · ');
}
