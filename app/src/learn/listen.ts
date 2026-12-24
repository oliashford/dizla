import { fold } from './search';
import type { Item } from './types';

/**
 * Words that carry no meaning on their own. They are dropped when comparing content words, so
 * sharing only these with a gloss never counts, and typing only these is never an answer.
 * Articles, the infinitive marker, common connectives and prepositions, "please", and the pronouns
 * "i"/"it" (with their apostrophe-less typed forms im, id, ive, its), which glosses contain as
 * contractions ("I'm watching", "it's a goal"). "you" is deliberately NOT a stopword.
 */
export const STOPWORDS: ReadonlySet<string> = new Set([
  'the', 'a', 'an', 'to', 'of', 'and', 'or', 'in', 'on', 'at', 'for', 'with', 'please',
  'i', 'it', 'its', 'im', 'id', 'ive',
]);

const LEADING = /^(the|a|an|to) /;
/** Apostrophe variants: ' U+2018 U+2019 U+02BC. */
const APOS = "['\u2018\u2019\u02BC]";

/** Folded, punctuation turned into single spaces, leading the/a/an/to removed. */
function normalise(s: string): string {
  const flat = fold(s)
    .replace(new RegExp(`${APOS}(s|m|d|ll|re|ve)\\b`, 'g'), '') // where's -> where, i'm -> i, i'd -> i
    .replace(new RegExp(APOS, 'g'), '') // don't -> dont
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return flat.replace(LEADING, '');
}

function contentWords(normalised: string): string[] {
  return normalised.split(' ').filter((w) => w !== '' && !STOPWORDS.has(w));
}

/** not/no/never, or an n't contraction with its apostrophe removed (isnt, dont, cant...). */
const NEGATORS = new Set([
  'not', 'no', 'never', 'cannot', 'nothing', 'none', 'neither', 'nor', 'isnt', 'arent', 'wasnt', 'werent', 'dont', 'doesnt', 'didnt', 'cant',
  'couldnt', 'wont', 'wouldnt', 'shouldnt', 'havent', 'hasnt', 'hadnt', 'mustnt', 'neednt', 'aint',
]);
// n't contractions are listed rather than matched as "ends in nt", which would catch want/point/front.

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
 * An item's English senses as compared for sameness: split on commas/semicolons outside
 * parentheses, the parenthetical notes dropped, then normalised as typed text is ("the goal
 * (scored)" -> "goal", "it's a goal!" -> "it a goal").
 */
export function senseKeys(item: Item): Set<string> {
  return new Set(item.en.flatMap(splitSenses).map((sense) => normalise(sense.replace(/\([^)]*\)/g, ' '))).filter((k) => k !== ''));
}

/**
 * Whether what the learner typed is an acceptable English meaning of `item`.
 * Folded, punctuation ignored, leading the/a/an/to stripped, clitics dropped (where's -> where,
 * i'm -> i). Trailing s/es is tolerated per word, never when the singular is 3 letters or fewer.
 * Typed text with no content words (see STOPWORDS), such as "" or "the", is false.
 *
 * Each gloss is split on commas/semicolons outside parentheses into senses ("to leave, depart" ->
 * "to leave" | "depart"). A sense accepts the typed text when:
 *  1. Exact: it equals the sense with or without its parenthetical note, or the whole gloss as
 *     written ("to play (a game)" accepts "play" and "play a game"); or
 *  2. Coverage: the typed content words include ALL content words of the sense outside its
 *     parentheses. Extra typed words are allowed, parenthesised ones included, but parenthesised
 *     words never count toward coverage: "game" is not "to play (a game)", "bus" is not
 *     "the stop (bus, tram)" but "bus stop" is; "card" is not "the red card" but "red card" is.
 * Guards, applied per sense: typed negation (not/no/never/isnt/dont...) is false unless the sense
 * has one too; typed "from" is false when the sense has "to" but no "from" ("a ticket from Lisbon").
 */
export function matchesMeaning(typed: string, item: Item): boolean {
  const t = normalise(typed);
  const wanted = contentWords(t);
  if (wanted.length === 0) return false;
  const typedTokens = t.split(' ');
  const typedNegated = typedTokens.some((w) => NEGATORS.has(w));
  const typedFrom = typedTokens.includes('from');
  const wholeGloss = item.en.some((g) => t === normalise(g));
  return item.en.flatMap(splitSenses).some((sense) => {
    const full = normalise(sense);
    const tokens = full.split(' ');
    if (typedNegated && !tokens.some((w) => NEGATORS.has(w))) return false;
    if (typedFrom && tokens.includes('to') && !tokens.includes('from')) return false;
    const core = normalise(sense.replace(/\([^)]*\)/g, ' '));
    if (wholeGloss || t === core || t === full) return true;
    const have = contentWords(core);
    if (have.length === 0) return false;
    return have.every((h) => wanted.some((w) => sameWord(w, h)));
  });
}
