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

/**
 * Words a "dropped" version may leave out: a definite article or one of these prepositions.
 * Never an indefinite article: "Queria café, se faz favor." is fine pt-PT (ruling P3).
 */
const DROPPABLE = new Set(['o', 'a', 'os', 'as', 'de', 'em', 'com']);

/** ser/estar is not swapped before these: "é que" (cleft) and "é bom" / "está bom" are both right (ruling P3). */
const SER_ESTAR_KEEP_BEFORE = new Set(['que', 'bom', 'boa', 'bem']);

/** Most forms emitted per slot from each of `lex.verbForms` and `lex.adjForms` (ruling P4). */
const MAX_LEX_FORMS_PER_SLOT = 4;

/**
 * Whether a lexicon form looks like an infinitive (-ar, -er, -ir, -or, -ôr). Heuristic: `lex`
 * doesn't tag forms. It also catches the future subjunctive and personal infinitive of the same
 * spelling ("tiver", "falar"), which are then never offered for a conjugated word either.
 */
const looksInfinitive = (w: string) => /[aeioô]r$/.test(w);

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
  const run = (needle: string[], from = 0): number => {
    if (needle.length === 0) return -1;
    for (let i = from; i + needle.length <= keys.length; i++) {
      if (needle.every((n, j) => keys[i + j] === n)) return i;
    }
    return -1;
  };
  const range = (from: number, n: number) => Array.from({ length: n }, (_, j) => from + j);

  // A frame ("Queria ___, se faz favor."): its literal runs around the blank(s), in order, the
  // blank standing for at least one word.
  if (target.includes('')) {
    const runs: string[][] = [[]];
    for (const k of target) {
      if (k === '') runs.push([]);
      else runs[runs.length - 1].push(k);
    }
    const out: number[] = [];
    let from = 0;
    for (const r of runs.filter((x) => x.length > 0)) {
      const i = run(r, from);
      if (i < 0) return [];
      out.push(...range(i, r.length));
      from = i + r.length + 1;
    }
    return out;
  }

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

/**
 * Every wrong version that changes word `i`, in kind order: fixed swaps, clitic, drop, then the
 * lexicon's forms (adjective, then verb), each in `lex`'s own order and capped per slot, so the
 * caller should put the most likely forms first.
 */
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
  const prev = i > 0 ? key(ws[i - 1]) : '';
  const next = i + 1 < ws.length ? key(ws[i + 1]) : '';
  // "onde é" and "onde está" are both right, as are "é que", "é bom" / "está bom" (ruling P3).
  if (serEstar !== undefined && prev !== 'onde' && !SER_ESTAR_KEEP_BEFORE.has(next)) swap(serEstar, 'ser-estar');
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
  // "O que deseja?" -> "Que deseja?" is right, so "o" before "que" stays (ruling P3).
  const oQue = lower === 'o' && next === 'que';
  if (DROPPABLE.has(lower) && !oQue && t.pre === '' && t.post === '' && ws.length > 1 && !keepWhole) {
    const rest = ws.filter((_, j) => j !== i);
    if (i === 0) {
      const n = token(rest[0]);
      if (n !== null) rest[0] = replaceCore(n, sameCase(t.core, n.core));
    }
    out.push({ text: rest.join(' '), slot: i, kind: 'dropped' });
  }

  // The lexicon's forms, in the order `lex` gives them, at most MAX_LEX_FORMS_PER_SLOT distinct
  // (folded) new ones each; a conjugated word never gets the infinitive (ruling P4).
  const lexForms = (forms: string[], kind: SlotKind, skip: (f: string) => boolean) => {
    const seen = new Set([fold(lower)]);
    let n = 0;
    for (const f of forms) {
      if (n >= MAX_LEX_FORMS_PER_SLOT) break;
      const k = fold(f);
      if (f.trim() === '' || /\s/.test(f.trim()) || seen.has(k) || skip(f)) continue;
      seen.add(k);
      swap(f, kind);
      n++;
    }
  };
  lexForms(lex.adjForms(lower), 'agreement', () => false);
  const conjugated = !looksInfinitive(lower);
  lexForms(lex.verbForms(lower), 'verb', (f) => conjugated && looksInfinitive(f.toLowerCase()));
  return out;
}

/**
 * Wrong versions of a sentence, each changing one word slot (a clitic move turns one word into
 * two adjacent ones), for scoring a take against the target: the winning version says which word
 * was wrong. Pure.
 * - Swaps: article/contraction gender (o<->a, do<->da, ao<->à…), ser<->estar (fixed table),
 *   para<->por, proclisis for a hyphenated verb+clitic ("Dá-me" -> "Me dá"), the lexicon's other
 *   adjective forms (agreement) and other verb forms (verb), and a dropped definite article or
 *   de/em/com. A one-word focus item is never dropped.
 * - Correct pt-PT is never offered as wrong (ruling P3): no ser/estar swap after "onde" or before
 *   que/bom/boa/bem; no drop of an indefinite article or of "o" before "que".
 * - `lex` forms: at most 4 per slot from each list, in the order `lex` gives them (put the likeliest
 *   first); a conjugated word never gets an infinitive-looking form. The full `verbForms` list is
 *   still used to find a verb focus.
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
