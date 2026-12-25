import { ITEMS, practisable } from '../content/packs';
import { ENGLISH_WORDS } from './englishWords';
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

/** Words that tag a gloss without being a sense of it: "the bill, please" means "the bill". */
const FILLER: ReadonlySet<string> = new Set(['please']);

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
  // Misspelt negators (Ruling 52): listed, not matched by distance, which would catch net/bone/won.
  'nto', 'ont', 'nott', 'nevr', 'nver', 'neve', 'dnt', 'dotn', 'dnot',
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
 * (scored)" -> "goal", "it's a goal!" -> "it a goal"). A sense made only of FILLER words (the
 * "please" of "the bill, please") is no meaning of its own and is left out. Other stopwords stay:
 * "and" or "with" is the whole meaning of a function word (ruling P12).
 */
export function senseKeys(item: Item): Set<string> {
  return new Set(
    item.en
      .flatMap(splitSenses)
      .map((sense) => normalise(sense.replace(/\([^)]*\)/g, ' ')))
      .filter((k) => k !== '' && !k.split(' ').every((w) => FILLER.has(w))),
  );
}

/**
 * Optimal-string-alignment Damerau–Levenshtein distance: insertions, deletions, substitutions
 * and adjacent swaps each cost 1 ("restuarant" -> "restaurant" is 1).
 */
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The edits a typo of gloss word `h` may have (Ruling 52): none at 4 letters or fewer, 1 from 5, 2 from 9. */
function typoAllowance(h: string): number {
  return h.length >= 9 ? 2 : h.length >= 5 ? 1 : 0;
}

/**
 * Every word of every pack gloss (parenthesised ones included), normalised as typed text is: real
 * words (isRealWord; "waiter" is not in the dictionary's glosses), and the words a typo must be
 * strictly nearest to (typoOf).
 */
const PACK_WORDS: ReadonlySet<string> = new Set(
  ITEMS.filter(practisable).flatMap((i) => i.en.flatMap((g) => normalise(g).split(' '))).filter((w) => w !== ''),
);

/** `w` and, when it ends in s/es, its stems of 4+ letters: "rabits" -> rabits, rabit. */
function forms(w: string): string[] {
  const stems = [w.endsWith('s') ? w.slice(0, -1) : '', w.endsWith('es') ? w.slice(0, -2) : ''];
  return [w, ...stems.filter((stem) => stem.length >= 4)];
}

/**
 * A real word (Ruling 52b): in the dictionary's English glosses (ENGLISH_WORDS) or a pack gloss,
 * as typed or as its s/es stem ("breaks" is "break"). A real word is never read as a typo of another.
 */
function isRealWord(w: string): boolean {
  return forms(w).some((f) => ENGLISH_WORDS.has(f) || PACK_WORDS.has(f));
}

/** Gloss word `h` without its plural s/es when what is left is a real word: tickets -> ticket, bills -> bill; glass stays. */
function singular(h: string): string {
  return forms(h).slice(1).find((f) => ENGLISH_WORDS.has(f) || PACK_WORDS.has(f)) ?? h;
}

/**
 * Typed word `w` is a misspelling of gloss word `h` (Ruling 52). The allowance (typoAllowance) is
 * the singular gloss word's: "bills" is "bill", exact only. `w` or its s/es stem must be within it
 * of `h` or its singular, so a typo may come with a plural ("rabits" for "the rabbit", "sanwiches"
 * for "the sandwich"). Never when `w` is a real word (isRealWord), when either is a negator or
 * "from" (those must be exact), or when `w` is as near another pack word: "witer" is as near
 * "water" as "waiter", so it is neither, while "waitre" is "waiter".
 */
