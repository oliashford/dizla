import { SENTENCES, type Sentence } from '../content/packs';
import { fold } from './search';
import type { Item } from './types';

/** Wrong options shown beside the right one (4 in all). */
const DISTRACTORS = 3;

/** English compared for sameness: folded, punctuation and spacing ignored ("Same." = "same"). */
const enKey = (en: string) => fold(en).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A small stable hash, so a sentence's options come in the same order every time. */
function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * Hear step 1's four meanings for `target` (ruling 2): its English, and 3 English texts of other
 * sentences that don't teach `item`, taken in pack order from the round's topic (`topicId`;
 * 'mixed' uses the target's own topic), then the target's own pack, then any pack. No English text
 * twice, and never the target's. The right one's place depends on the sentence id (stable on
 * re-render and resume). Throws when the content has too few.
 */
export function meaningOptions(target: Sentence, item: Item, topicId: string, sentences: readonly Sentence[] = SENTENCES): string[] {
  const seen = new Set([enKey(target.en)]);
  const picked: string[] = [];
  const usable = (s: Sentence) => s.id !== target.id && !s.teaches.includes(item.id);
  const topic = topicId === 'mixed' ? target.topicId : topicId;
  const tiers = [sentences.filter((s) => s.topicId === topic), sentences.filter((s) => s.topicId === target.topicId), sentences];
  for (const tier of tiers) {
    for (const s of tier) {
      if (picked.length === DISTRACTORS) break;
      if (!usable(s) || seen.has(enKey(s.en))) continue;
      seen.add(enKey(s.en));
      picked.push(s.en);
    }
  }
  if (picked.length < DISTRACTORS) {
    throw new Error(`meaningOptions: only ${picked.length} distractor(s) for "${target.pt}" (${item.id}); ${DISTRACTORS} are needed`);
  }
  const at = hash(target.id) % (DISTRACTORS + 1);
  return [...picked.slice(0, at), target.en, ...picked.slice(at)];
}
