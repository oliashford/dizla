import { OPEN_DISSIMILAR } from '../config';
import { ITEMS, practisable } from '../content/packs';
import { displayPt } from './display';
import { senseKeys } from './listen';
import { levenshtein, squash } from './open';
import { fold } from './search';
import type { Item } from './types';

/** Most candidates scored per take (target included). */
export const MAX_CANDIDATES = 6;

/** Most generated forms for a verb (the brief's "up to 4 other forms"). */
const MAX_VERB_VARIANTS = 4;

type NounGender = 'm' | 'f';

/**
 * Articles and article contractions, as [masc sg, fem sg, masc pl, fem pl]. Swapping within a
 * row is a gender mistake a learner really makes: "da autocarro", "aos fatias", "um mesa".
 */
export const ARTICLE_ROWS: readonly (readonly [string, string, string, string])[] = [
  ['o', 'a', 'os', 'as'],
  ['um', 'uma', 'uns', 'umas'],
  ['do', 'da', 'dos', 'das'], // de + o
  ['no', 'na', 'nos', 'nas'], // em + o
  ['ao', 'à', 'aos', 'às'], // a + o
  ['pelo', 'pela', 'pelos', 'pelas'], // por + o
  ['num', 'numa', 'nuns', 'numas'], // em + um
  ['dum', 'duma', 'duns', 'dumas'], // de + um
];

type Article = { row: readonly [string, string, string, string]; gender: NounGender; plural: boolean };

const ARTICLES = new Map<string, Article>();
for (const row of ARTICLE_ROWS) {
  row.forEach((word, i) => ARTICLES.set(word, { row, gender: i % 2 === 0 ? 'm' : 'f', plural: i >= 2 }));
}

function articleWord(a: Article, gender: NounGender, plural: boolean): string {
  return a.row[(plural ? 2 : 0) + (gender === 'm' ? 0 : 1)];
}

const other = (g: NounGender): NounGender => (g === 'm' ? 'f' : 'm');

/** Keeps a capitalised first letter capitalised ("A conta" -> "O conta"). */
export function sameCase(original: string, replacement: string): string {
  return original[0] !== original[0].toLowerCase() ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
}

/**
 * Dictionary gender of a noun, keyed by the lowercased word exactly as `nounsNeedingGender`
 * returns it (accents kept, so it can be looked up). 'mf' = common gender ("o/a talhante").
 */
export type NounGenders = ReadonlyMap<string, 'm' | 'f' | 'mf'>;

/**
 * Pack nouns' head words with the gender of their written article (Ruling 11), keyed by the
 * lowercased word ('água' for 'a água'). Wins over the dictionary for m/f, but a dictionary 'mf' vetoes.
 */
const PACK_NOUN_GENDERS: ReadonlyMap<string, NounGender> = (() => {
  const m = new Map<string, NounGender>();
  for (const i of ITEMS) {
    if (i.kind !== 'word' || i.pos !== 'noun' || (i.gender !== 'm' && i.gender !== 'f')) continue;
    const head = i.pt.split(' ')[1];
    if (head !== undefined) m.set(head.toLowerCase(), i.gender);
  }
  return m;
})();

const WORD = /^[\p{L}-]+/u;

/**
 * Singular look-up words for a noun token: as written, or for a plural article the token with
 * -s and with -es stripped (both tried; the dictionary decides which is a word).
 * Limit: plurals in -ões/-ães/-ãos (estações, pães) and -is (papéis) don't strip to their
 * singular, so such nouns are never swapped. None of the packs' phrases has one yet.
 */
function stems(token: string, plural: boolean): string[] {
  const w = (token.match(WORD)?.[0] ?? '').toLowerCase();
  if (w === '') return [];
  if (!plural) return [w];
  return [...new Set([w.replace(/s$/, ''), w.replace(/es$/, '')])].filter((x) => x !== w && x !== '');
}

/**
 * Gender to swap against, or undefined for "don't swap": a dictionary 'mf' always vetoes
 * (Ruling 39: "a talhante" is right for a woman); else a pack noun's written-article gender
 * (Ruling 11); else the dictionary's m/f.
 */
