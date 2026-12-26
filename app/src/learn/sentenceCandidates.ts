import type { Sentence } from '../content/packs';
import { ARTICLE_ROWS, sameCase } from './candidates';
import { fold } from './search';
import type { Item } from './types';

/** Most wrong versions scored per sentence take (Review Focus 4: a 12–15 word take must stay fast). */
export const MAX_SENTENCE_CANDIDATES = 20;

export type SlotKind = 'article' | 'agreement' | 'verb' | 'ser-estar' | 'por-para' | 'clitic' | 'dropped';

/**
 * A wrong version of a sentence. `slot` is the index in `words(sentence.pt)` of the word changed
 * (for a clitic move, the hyphenated verb+clitic word; for a drop, the word removed).
 */
export type SlotCandidate = { text: string; slot: number; kind: SlotKind };

/** Other forms of a word, built by the caller from the dictionary; [] when unknown. Both get the lowercased word without punctuation. */
export type SentenceLex = { verbForms: (w: string) => string[]; adjForms: (w: string) => string[] };

/**
 * The words of a sentence: whitespace runs collapsed and trimmed, then split, punctuation kept on
 * the word. Never yields an empty string (the native scorer turns stray spaces into empty pieces).
 */
export function words(pt: string): string[] {
  const t = pt.replace(/\s+/g, ' ').trim();
  return t === '' ? [] : t.split(' ');
}

/** Article and contraction gender partners from candidates.ts's rows: o<->a, os<->as, do<->da, ao<->à… */
const ARTICLE_PARTNER = new Map<string, string>();
for (const row of ARTICLE_ROWS) {
  row.forEach((w, i) => ARTICLE_PARTNER.set(w, row[i ^ 1]));
}

/** ser/estar, person by person, plus the infinitives. Only these. */
const SER_ESTAR = new Map<string, string>();
for (const [a, b] of [
  ['estou', 'sou'],
  ['estás', 'és'],
  ['está', 'é'],
  ['estamos', 'somos'],
  ['estão', 'são'],
  ['estar', 'ser'],
]) {
  SER_ESTAR.set(a, b);
  SER_ESTAR.set(b, a);
}

const POR_PARA = new Map([
  ['para', 'por'],
  ['por', 'para'],
]);

const CLITICS = new Set(['me', 'te', 'se', 'nos', 'vos', 'o', 'a', 'os', 'as', 'lhe', 'lhes']);

/** Bare articles (never contractions). */
const ARTICLES = new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas']);

/** Words a "dropped" version may leave out: an article or one of these prepositions. */
const DROPPABLE = new Set([...ARTICLES, 'de', 'em', 'com']);

/** A word as [leading punctuation, the word itself (letters and hyphens), trailing punctuation]. */
type Token = { pre: string; core: string; post: string };

function token(w: string): Token | null {
  const m = w.match(/^([^\p{L}]*)([\p{L}]+(?:-[\p{L}]+)*)(.*)$/u);
  return m === null ? null : { pre: m[1], core: m[2], post: m[3] };
}

/** The word with its core replaced, keeping its punctuation and a capital first letter. */
function replaceCore(t: Token, replacement: string): string {
  return t.pre + sameCase(t.core, replacement) + t.post;
}

/** Lowercased word without punctuation, as the tables and the lexicon take it. */
const key = (w: string) => token(w)?.core.toLowerCase() ?? '';

/**
 * The word indexes of the focus item in the sentence, or [] if it isn't found:
 * 1. its words, in a row, compared without punctuation or case;
 * 2. else, for a noun written with its article ("o café"), the noun's words, plus the article
 *    just before them in the sentence if there is one ("um café");
 * 3. else, for a verb, every word whose verb forms include the item's lemma ("tenho" for "ter").
 */
function focusSlots(ws: string[], focus: Item, lex: SentenceLex): number[] {
  const keys = ws.map(key);
  const target = words(focus.pt).map(key);
  const run = (needle: string[]): number => {
    if (needle.length === 0) return -1;
    for (let i = 0; i + needle.length <= keys.length; i++) {
      if (needle.every((n, j) => keys[i + j] === n)) return i;
    }
    return -1;
  };
  const range = (from: number, n: number) => Array.from({ length: n }, (_, j) => from + j);

  const at = run(target);
  if (at >= 0) return range(at, target.length);

  if (focus.pos === 'noun' && target.length > 1 && words(focus.pt)[0].split('/').every((a) => ARTICLES.has(a.toLowerCase()))) {
    const head = target.slice(1);
    const h = run(head);
    if (h >= 0) {
      return h > 0 && ARTICLES.has(keys[h - 1]) ? range(h - 1, head.length + 1) : range(h, head.length);
    }
  }

  if (focus.pos === 'verb') {
    const lemma = focus.pt.toLowerCase();
    return keys.flatMap((k, i) => (k !== '' && (k === lemma || lex.verbForms(k).includes(lemma)) ? [i] : []));
  }
  return [];
}

