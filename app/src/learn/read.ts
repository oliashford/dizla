import { ITEMS } from '../content/packs';
import { wrongAnswerItems } from './candidates';
import { meaningMatch } from './listen';
import { fold } from './search';
import type { Item } from './types';

/** Wrong options shown beside the right one (4 in all). */
const DISTRACTORS = 3;

/** A frame's blank as shown (content shown to the learner never contains "_"). */
export function blankless(text: string): string {
  return text.replace(/_+/g, '…');
}

/** English compared for sameness: folded, punctuation and spacing ignored ("The table." = "the table"). */
const enKey = (en: string) => fold(en).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A small stable hash, so an item's options come in the same order every time. */
function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * Read step 1's four meanings for `item`: its first gloss, and the first glosses of 3 of its
 * wrongAnswers (wrongAnswerItems: never one sharing its English), taken in pack order from the
 * round's topic (`topicId`; 'mixed' uses the item's first topic), then the item's own topics,
 * then any. No English twice, none the item's typed meaning would accept (meaningMatch). Shown
 * blankless. The right one's place depends on the item and `sentenceId` (stable on re-render
 * and resume, but not the same place in every sentence of the item).
 * Throws when the content has too few.
 */
export function readOptions(item: Item, topicId: string, sentenceId: string, items: readonly Item[] = ITEMS): string[] {
  const right = item.en[0];
  const seen = new Set(item.en.map(enKey));
  const picked: string[] = [];
  const wrong = wrongAnswerItems(item, items);
  const topic = topicId === 'mixed' ? item.topicIds[0] : topicId;
  const tiers = [wrong.filter((o) => o.topicIds.includes(topic)), wrong.filter((o) => o.topicIds.some((t) => item.topicIds.includes(t))), wrong];
  for (const tier of tiers) {
    for (const o of tier) {
      if (picked.length === DISTRACTORS) break;
      const en = o.en[0];
      if (seen.has(enKey(en)) || meaningMatch(en, item).ok) continue;
      seen.add(enKey(en));
      picked.push(en);
    }
  }
  if (picked.length < DISTRACTORS) {
    throw new Error(`readOptions: only ${picked.length} wrong meaning(s) for "${item.pt}" (${item.id}); ${DISTRACTORS} are needed`);
  }
  const at = hash(`${item.id}|${sentenceId}`) % (DISTRACTORS + 1);
  return [...picked.slice(0, at), right, ...picked.slice(at)].map(blankless);
}

/**
 * The hint after a first wrong meaning: the first letter of the item's first gloss, skipping a
 * leading the/a/an/to (every noun gloss starts "the", every verb gloss "to") unless that is all
 * the gloss is.
 */
export function firstLetterHint(item: Item): string {
  const words = item.en[0].trim().split(/\s+/);
  const rest = words.length > 1 && /^(the|a|an|to)$/i.test(words[0]) ? words.slice(1).join(' ') : words.join(' ');
  const letter = fold(rest).match(/[\p{L}\p{N}]/u)?.[0];
  if (letter === undefined) throw new Error(`firstLetterHint: "${item.id}" has no letter in its gloss "${item.en[0]}"`);
  return `Hint: it starts with "${letter}".`;
}
