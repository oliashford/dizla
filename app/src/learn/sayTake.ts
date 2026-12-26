import { ITEMS } from '../content/packs';
import { findHighlight, type Span } from './highlight';
import { fold } from './search';
import { MAX_SENTENCE_CANDIDATES, words, type SentenceLex, type SlotCandidate } from './sentenceCandidates';
import type { Item } from './types';

// Pure pieces of Say sentences (Task 9): the lexicon for sentenceCandidates, pronoun tolerance
// (ruling P12), the credit rule (design call 1) and the step-2 hint.

/** A dictionary lemma and its form rows (formsOf: tags as the stored JSON array string). */
export type LemmaForms = { lemma: string; forms: { form: string; tags: string }[] };

/** What lexFor builds from: the card item's verb lemma and adjective lemma from the dictionary, each null when unknown. */
export type LexData = { verb: LemmaForms | null; adj: LemmaForms | null };

const NO_FORMS = (): string[] => [];

/** Parsed tags, or null (with a warning naming the form) when they aren't a JSON array of strings. */
function tagsOf(f: { form: string; tags: string }): Set<string> | null {
  let tags: unknown;
  try {
    tags = JSON.parse(f.tags);
  } catch {
    tags = undefined;
  }
  if (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string')) {
    console.warn(`[dizla] say-lex: tags of form ${JSON.stringify(f.form)} are not a JSON array of strings: ${f.tags}; no forms used`);
    return null;
  }
  return new Set(tags);
}

/** The forms with their tags, or null when any row's tags are malformed. */
function parsed(l: LemmaForms): { form: string; tags: Set<string> }[] | null {
  const out: { form: string; tags: Set<string> }[] = [];
  for (const f of l.forms) {
    const tags = tagsOf(f);
    if (tags === null) return null;
    out.push({ form: f.form, tags });
  }
  return out;
}

/** Present-indicative persons, most likely first (ruling 1): eu, tu, ele/ela/o senhor, nós, eles. */
const PRESENT_PERSONS: readonly [string, string][] = [
  ['first-person', 'singular'],
  ['second-person', 'singular'],
  ['third-person', 'singular'],
  ['first-person', 'plural'],
  ['third-person', 'plural'],
];

/** Gender and number forms of an adjective besides its lemma (the masculine singular), by their exact tags. */
const ADJ_TAGS: readonly string[][] = [['feminine'], ['masculine', 'plural'], ['feminine', 'plural']];

const lower = (w: string) => w.toLowerCase();
const sameSet = (tags: Set<string>, want: string[]) => tags.size === want.length && want.every((t) => tags.has(t));

/**
 * The lexicon sentenceCandidates uses for the card's item (ruling 1). Pure; never throws:
 * - verbForms(w), for a verb item, when w is its lemma or any of its forms: the present-indicative
 *   persons eu, tu, ele, nós, eles, then the infinitive. Otherwise [].
 * - adjForms(w), for an adjective item, when w is one of them: its masculine and feminine,
 *   singular and plural forms. Otherwise [].
 * Missing data (no lemma, malformed tags: warned) gives [] throughout.
 */
export function lexFor(item: Item, data: LexData): SentenceLex {
  let verbForms: (w: string) => string[] = NO_FORMS;
  let adjForms: (w: string) => string[] = NO_FORMS;
  if (item.pos === 'verb' && data.verb !== null) {
    const forms = parsed(data.verb);
    if (forms !== null) {
      const present = PRESENT_PERSONS.map(
        ([person, number]) =>
          forms.find((f) => f.tags.has('present') && f.tags.has('indicative') && f.tags.has(person) && f.tags.has(number) && !f.tags.has('infinitive'))?.form,
      ).filter((f): f is string => f !== undefined && !/\s/.test(f));
      const list = [...present, data.verb.lemma];
      const known = new Set([lower(data.verb.lemma), ...forms.map((f) => lower(f.form))]);
      if (present.length > 0) verbForms = (w) => (known.has(lower(w)) ? [...list] : []);
    }
  }
  if (item.pos === 'adj' && data.adj !== null) {
    const forms = parsed(data.adj);
    if (forms !== null) {
      const others = ADJ_TAGS.map((want) => forms.find((f) => sameSet(f.tags, want))?.form).filter((f): f is string => f !== undefined && !/\s/.test(f));
      const list = [data.adj.lemma, ...others];
      const known = new Set(list.map(lower));
      if (others.length > 0) adjForms = (w) => (known.has(lower(w)) ? [...list] : []);
    }
  }
  return { verbForms, adjForms };
}