function swapGender(words: string[], nounGenders: NounGenders): NounGender | undefined {
  for (const w of words) {
    const dict = nounGenders.get(w);
    if (dict === 'mf') return undefined;
    const g = PACK_NOUN_GENDERS.get(w) ?? dict;
    if (g !== undefined) return g;
  }
  return undefined;
}

/** The token after each article/contraction in a phrase: [index of article, article, next word]. */
function articleSlots(parts: string[]): { i: number; a: Article; next: string }[] {
  const out: { i: number; a: Article; next: string }[] = [];
  for (let i = 0; i + 2 < parts.length; i += 2) {
    const a = ARTICLES.get(parts[i].toLowerCase());
    if (a !== undefined) out.push({ i, a, next: parts[i + 2] });
  }
  return out;
}

/** A noun item's leading article and head word, or null (no article written). */
function leadingArticle(target: string): { first: string; a: Article; rest: string; head: string } | null {
  const space = target.indexOf(' ');
  if (space < 0) return null;
  const first = target.slice(0, space);
  const a = ARTICLES.get(first.toLowerCase());
  // A noun item's own article is o/a/os/as/um/uma/uns/umas, never a contraction.
  if (a === undefined || (a.row[0] !== 'o' && a.row[0] !== 'um')) return null;
  const rest = target.slice(space);
  return { first, a, rest, head: rest.trim().split(' ')[0] };
}

/**
 * The words whose dictionary gender `candidates` needs for this item (lowercased, accents kept),
 * so the screen can build `nounGenders` before scoring:
 *   for (const w of nounsNeedingGender(item)) { const g = (await lookupLemma(db, w, 'noun'))?.gender; if (g) map.set(w, g); } A word the
 * dictionary doesn't have is simply left out of the map.
 * - Noun item: its head word. Phrase: the word after every article/contraction (singular stems
 *   for a plural article). Anything else: none.
 */
export function nounsNeedingGender(item: Item): string[] {
  if (item.kind === 'phrase') {
    const parts = item.pt.split(/(\s+)/);
    return [...new Set(articleSlots(parts).flatMap(({ a, next }) => stems(next, a.plural)))];
  }
  if (item.pos !== 'noun') return [];
  const lead = leadingArticle(displayPt(item));
  if (lead === null) return [];
  return stems(lead.head, false);
}

/**
 * Leading article swaps for a noun item: opposite gender; a plural also gets its own singular.
 * None when the dictionary says the noun is common gender (mf).
 */
function nounVariants(target: string, nounGenders: NounGenders): string[] {
  const lead = leadingArticle(target);
  if (lead === null) return [];
  if (nounGenders.get(stems(lead.head, false)[0] ?? '') === 'mf') return [];
  const { first, a, rest } = lead;
  const out = [articleWord(a, other(a.gender), a.plural)];
  if (a.plural) out.push(articleWord(a, a.gender, false));
  return out.map((w) => sameCase(first, w) + rest);
}

/**
 * Phrase variants: for every article (or contraction) directly before a noun of known, agreeing,
 * non-mf gender, the phrase with that one article swapped to the other gender. "a" before a word
 * that isn't a known noun ("a que horas", "estou a ver") is a preposition and is left alone.
 */
function phraseVariants(target: string, nounGenders: NounGenders): string[] {
  const parts = target.split(/(\s+)/); // words at even indexes, whitespace at odd ones
  const out: string[] = [];
  for (const { i, a, next } of articleSlots(parts)) {
    if (swapGender(stems(next, a.plural), nounGenders) !== a.gender) continue;
    const swapped = [...parts];
    swapped[i] = sameCase(parts[i], articleWord(a, other(a.gender), a.plural));
    out.push(swapped.join(''));
  }
  return out;
}

/** Grammatical tags a usable verb form may carry. Anything else (pre-AO90, Brazil, obsolete,
 * negative, short-form, colloquial, …) means the form is not a clean pt-PT mistake candidate. */
const PLAIN_TAGS = new Set([
  'first-person', 'second-person', 'third-person', 'singular', 'plural',
  'present', 'preterite', 'imperfect', 'pluperfect', 'future', 'conditional',
  'indicative', 'subjunctive', 'imperative', 'infinitive', 'impersonal',
]);

