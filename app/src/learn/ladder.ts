import { sentencesFor, type Sentence } from '../content/packs';
import type { History } from '../db/learner';
import type { Item, SkillState } from './types';

/** A card's rung on the ladder, per skill: Meet (0), options (1), recall (2), use (3). */
export type Step = 0 | 1 | 2 | 3;

/** Correct, unhelped answers in a skill before its options stop showing (design call 2). */
const OPTIONS_UNTIL_CORRECT = 2;
/** Local days with a correct recall before the card moves to use. */
const USE_AFTER_RECALL_DAYS = 2;

/**
 * Which step an item is on in a skill, from its stored state there and its History there.
 * - 0 (Meet): never answered in the skill.
 * - 1 (options): fewer than 2 correct, unhelped answers. A miss never brings options back,
 *   since `correct` only grows.
 * - 3 (use): correct sentence recalls (step 2) on 2 or more local days.
 * - 2 (recall): otherwise.
 */
export function ladderStep(state: SkillState | undefined, h: History | undefined): Step {
  if (state === undefined && (h === undefined || h.attempts === 0)) return 0;
  const correct = h?.correct ?? 0;
  if (correct < OPTIONS_UNTIL_CORRECT) return 1;
  if ((h?.recallDays ?? 0) >= USE_AFTER_RECALL_DAYS) return 3;
  return 2;
}

/**
 * The sentence that carries `item` at `step`, or null only when the item has no sentence.
 * "Unmet" = `teaches` items not in Mine, the card's own item not counted. Ranked by (ruling P9):
 * 1. unmet beyond the first (max(0, unmet − 1)): known items plus at most one new one first;
 * 2. band: short at steps 0–2, long at step 3 (the other band as a fallback);
 * 3. unmet; 4. not `last` (the sentence used last time); 5. the order of `sentences` (pack order
 *    by default).
 */
export function pickSentence(
  item: Item,
  step: Step,
  mine: Set<string>,
  last: string | null,
  sentences: Sentence[] = sentencesFor(item.id),
): Sentence | null {
  const preferred = step === 3 ? 'long' : 'short';
  const unmet = (s: Sentence) => s.teaches.filter((id) => id !== item.id && !mine.has(id)).length;
  const ranked = sentences
    .map((s, index) => {
      const u = unmet(s);
      return { s, index, extra: Math.max(0, u - 1), band: s.band === preferred ? 0 : 1, unmet: u, repeat: s.id === last ? 1 : 0 };
    })
    .sort((a, b) => a.extra - b.extra || a.band - b.band || a.unmet - b.unmet || a.repeat - b.repeat || a.index - b.index);
  return ranked[0]?.s ?? null;
}

/**
 * Say's sentence for `item` at `step` (ruling P18). At step 3 it picks a sentence with a `change`
 * first: of the item's sentences that have one and at most 1 unmet item (as pickSentence counts
 * them), pickSentence's choice. With none, and at steps 0–2, pickSentence's normal choice. Hear and
 * Read use pickSentence.
 */
export function pickSaySentence(
  item: Item,
  step: Step,
  mine: Set<string>,
  last: string | null,
  sentences: Sentence[] = sentencesFor(item.id),
): Sentence | null {
  if (step === 3) {
    const unmet = (s: Sentence) => s.teaches.filter((id) => id !== item.id && !mine.has(id)).length;
    const changes = sentences.filter((s) => s.change !== undefined && unmet(s) <= 1);
    if (changes.length > 0) return pickSentence(item, step, mine, last, changes);
  }
  return pickSentence(item, step, mine, last, sentences);
}