/** Subject pronouns whose verb form says the person on its own, so adding them is safe (ruling 2). */
export type Pronoun = 'eu' | 'tu' | 'nós';

/** How acceptedVariants learns the person of a sentence's first verb: its pronoun when unambiguously eu, tu or nós, else null. */
export type PronounLex = { pronounOf: (word: string) => Pronoun | null };

const PERSON_PRONOUN: Record<string, Pronoun> = { 'first-person singular': 'eu', 'second-person singular': 'tu', 'first-person plural': 'nós' };

/**
 * The pronoun of a word from its dictionary form rows: every finite reading (with a person and a
 * number, not an infinitive) must be the same person, and that person eu, tu or nós. Null for
 * the 3rd person (ele, ela and o senhor are ambiguous), several persons ("queria"), no finite
 * reading, malformed tags, or when the word is also a lemma of another kind ("como": how / I eat).
 */
export function pronounFor(rows: { form?: string; tags: string }[], otherWord: boolean): Pronoun | null {
  if (otherWord) return null;
  const persons = new Set<string>();
  for (const r of rows) {
    const tags = tagsOf({ form: r.form ?? '?', tags: r.tags });
    if (tags === null) return null;
    if (tags.has('infinitive')) continue;
    const person = ['first-person', 'second-person', 'third-person'].find((p) => tags.has(p));
    const number = ['singular', 'plural'].find((n) => tags.has(n));
    if (person !== undefined && number !== undefined) persons.add(`${person} ${number}`);
  }
  if (persons.size !== 1) return null;
  return PERSON_PRONOUN[[...persons][0]] ?? null;
}

/** A word's letters, lowercased (punctuation dropped): how words are compared here. */
const core = (w: string) => lower(w).replace(/[^\p{L}\p{N}-]/gu, '');

const capitalised = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const decapitalised = (w: string) => w.charAt(0).toLowerCase() + w.slice(1);

/** Single-word subject pronouns that may be dropped (você is not one: ruling 2). */
const SUBJECTS = new Set(['eu', 'tu', 'ele', 'ela', 'nós', 'eles', 'elas']);
/** Formal subject pronouns: article + noun. */
const FORMAL = new Set(['o senhor', 'a senhora']);

/** The words acceptedVariants may ask `pronounOf` about (lowercased, no punctuation): the first, and the second after "não". */
export function pronounQueries(target: string): string[] {
  const ws = words(target).slice(0, 2).map(core);
  return ws.length === 2 && ws[0] === 'não' ? ws : ws.slice(0, 1).filter((w) => w !== '');
}

/**
 * Other ways of saying `target` that are just as right (ruling P12: pt-PT drops subject pronouns
 * freely), never scored as mistakes:
 * - starts with a subject pronoun (eu, tu, ele, ela, nós, eles, elas, o senhor, a senhora; not
 *   você): the sentence without it, its first letter capitalised;
 * - starts with "o senhor" / "a senhora" before the verb: also the pronoun after the verb;
 * - starts with a verb (or "não" + verb) whose person is unambiguously eu, tu or nós
 *   (`lex.pronounOf`): that pronoun added in front. Never for the 3rd person, and never another
 *   person's pronoun.
 * No duplicates, never the target itself (compared folded).
 */
