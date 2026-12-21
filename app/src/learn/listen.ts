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
  const flat = fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return flat.replace(LEADING, '');
}

function contentWords(normalised: string): string[] {
  return normalised.split(' ').filter((w) => w !== '' && !STOPWORDS.has(w));
}

/**
 * Whether what the learner typed is an acceptable English meaning of `item`.
 * Folded, punctuation ignored, leading the/a/an/to stripped. True when the typed text equals a
 * sense, or every typed content word (see STOPWORDS) appears in one single sense. A sense is read
 * both without its parenthetical note ("to play (a game)" -> "play") and with it ("play a game").
 * Typed text with no content words ("", "the") is false.
 */
export function matchesMeaning(typed: string, item: Item): boolean {
  const t = normalise(typed);
  const wanted = contentWords(t);
  if (wanted.length === 0) return false;
  return item.en.some((sense) => {
    const without = normalise(sense.replace(/\([^)]*\)/g, ' '));
    const withNote = normalise(sense);
    if (t === without || t === withNote) return true;
    const have = new Set(contentWords(withNote));
    return wanted.every((w) => have.has(w));
  });
}