/** Every wrong version that changes word `i`, in kind order: fixed swaps, clitic, drop, then the lexicon's forms. */
function slotVariants(ws: string[], i: number, lex: SentenceLex, keepWhole: boolean): SlotCandidate[] {
  const t = token(ws[i]);
  if (t === null) return [];
  const lower = t.core.toLowerCase();
  const out: SlotCandidate[] = [];
  const swap = (replacement: string, kind: SlotKind) => {
    const next = [...ws];
    next[i] = replaceCore(t, replacement);
    out.push({ text: next.join(' '), slot: i, kind });
  };

  const article = ARTICLE_PARTNER.get(lower);
  if (article !== undefined) swap(article, 'article');
  const serEstar = SER_ESTAR.get(lower);
  if (serEstar !== undefined) swap(serEstar, 'ser-estar');
  const porPara = POR_PARA.get(lower);
  if (porPara !== undefined) swap(porPara, 'por-para');

  // Enclisis -> proclisis: "dá-me" -> "me dá"; the clitic takes the word's place and its capital.
  const hyphen = t.core.lastIndexOf('-');
  if (hyphen > 0 && CLITICS.has(lower.slice(hyphen + 1))) {
    const verb = t.core.slice(0, hyphen);
    const clitic = lower.slice(hyphen + 1);
    const moved = `${t.pre}${sameCase(t.core, clitic)} ${verb[0].toLowerCase()}${verb.slice(1)}${t.post}`;
    out.push({ text: [...ws.slice(0, i), moved, ...ws.slice(i + 1)].join(' '), slot: i, kind: 'clitic' });
  }

  // A word's punctuation would go with it, so only a bare word is dropped. A first word passes its capital on.
  if (DROPPABLE.has(lower) && t.pre === '' && t.post === '' && ws.length > 1 && !keepWhole) {
    const rest = ws.filter((_, j) => j !== i);
    if (i === 0) {
      const n = token(rest[0]);
      if (n !== null) rest[0] = replaceCore(n, sameCase(t.core, n.core));
    }
    out.push({ text: rest.join(' '), slot: i, kind: 'dropped' });
  }

  for (const f of lex.adjForms(lower)) swap(f, 'agreement');
  for (const f of lex.verbForms(lower)) swap(f, 'verb');
  return out;
}

/**
 * Wrong versions of a sentence, each changing one word slot (a clitic move turns one word into
 * two adjacent ones), for scoring a take against the target: the winning version says which word
 * was wrong. Pure.
 * - Swaps: article/contraction gender (o<->a, do<->da, ao<->à…), ser<->estar (fixed table),
 *   para<->por, proclisis for a hyphenated verb+clitic ("Dá-me" -> "Me dá"), the lexicon's other
 *   adjective forms (agreement) and other verb forms (verb), and a dropped article or de/em/com.
 *   A one-word focus item is never dropped.
 * - Each word keeps its punctuation and capital; text is whitespace-normalised.
 * - Order: the focus item's slots first (see focusSlots), then left to right; within a slot, the
 *   kind order of slotVariants. No duplicates and never the original (compared folded, as
 *   candidates() does). At most MAX_SENTENCE_CANDIDATES.
 */
export function sentenceCandidates(sentence: Sentence, focus: Item, lex: SentenceLex): SlotCandidate[] {
  const ws = words(sentence.pt);
  const focusAt = focusSlots(ws, focus, lex);
  const order = [...focusAt, ...ws.map((_, i) => i).filter((i) => !focusAt.includes(i))];
  const keepWhole = focusAt.length === 1;

  const out: SlotCandidate[] = [];
  const seen = new Set([fold(ws.join(' '))]);
  for (const i of order) {
    for (const c of slotVariants(ws, i, lex, keepWhole && focusAt[0] === i)) {
      if (out.length >= MAX_SENTENCE_CANDIDATES) return out;
      const f = fold(c.text);
      if (seen.has(f)) continue;
      seen.add(f);
      out.push(c);
    }
  }
  return out;
}