const TENSES = ['present', 'preterite', 'imperfect', 'pluperfect', 'future', 'conditional'];
const MOODS = ['indicative', 'subjunctive', 'imperative'];
/** Persons in preference order: eu, ele/ela/você, nós, eles, tu. (vós is not modern pt-PT.) */
const PERSONS = ['first-person singular', 'third-person singular', 'first-person plural', 'third-person plural', 'second-person singular'];

type VerbForm = { form: string; tags: Set<string> };

function parseTags(f: { form: string; tags: string }): Set<string> {
  let tags: unknown;
  try {
    tags = JSON.parse(f.tags);
  } catch {
    tags = undefined;
  }
  if (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string')) {
    throw new Error(`candidates: tags of form ${JSON.stringify(f.form)} are not a JSON array of strings: ${f.tags}`);
  }
  return new Set(tags);
}

/** "present indicative" etc.; null for non-finite forms. Conditional has no mood tag. */
function tenseKey(tags: Set<string>): string | null {
  const tense = TENSES.find((t) => tags.has(t));
  if (tense === undefined || tags.has('infinitive')) return null;
  const mood = MOODS.find((m) => tags.has(m));
  if (mood === undefined && tense !== 'conditional') return null;
  return `${tense} ${mood ?? ''}`;
}

function personKey(tags: Set<string>): string | null {
  const person = ['first-person', 'second-person', 'third-person'].find((p) => tags.has(p));
  const number = ['singular', 'plural'].find((n) => tags.has(n));
  return person && number ? `${person} ${number}` : null;
}

const isInfinitive = (tags: Set<string>) => tags.has('infinitive') && tags.has('impersonal');

/**
 * Verb variants from the lemma's dictionary forms. An infinitive target (every pack verb) gets
 * present-indicative persons; a conjugated target gets the other persons of its own tense, then
 * the infinitive. Single-word forms with plain grammatical tags only.
 */
function verbVariants(target: string, forms: { form: string; tags: string }[]): string[] {
  if (forms.length === 0) {
    throw new Error(`candidates: no dictionary forms for the verb ${JSON.stringify(target)} (call formsOf(db, lemma, 'verb'))`);
  }
  const parsed: VerbForm[] = forms.map((f) => ({ form: f.form, tags: parseTags(f) }));
  const usable = parsed.filter((f) => !/\s/.test(f.form) && [...f.tags].every((t) => PLAIN_TAGS.has(t)));
  const own = usable.filter((f) => fold(f.form) === fold(target));

  const byPerson = (tense: string) =>
    PERSONS.map((p) => usable.find((f) => tenseKey(f.tags) === tense && personKey(f.tags) === p)?.form).filter(
      (f): f is string => f !== undefined,
    );

  // Forms that fold together (tem / têm, vem / vêm) or with the target are one candidate in
  // candidates(), so drop them before the cap, not after, or they use up a variant's place.
  const distinct = (fs: string[]) => {
    const seen = new Set([fold(target)]);
    return fs.filter((f) => !seen.has(fold(f)) && seen.add(fold(f)));
  };

  if (own.length === 0 || own.some((f) => isInfinitive(f.tags))) {
    return distinct(byPerson('present indicative')).slice(0, MAX_VERB_VARIANTS);
  }
  const tense = own.map((f) => tenseKey(f.tags)).find((k): k is string => k !== null);
  const persons = tense === undefined ? [] : distinct(byPerson(tense));
  const infinitive = usable.find((f) => isInfinitive(f.tags))?.form;
  return [...persons.slice(0, MAX_VERB_VARIANTS - 1), ...(infinitive ? [infinitive] : [])];
}

/** What Speak says for an item: the noun as displayed, or the bare word of an mf noun ("o/a" can't be said). */
function sayable(item: Item): string {
  return item.kind === 'word' && item.pos === 'noun' && item.gender === 'mf' ? item.pt : displayPt(item);
}

/** levenshtein over the longer length, squashed (spaces, accents, case and punctuation ignored). */
function squashDissimilarity(a: string, b: string): number {
  const x = squash(a);
  const y = squash(b);
  const len = Math.max([...x].length, [...y].length);
  return len === 0 ? 0 : levenshtein(x, y) / len;
}

/**
 * Whether two items share an English sense ("the goal (scored)" and "the goal (posts and net)"
 * are both "goal"). Whole senses only: "the butcher's shop" is not "the butcher", nor is
 * "it's a goal!" "the goal".
 */
