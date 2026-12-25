import { practisable } from '../content/packs';
import { grade } from './schedule';
import { topicItems } from './topics';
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
 * The direction of card `index` in a Vocab round saved before per-card skills (Ruling 34 keeps
 * such rounds loadable): alternating by index, starting PT→EN. New rounds store each card's skill.
 */
export function vocabDirection(index: number): VocabDirection {
  if (!Number.isInteger(index) || index < 0) throw new Error(`vocabDirection: index must be a non-negative integer, got ${index}`);
  return index % 2 === 0 ? 'pt-en' : 'en-pt';
}

/** PT→EN grades understanding; EN→PT grades saying. */
export function vocabSkill(direction: VocabDirection): Skill {
  return direction === 'pt-en' ? 'understand' : 'say';
}

/** The direction a card is shown in, from the skill it grades. */
export function vocabDirectionOf(skill: Skill): VocabDirection {
  if (skill === 'understand') return 'pt-en';
  if (skill === 'say') return 'en-pt';
  throw new Error(`Vocab does not grade "${skill}"`);
}

/**
 * The skill a Vocab answer updates and its new state. PT→EN: `understand`, uncapped.
 * EN→PT: `say`, capped at VOCAB_SAY_CAP; Knew it above the cap leaves `say` unchanged (Ruling 50). Vocab captures no mistake of its own, so a mistake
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
  // Ruling 50: Knew it can't vouch for a say level only Speak could reach, so it changes nothing
  // there (no due push that would hide the item from Speak). Not yet still resets: a self-admitted miss is real.
  if (skill === 'say' && correct && before !== undefined && before.level > VOCAB_SAY_CAP) return { skill, state: { ...before } };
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

/** A Vocab card: an item and the one skill it grades (so its direction), fixed when dealt. */
export type VocabCard = { item: Item; skill: Skill };

/**
 * The cards of a new Vocab round, up to `size` (Ruling 34). Pool: the topic's items, or Mine for
 * 'mixed'; never a frame (`practisable`). An item is eligible in a skill only if it is due there or new there (no state yet), so
 * a known skill is never graded before it is due.
 * - Items with a due skill come first (earliest due first), then items new in a skill, in pack order.
 *   Each item is dealt at most once.
 * - Skill per card: due beats new (Ruling 34b). Both due: the more overdue. Both new: the one
 *   that keeps directions alternating with the previous card, starting PT→EN.
 * Returns [] when nothing qualifies.
 */
export function pickVocabRound(opts: PickVocabRoundOptions): VocabCard[] {
  const { topicId, items, states, mine, now, size } = opts;
  if (!Number.isInteger(size) || size < 0) throw new Error(`pickVocabRound: size must be a non-negative integer, got ${size}`);
  const pool = (topicId === 'mixed' ? items.filter((i) => mine.has(i.id)) : topicItems(items, topicId)).filter(practisable);

  type Candidate = { item: Item; due: { skill: Skill; at: number }[]; fresh: Skill[] };
  const candidates: Candidate[] = [];
  for (const item of pool) {
    const c: Candidate = { item, due: [], fresh: [] };
    for (const skill of VOCAB_SKILLS) {
      const s = states.get(item.id)?.[skill];
      if (s === undefined) c.fresh.push(skill);
      else if (s.due <= now) c.due.push({ skill, at: s.due });
    }
    if (c.due.length > 0 || c.fresh.length > 0) candidates.push(c);
  }
  const firstDue = (c: Candidate) => Math.min(...c.due.map((d) => d.at));
  const due = candidates.filter((c) => c.due.length > 0).sort((a, b) => firstDue(a) - firstDue(b));
  const fresh = candidates.filter((c) => c.due.length === 0);

  const cards: VocabCard[] = [];
  let previous: Skill = 'say'; // so the first free choice is understand (PT→EN)
  for (const c of [...due, ...fresh].slice(0, size)) {
    let skill: Skill;
    if (c.due.length === 2) skill = c.due[0].at <= c.due[1].at ? c.due[0].skill : c.due[1].skill;
    else if (c.due.length === 1) skill = c.due[0].skill; // due beats new (Ruling 34b)
    else {
      const alternate: Skill = previous === 'understand' ? 'say' : 'understand';
      skill = c.fresh.includes(alternate) ? alternate : c.fresh[0];
    }
    cards.push({ item: c.item, skill });
    previous = skill;
  }
  return cards;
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

/**
 * How many cards of the round were last answered "helped" (Ruling 43: right only with the word
 * shown), by each card's latest answer as in tallyRound. They are not among tallyRound's known.
 */
export function helpedInRound(itemIds: readonly string[], answers: readonly { itemId: string; correct: boolean; helped?: boolean }[]): number {
  const inRound = new Set(itemIds);
  const latest = new Map<string, boolean>();
  for (const a of answers) if (inRound.has(a.itemId)) latest.set(a.itemId, a.helped === true);
  return [...latest.values()].filter(Boolean).length;
}
