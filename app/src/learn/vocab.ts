import { grade } from './schedule';
import type { Item, ItemStates, Level, Skill, SkillState } from './types';

/** PT→EN: see the Portuguese, recall the English. EN→PT: see the English, say the Portuguese. */
export type VocabDirection = 'pt-en' | 'en-pt';

/** The skills a Vocab card is graded in, one per direction. */
const VOCAB_SKILLS: readonly Skill[] = ['understand', 'say'];

/**
 * Self-graded speaking isn't verified, so Vocab raises `say` at most to this level; only Speak
 * can take it higher (and a level already above it is kept: Ruling 18).
 */
export const VOCAB_SAY_CAP: Level = 2;

/**
 * A card's direction, from its index in the round as dealt (the saved round's itemIds), so it
 * is the same after a resume (Ruling 28). Alternates, starting PT→EN.
 */
export function vocabDirection(index: number): VocabDirection {
  if (!Number.isInteger(index) || index < 0) throw new Error(`vocabDirection: index must be a non-negative integer, got ${index}`);
  return index % 2 === 0 ? 'pt-en' : 'en-pt';
}

/** PT→EN grades understanding; EN→PT grades saying. */
export function vocabSkill(direction: VocabDirection): Skill {
  return direction === 'pt-en' ? 'understand' : 'say';
}

/**
 * The skill a Vocab answer updates and its new state. PT→EN: `understand`, uncapped.
 * EN→PT: `say`, capped at VOCAB_SAY_CAP. Vocab captures no mistake of its own, so a mistake
 * another exercise recorded (`lastWrong`) is kept rather than wiped by a self-grade.
 */
export function gradeVocab(
  direction: VocabDirection,
  states: ItemStates | undefined,
  correct: boolean,
  now: number,
): { skill: Skill; state: SkillState } {
  const skill = vocabSkill(direction);
  const before = states?.[skill];
  const state = grade(before, correct, now, skill === 'say' ? VOCAB_SAY_CAP : 4);
  if (before?.lastWrong !== undefined) state.lastWrong = before.lastWrong;
  return { skill, state };
}

export type PickVocabRoundOptions = {
  /** A topic id, or 'mixed' for a round over Mine. */
  topicId: string;
  /** Every known item, in pack order. */
  items: Item[];
  states: Map<string, ItemStates>;
  mine: Set<string>;
  now: number;
  size: number;
};

/**
 * The cards of a new Vocab round, up to `size`. pickRound's rules, over both of Vocab's skills
 * (a card's direction comes from its place in the round, so either skill may be the one graded):
 * - Topic: the topic's items due in understand or say (earliest due first), then its items new
 *   in understand or say (no state there yet), in pack order.
 * - Mixed: only Mine. Due in either skill first (earliest first), then the rest by their lower
 *   level of the two (no state = 0), ties by earliest due, then pack order.
 * Returns [] when nothing qualifies.
 */
export function pickVocabRound(opts: PickVocabRoundOptions): Item[] {
  const { topicId, items, states, mine, now, size } = opts;
  if (!Number.isInteger(size) || size < 0) throw new Error(`pickVocabRound: size must be a non-negative integer, got ${size}`);
  const skillStates = (item: Item) => VOCAB_SKILLS.map((s) => states.get(item.id)?.[s]);
  /** The earliest due date among the item's due skills, or null if none is due. */
  const dueAt = (item: Item): number | null => {
    const due = skillStates(item)
      .filter((s): s is SkillState => s !== undefined && s.due <= now)
      .map((s) => s.due);
    return due.length === 0 ? null : Math.min(...due);
  };
  const dueFirst = (pool: Item[]) =>
    pool
      .map((item) => ({ item, at: dueAt(item) }))
      .filter((d): d is { item: Item; at: number } => d.at !== null)
      .sort((a, b) => a.at - b.at)
      .map((d) => d.item);

  if (topicId === 'mixed') {
    const pool = items.filter((i) => mine.has(i.id));
    const due = dueFirst(pool);
    const rest = pool
      .filter((i) => dueAt(i) === null)
      .map((item, index) => {
        const s = skillStates(item);
        return {
          item,
          index,
          level: Math.min(...s.map((x) => x?.level ?? 0)),
          due: Math.min(...s.map((x) => x?.due ?? 0)),
        };
      })
      .sort((a, b) => a.level - b.level || a.due - b.due || a.index - b.index)
      .map((r) => r.item);
    return [...due, ...rest].slice(0, size);
  }

  const pool = items.filter((i) => i.topicIds.includes(topicId));
  const due = dueFirst(pool);
  const fresh = pool.filter((i) => dueAt(i) === null && skillStates(i).some((s) => s === undefined));
  return [...due, ...fresh].slice(0, size);
}

/**
 * The end-of-round numbers, "Done: known of answered": cards of `itemIds` with an answer, and
 * those whose latest answer was Knew it. `answers` in the order given (oldest first); answers for
 * other items are ignored. Nothing is stored: it is read from the attempt rows (Ruling 20).
 */
export function tallyRound(
  itemIds: readonly string[],
  answers: readonly { itemId: string; correct: boolean }[],
): { known: number; answered: number } {
  const inRound = new Set(itemIds);
  const latest = new Map<string, boolean>();
  for (const a of answers) if (inRound.has(a.itemId)) latest.set(a.itemId, a.correct);
  return { known: [...latest.values()].filter(Boolean).length, answered: latest.size };
}