function meaningsOverlap(a: Item, b: Item): boolean {
  const keys = senseKeys(a);
  return [...senseKeys(b)].some((k) => keys.has(k));
}

/**
 * Every other pack item as it is said, unless it shares the target's English (for "goal", o golo
 * and a baliza are both right) or is said the same. Frames are never one (`practisable`). Saying
 * one of these is never right (Ruling 48).
 */
export function wrongAnswers(item: Item, items: readonly Item[] = ITEMS): string[] {
  return wrongAnswerItems(item, items).map(sayable);
}

/** The items whose sayings wrongAnswers lists, in the same order (Read's options take their English). */
export function wrongAnswerItems(item: Item, items: readonly Item[] = ITEMS): Item[] {
  const target = squash(sayable(item));
  return items.filter((o) => practisable(o) && o.id !== item.id && squash(sayable(o)) !== target && !meaningsOverlap(item, o));
}

/**
 * Confusable pack neighbours (Ruling 48): the wrongAnswers said like the target (squashed
 * dissimilarity ≤ OPEN_DISSIMILAR: "o golo" for "o jogo", "o talhante" for "o talho"), closest
 * first. Saying a neighbour is a mistake, heard = that neighbour.
 */
export function neighbours(item: Item, items: readonly Item[] = ITEMS): string[] {
  const target = sayable(item);
  return wrongAnswers(item, items)
    .map((text, index) => ({ text, index, d: squashDissimilarity(target, text) }))
    .filter(({ d }) => d <= OPEN_DISSIMILAR)
    .sort((a, b) => a.d - b.d || a.index - b.index)
    .map(({ text }) => text);
}

/**
 * The generated mistakes for a take: `[target, ...likely pt-PT mistakes]`, at most 6, target
 * first, no two equal once folded (accents/case), no variant equal to the target once folded.
 * - Nouns: the target is the noun as displayed; the variant is the opposite-gender article
 *   ("o ementa"), plus the singular article for a plural item ("a malas"). Unknown gender: none.
 *   An mf noun is scored as its bare word (no variant), since "o/a" can't be said.
 * - Verbs: up to 4 other real forms of the lemma from `formsOf(db, lemma, 'verb')` (see
 *   verbVariants). Throws if `forms` is empty: a pack verb missing from the dictionary is a bug.
 * - Phrases: each article/contraction before a noun of known gender swapped, one per variant.
 *   Known gender = a pack noun's written article, else `nounGenders` (m/f).
 * - Never swaps before a noun `nounGenders` calls 'mf' (Ruling 39): both articles are right.
 * `nounGenders`: dictionary gender by word, keyed exactly as `nounsNeedingGender(item)` lists the
 *   words (lowercased, accents kept: 'pão', not 'pao'); see NounGenders.
 * - Adjectives and other words: none ("magra" for "lean" isn't wrong).
 * No variants -> `[target]` (Speak then uses SINGLE_FLOOR). Speak adds pack neighbours: speakCandidates.
 */
export function candidates(
  item: Item,
  forms: { form: string; tags: string }[],
  nounGenders: NounGenders,
): string[] {
  const target = sayable(item);
  let variants: string[] = [];
  if (item.kind === 'phrase') variants = phraseVariants(target, nounGenders);
  else if (item.pos === 'noun') variants = item.gender === null || item.gender === 'mf' ? [] : nounVariants(target, nounGenders);
  else if (item.pos === 'verb') variants = verbVariants(target, forms);

  const out = [target];
  const seen = new Set([fold(target)]);
  for (const v of variants) {
    if (out.length >= MAX_CANDIDATES) break;
    if (seen.has(fold(v))) continue;
    seen.add(fold(v));
    out.push(v);
  }
  return out;
}

/**
 * What Speak scores a take against (Ruling 48): candidates(), then every confusable pack
 * neighbour (see neighbours) not already among them, beyond candidates' cap of 6: a wrong word
 * left out would be scored as if the target had been said.
 */
export function speakCandidates(item: Item, forms: { form: string; tags: string }[], nounGenders: NounGenders): string[] {
  const out = candidates(item, forms, nounGenders);
  const seen = new Set(out.map(fold));
  for (const n of neighbours(item)) {
    if (seen.has(fold(n))) continue;
    seen.add(fold(n));
    out.push(n);
  }
  return out;
}
