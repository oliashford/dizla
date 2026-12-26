import { practisable } from '../content/packs';
import { topicItems } from './topics';
import type { Item, ItemStates, Level, Skill } from './types';

export type PickRoundOptions = {
  skill: Skill;
  /** A topic id, or 'mixed' for a round over Mine. */
  topicId: string | 'mixed';
  /** Every known item, in pack order. */
  items: Item[];
  states: Map<string, ItemStates>;
  /** Ids of items the learner has met. */
  mine: Set<string>;
  now: number;
  size: number;
  /**
   * Topic rounds only (Speak, Ruling 50): when nothing is due or new, fill with the topic's items
   * at a level ≤ this in `skill`, lowest level first, then earliest due, then pack order.
   */
  fillUpTo?: Level;
  /** When given, only items passing it are dealt (topic, mixed and fill alike). */
  eligible?: (item: Item) => boolean;
};

/**
 * The cards of a new round, up to `size`. Frames are never dealt (`practisable`).
 * - Topic round: the topic's items due in `skill` (earliest due first), then the topic's
 *   items that are new in `skill` (no state yet for this skill), in pack order. An item met
 *   in another skill is new here, so every skill can reach every topic item.
 * - Mixed round: only items in Mine. Due in `skill` first (earliest due first), then the rest
 *   by level in `skill`, lowest first (no state = level 0; ties: earliest due, then pack order).
 * - Topic fill (`fillUpTo`): see PickRoundOptions.
 * - `eligible`: items failing it are left out before any of the above, so an ineligible due or
 *   new item doesn't hold back the fill.
 * Returns [] when nothing qualifies.
 */
export function pickRound(opts: PickRoundOptions): Item[] {
  const { skill, topicId, items, states, mine, now, size, fillUpTo, eligible } = opts;
  if (!Number.isInteger(size) || size < 0) throw new Error(`pickRound: size must be a non-negative integer, got ${size}`);
  const stateOf = (item: Item) => states.get(item.id)?.[skill];
  const isDue = (item: Item) => {
    const s = stateOf(item);
    return s !== undefined && s.due <= now;
  };
  const byDue = (a: Item, b: Item) => stateOf(a)!.due - stateOf(b)!.due;
  const dealable = (item: Item) => practisable(item) && (eligible === undefined || eligible(item));

  if (topicId === 'mixed') {
    const pool = items.filter((i) => mine.has(i.id) && dealable(i));
    const due = pool.filter(isDue).sort(byDue);
    const rest = pool
      .filter((i) => !isDue(i))
      .map((item, index) => ({ item, index, level: stateOf(item)?.level ?? 0, due: stateOf(item)?.due ?? 0 }))
      .sort((a, b) => a.level - b.level || a.due - b.due || a.index - b.index)
      .map((r) => r.item);
    return [...due, ...rest].slice(0, size);
  }

  const pool = topicItems(items, topicId).filter(dealable);
  const due = pool.filter(isDue).sort(byDue);
  const fresh = pool.filter((i) => stateOf(i) === undefined);
  if (due.length > 0 || fresh.length > 0 || fillUpTo === undefined) return [...due, ...fresh].slice(0, size);
  return pool
    .map((item, index) => ({ item, index, s: stateOf(item)! }))
    .filter(({ s }) => s.level <= fillUpTo)
    .sort((a, b) => a.s.level - b.s.level || a.s.due - b.s.due || a.index - b.index)
    .map((r) => r.item)
    .slice(0, size);
}

export type SavedRound = { skill: Skill; topicId: string; itemIds: string[] };

/** The ids still to play in a saved round: its cards minus those already answered, in order. */
export function resumeRound(saved: Pick<SavedRound, 'itemIds'>, answeredIds: Set<string>): string[] {
  return saved.itemIds.filter((id) => !answeredIds.has(id));
}