function typoOf(w: string, h: string): boolean {
  const one = singular(h);
  const allowance = typoAllowance(one);
  if (allowance === 0 || Math.abs(w.length - h.length) > allowance + 2) return false;
  if (NEGATORS.has(w) || NEGATORS.has(h) || w === 'from' || h === 'from' || isRealWord(w)) return false;
  const typed = forms(w);
  const glossForms = one === h ? [h] : [h, one];
  const distance = Math.min(...typed.flatMap((f) => glossForms.map((g) => editDistance(f, g))));
  if (distance > allowance) return false;
  for (const v of PACK_WORDS) {
    if (v === h || sameWord(v, h) || sameWord(v, one)) continue;
    if (typed.some((f) => Math.abs(v.length - f.length) <= distance && editDistance(f, v) <= distance)) return false;
  }
  return true;
}

/** How typed text matched an item: `typo` when only a misspelling made it right, with `spelt`, the sense it matched as written. */
export type MeaningMatch = { ok: boolean; typo: boolean; spelt: string | null };

/**
 * Whether what the learner typed is an acceptable English meaning of `item`, and whether it took a
 * typo (see meaningMatch). The boolean of meaningMatch.
 */
export function matchesMeaning(typed: string, item: Item): boolean {
  return meaningMatch(typed, item).ok;
}

/**
 * Whether what the learner typed is an acceptable English meaning of `item`.
 * Folded, punctuation ignored, leading the/a/an/to stripped, clitics dropped (where's -> where,
 * i'm -> i). Trailing s/es is tolerated per word, never when the singular is 3 letters or fewer.
 * Typed text with no content words (see STOPWORDS), such as "" or "the", is false, unless it is
 * exactly a sense that has none either (a function-word item: "and" for e, "please" for se faz favor).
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
 *
 * Typos (Ruling 52): only when no sense matches as above, coverage is tried again letting a typed
 * word stand for a gloss word it misspells (typoOf: Damerau–Levenshtein ≤ 1 for gloss words of 5+
 * letters, ≤ 2 for 9+, exact at 4 or fewer, plurals tolerated; never a real English or pack word,
 * a negator or "from"). The guards
 * still apply. Such a match is `typo`, and `spelt` is the sense it matched, as written.
 */
export function meaningMatch(typed: string, item: Item): MeaningMatch {
  const no: MeaningMatch = { ok: false, typo: false, spelt: null };
  const t = normalise(typed);
  const wanted = contentWords(t);
  if (wanted.length === 0) {
    // A function-word item ("e": "and", "se faz favor": "please") has a sense made only of
    // stopwords: typing that sense exactly is right; any other stopword-only text is not. A
    // FILLER sense beside another ("the bill, please") is no meaning of its own (see senseKeys).
    const ok = t !== '' && item.en.some((gloss) => {
      const senses = splitSenses(gloss);
      return senses.some((sense) => {
        const core = normalise(sense.replace(/\([^)]*\)/g, ' '));
        const filler = core.split(' ').every((w) => FILLER.has(w));
        return contentWords(core).length === 0 && t === core && !(filler && senses.length > 1);
      });
    });
    return ok ? { ok: true, typo: false, spelt: null } : no;
  }
  const typedTokens = t.split(' ');
  const typedNegated = typedTokens.some((w) => NEGATORS.has(w));
  const typedFrom = typedTokens.includes('from');
  const wholeGloss = item.en.some((g) => t === normalise(g));
  const senses = item.en.flatMap(splitSenses).filter((sense) => {
    const tokens = normalise(sense).split(' ');
    if (typedNegated && !tokens.some((w) => NEGATORS.has(w))) return false;
    if (typedFrom && tokens.includes('to') && !tokens.includes('from')) return false;
    return true;
  });
  const covered = (sense: string, same: (w: string, h: string) => boolean): boolean => {
    const have = contentWords(normalise(sense.replace(/\([^)]*\)/g, ' ')));
    return have.length > 0 && have.every((h) => wanted.some((w) => same(w, h)));
  };
  const exact = senses.some((sense) => {
    const core = normalise(sense.replace(/\([^)]*\)/g, ' '));
    return wholeGloss || t === core || t === normalise(sense) || covered(sense, sameWord);
  });
  if (exact) return { ok: true, typo: false, spelt: null };
  const spelt = senses.find((sense) => covered(sense, (w, h) => sameWord(w, h) || typoOf(w, h)));
  return spelt === undefined ? no : { ok: true, typo: true, spelt };
}
