import { ITEMS } from '../content/packs';
import { displayPt } from './display';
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
const ARTICLE_ROWS: readonly (readonly [string, string, string, string])[] = [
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
function sameCase(original: string, replacement: string): string {
  return original[0] !== original[0].toLowerCase() ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
}

/**
 * Nouns whose gender is known, for phrases: the head word of every pack noun, gender from its
 * written article (Ruling 11). Keyed by folded word ('agua' for 'a água').
 */
export const PACK_NOUN_GENDERS: ReadonlyMap<string, NounGender> = (() => {
  const m = new Map<string, NounGender>();
  for (const i of ITEMS) {
    if (i.kind !== 'word' || i.pos !== 'noun' || (i.gender !== 'm' && i.gender !== 'f')) continue;
    const head = i.pt.split(' ')[1];
    if (head !== undefined) m.set(fold(head), i.gender);
  }
  return m;
})();

/** Gender of a noun token, singular as written or (for a plural article) with -s / -es stripped. */
function nounGender(token: string, plural: boolean, nouns: ReadonlyMap<string, NounGender>): NounGender | undefined {
  const w = fold(token.match(/^[\p{L}-]+/u)?.[0] ?? '');
  if (w === '') return undefined;
  if (!plural) return nouns.get(w);
  for (const stem of [w.replace(/s$/, ''), w.replace(/es$/, '')]) {
    if (stem !== w && nouns.has(stem)) return nouns.get(stem);
  }
  return undefined;
}

/** Leading article swaps for a noun item: opposite gender; a plural also gets its own singular. */
function nounVariants(target: string): string[] {
  const space = target.indexOf(' ');
  if (space < 0) return [];
  const first = target.slice(0, space);
  const rest = target.slice(space);
  const a = ARTICLES.get(first.toLowerCase());
  // A noun item's own article is o/a/os/as/um/uma/uns/umas, never a contraction.
  if (a === undefined || (a.row[0] !== 'o' && a.row[0] !== 'um')) return [];
  const out = [articleWord(a, other(a.gender), a.plural)];
  if (a.plural) out.push(articleWord(a, a.gender, false));
  return out.map((w) => sameCase(first, w) + rest);
}

/**
 * Phrase variants: for every article (or contraction) directly before a noun of known, agreeing
 * gender, the phrase with that one article swapped to the other gender. "a" before a word that
 * isn't a known noun ("a que horas", "estou a ver") is a preposition and is left alone.
 */
function phraseVariants(target: string, nouns: ReadonlyMap<string, NounGender>): string[] {
  const parts = target.split(/(\s+)/); // words at even indexes, whitespace at odd ones
  const out: string[] = [];
  for (let i = 0; i + 2 < parts.length; i += 2) {
    const word = parts[i];
    const a = ARTICLES.get(word.toLowerCase());
    if (a === undefined) continue;
    const g = nounGender(parts[i + 2], a.plural, nouns);
    if (g !== a.gender) continue;
    const swapped = [...parts];
    swapped[i] = sameCase(word, articleWord(a, other(a.gender), a.plural));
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

  if (own.length === 0 || own.some((f) => isInfinitive(f.tags))) {
    return byPerson('present indicative').slice(0, MAX_VERB_VARIANTS);
  }
  const tense = own.map((f) => tenseKey(f.tags)).find((k): k is string => k !== null);
  const persons = tense === undefined ? [] : byPerson(tense).filter((f) => fold(f) !== fold(target));
  const infinitive = usable.find((f) => isInfinitive(f.tags))?.form;
  return [...persons.slice(0, MAX_VERB_VARIANTS - 1), ...(infinitive ? [infinitive] : [])];
}

/**
 * What Speak scores a take against: `[target, ...likely pt-PT mistakes]`, at most 6, target
 * first, no two equal once folded (accents/case), no variant equal to the target once folded.
 * - Nouns: the target is the noun as displayed; the variant is the opposite-gender article
 *   ("o ementa"), plus the singular article for a plural item ("a malas"). Unknown gender: none.
 *   An mf noun is scored as its bare word (no variant), since "o/a" can't be said.
 * - Verbs: up to 4 other real forms of the lemma from `formsOf(db, lemma, 'verb')` (see
 *   verbVariants). Throws if `forms` is empty: a pack verb missing from the dictionary is a bug.
 * - Phrases: each article/contraction before a noun of known gender swapped, one per variant.
 *   Known gender = a pack noun (`nouns`, default PACK_NOUN_GENDERS).
 * - Adjectives and other words: none ("magra" for "lean" isn't wrong).
 * No variants -> `[target]` (Speak then uses SINGLE_FLOOR).
 */
export function candidates(
  item: Item,
  forms: { form: string; tags: string }[],
  nouns: ReadonlyMap<string, NounGender> = PACK_NOUN_GENDERS,
): string[] {
  const target = item.kind === 'word' && item.pos === 'noun' && item.gender === 'mf' ? item.pt : displayPt(item);
  let variants: string[] = [];
  if (item.kind === 'phrase') variants = phraseVariants(target, nouns);
  else if (item.pos === 'noun') variants = item.gender === null || item.gender === 'mf' ? [] : nounVariants(target);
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
