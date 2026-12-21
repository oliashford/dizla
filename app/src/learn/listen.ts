import { fold } from './search';
import type { Item } from './types';

/**
 * Words that carry no meaning on their own. They are dropped when comparing content words, so
 * sharing only these with a gloss never counts, and typing only these is never an answer.
 * Deliberately short and explicit: articles, the infinitive marker, and the common connectives
 * and prepositions that glosses use as glue.
 */
export const STOPWORDS: ReadonlySet<string> = new Set([
  'the', 'a', 'an', 'to', 'of', 'and', 'or', 'in', 'on', 'at', 'for', 'with', 'please',
]);

const LEADING = /^(the|a|an|to) /;

/** Folded, punctuation turned into single spaces, leading the/a/an/to removed. */
function normalise(s: string): string {
  const flat = fold(s)
    .replace(/['\u2019](s|m|d|ll|re|ve)\b/g, '') // where's -> where, i'm -> i, i'd -> i
    .replace(/['\u2019]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return flat.replace(LEADING, '');
}

function contentWords(normalised: string): string[] {
  return normalised.split(' ').filter((w) => w !== '' && !STOPWORDS.has(w));
}

/** Equal, or equal after dropping a trailing "s"/"es" from one side. The singular must be 4+ letters. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  if (short.length <= 3) return false;
  return long === short + 's' || long === short + 'es';
}

/** Splits on commas and semicolons that are outside parentheses. */
function splitSenses(gloss: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of gloss) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ',' || ch === ';')) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter((x) => x !== '');
}

/**
 * Whether what the learner typed is an acceptable English meaning of `item`.
 * Folded, punctuation ignored, leading the/a/an/to stripped, clitics dropped (where's -> where,
 * i'm -> i, i'd -> i). Trailing s/es is tolerated per word, never when the singular is 3 letters or
 * fewer. Typed text with no content words (see STOPWORDS), such as "" or "the", is false.
 *
 * Words (`kind: 'word'`): each gloss is split on commas/semicolons outside parentheses into
 * senses ("to leave, depart" -> "to leave" | "depart"). For each sense, true when either:
 *  1. Exact: typed equals the sense (or the whole gloss as written), with or without its parenthetical note
 *     ("to play (a game)" accepts "play" and "play a game").
 *  2. Core: every typed content word is a content word of the sense OUTSIDE its parentheses, AND
 *     the typed words include the sense's head, its last such content word. Parenthesised words are
 *     qualifiers and never count here: "game" is not "to play (a game)". English noun phrases are
 *     head-last: "red" is not "the red card" (head "card"), "wine" is not "the wine glass".
 *
 * Phrases (`kind: 'phrase'`): no head rule and no splitting. True when the typed content words
 * cover ALL of the gloss's content words (parentheses removed); extra typed words are allowed.
 * "the bill, please" accepts "bill"; "a table for two, please" accepts "table for two" but not
 * "table"; "where's the bus stop?" accepts "where is the bus stop" but not "bus stop".
 */
export function matchesMeaning(typed: string, item: Item): boolean {
  const t = normalise(typed);
  const wanted = contentWords(t);
  if (wanted.length === 0) return false;
  const covers = (have: string[], w: string) => have.some((h) => sameWord(w, h));
  const phrase = item.kind === 'phrase';
  const senses = phrase ? item.en : item.en.flatMap(splitSenses);
  // Typing a whole multi-sense gloss as written ("to leave, depart") is also exact.
  if (item.en.some((g) => t === normalise(g))) return true;
  return senses.some((sense) => {
    const core = normalise(sense.replace(/\([^)]*\)/g, ' '));
    if (t === core || t === normalise(sense)) return true;
    const have = contentWords(core);
    if (have.length === 0) return false;
    if (phrase) return have.every((h) => wanted.some((w) => sameWord(w, h)));
    return wanted.every((w) => covers(have, w)) && wanted.some((w) => sameWord(w, have[have.length - 1]));
  });
}
