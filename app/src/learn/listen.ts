import { fold } from './search';
import type { Item } from './types';

/**
 * Words that carry no meaning on their own. They are dropped when comparing content words, so
 * sharing only these with a gloss never counts, and typing only these is never an answer.
 * Deliberately short and explicit: articles, the infinitive marker, and the common connectives
 * and prepositions that glosses use as glue.
 */
export const STOPWORDS: ReadonlySet<string> = new Set([
  'the', 'a', 'an', 'to', 'of', 'and', 'or', 'in', 'on', 'at', 'for', 'with',
]);

const LEADING = /^(the|a|an|to) /;

/** Folded, punctuation turned into single spaces, leading the/a/an/to removed. */
function normalise(s: string): string {
  const flat = fold(s).replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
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

/**
 * Whether what the learner typed is an acceptable English meaning of `item`.
 * Folded, punctuation ignored, leading the/a/an/to stripped. For each sense, true when either:
 *  1. Exact: typed equals the sense, with or without its parenthetical note
 *     ("to play (a game)" accepts "play" and "play a game").
 *  2. Core: every typed content word (see STOPWORDS) is a content word of the sense OUTSIDE its
 *     parentheses, AND the typed words include the sense's head, its last such content word.
 *     Parenthesised words are qualifiers: they never count here, so "game" is not "to play (a game)".
 *     The head stops a modifier standing in for the thing: "red" is not "the red card"
 *     (head "card"), "wine" is not "the wine glass", "cooked" is not "(cooked) ham". English noun
 *     phrases are head-last; for "to play (a game)" the last word outside the parentheses is "play".
 * Words match after dropping a trailing s/es (bills/bill), but never when the singular is 3 letters or fewer.
 * Typed text with no content words ("", "the") is false.
 */
export function matchesMeaning(typed: string, item: Item): boolean {
  const t = normalise(typed);
  const wanted = contentWords(t);
  if (wanted.length === 0) return false;
  return item.en.some((sense) => {
    const core = normalise(sense.replace(/\([^)]*\)/g, ' '));
    if (t === core || t === normalise(sense)) return true;
    const have = contentWords(core);
    if (have.length === 0) return false;
    const covers = (w: string) => have.some((h) => sameWord(w, h));
    return wanted.every(covers) && wanted.some((w) => sameWord(w, have[have.length - 1]));
  });
}