export function acceptedVariants(target: string, lex: PronounLex): string[] {
  const ws = words(target);
  const out: string[] = [];
  const add = (parts: string[]) => {
    if (parts.length > 0) out.push(parts.join(' '));
  };
  const two = ws.length > 2 ? `${core(ws[0])} ${core(ws[1])}` : '';
  if (FORMAL.has(two) && ws[1] === core(ws[1])) {
    const rest = ws.slice(2);
    add([capitalised(rest[0]), ...rest.slice(1)]);
    // After the verb, when the verb has no punctuation of its own.
    if (rest.length > 1 && /^[\p{L}-]+$/u.test(rest[0])) {
      add([capitalised(rest[0]), lower(ws[0]), ws[1], ...rest.slice(1)]);
    }
  } else if (ws.length > 1 && SUBJECTS.has(core(ws[0])) && ws[0] === ws[0].replace(/[^\p{L}]/gu, '')) {
    const rest = ws.slice(1);
    add([capitalised(rest[0]), ...rest.slice(1)]);
  } else if (ws.length > 0) {
    const verbAt = ws.length > 1 && core(ws[0]) === 'não' && ws[0] === ws[0].replace(/[^\p{L}]/gu, '') ? 1 : 0;
    const pronoun = lex.pronounOf(core(ws[verbAt]));
    if (pronoun !== null) add([capitalised(pronoun), decapitalised(ws[0]), ...ws.slice(1)]);
  }
  const seen = new Set([fold(target)]);
  return out.filter((v) => !seen.has(fold(v)) && seen.add(fold(v)));
}

/**
 * Folds the target's accepted variants into the target before callSentence (ruling 2). `scores`
 * and `tokens` are in score-call order: the target, `nVariants` variants, then the candidates.
 * The target's score becomes the best of the target and its variants, with that text's token
 * count; `fromVariant` is which variant (1-based) won, or null when the target itself did.
 * Throws on lengths that don't line up.
 */
export function collapseVariants(scores: number[], tokens: number[], nVariants: number): { scores: number[]; tokens: number[]; fromVariant: number | null } {
  if (scores.length !== tokens.length || scores.length < 1 + nVariants) {
    throw new Error(`collapseVariants: ${scores.length} scores and ${tokens.length} tokens for the target and ${nVariants} variant(s)`);
  }
  let best = 0;
  for (let i = 1; i <= nVariants; i++) if (scores[i] > scores[best]) best = i;
  return {
    scores: [scores[best], ...scores.slice(1 + nVariants)],
    tokens: [tokens[best], ...tokens.slice(1 + nVariants)],
    fromVariant: best === 0 ? null : best,
  };
}

/** The indexes in words(target) of the words a character span touches. */
export function spanSlots(target: string, span: Span): number[] {
  return [...target.matchAll(/\S+/g)].flatMap((m, i) => (m.index < span.end && m.index + m[0].length > span.start ? [i] : []));
}

/**
 * The word indexes of `item` in `target` (findHighlight), or [] when not found. A frame owns only
 * its fixed words: what fills its blank is another item's, not the frame's.
 */
function ownSlots(target: string, item: Item): number[] {
  const span = findHighlight(target, item);
  if (span === null) return [];
  const slots = spanSlots(target, span);
  if (item.type !== 'frame') return slots;
  const fixed = new Set(words(item.pt.replace(/_+/g, ' ')).map(core).filter((w) => w !== ''));
  const ws = words(target);
  return slots.filter((i) => fixed.has(core(ws[i])));
}

/**
 * The credit rule (design call 1, ruling 3): the ids of the other items `teaches` lists whose
 * words in `target` include `slot` (a word index into words(target)), each to get a `say` miss.
 * A slot inside the card's own item credits nothing else. Ids this version lacks are skipped.
 */
export function creditFor(target: string, slot: number, card: Item, teaches: string[], items: readonly Item[] = ITEMS): string[] {
  if (ownSlots(target, card).includes(slot)) return [];
  return teaches.filter((id) => {
    if (id === card.id) return false;
    const other = items.find((i) => i.id === id);
    return other !== undefined && ownSlots(target, other).includes(slot);
  });
}

/** Say step 2's hint (ruling 5): the target's first word. */
export function firstWordHint(target: string): string {
  const first = words(target)[0] ?? '';
  return `It starts with "${first.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')}".`;
}

/**
 * P21: the candidates that fit in one score call beside the target and its `nVariants` accepted
 * variants, at most MAX_SENTENCE_CANDIDATES texts in all (the transcript comes on top), trimmed
 * from the end of the list (sentenceCandidates puts the focus item's slots first).
 */
export function capCandidates(cands: SlotCandidate[], nVariants: number): SlotCandidate[] {
  return cands.slice(0, Math.max(0, MAX_SENTENCE_CANDIDATES - 1 - nVariants));
}
