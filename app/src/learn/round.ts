import type { Item, ItemStates, Skill } from './types';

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
};

/**
 * The cards of a new round, up to `size`.
 * - Topic round: the topic's items due in `skill` (earliest due first), then the topic's
 *   items that are new in `skill` (no state yet for this skill), in pack order. An item met
 *   in another skill is new here, so every skill can reach every topic item.
 * - Mixed round: only items in Mine. Due in `skill` first (earliest due first), then the rest
 *   by level in `skill`, lowest first (no state = level 0; ties: earliest due, then pack order).
 * Returns [] when nothing qualifies.
 */
export function pickRound(opts: PickRoundOptions): Item[] {
  const { skill, topicId, items, states, mine, now, size } = opts;
  if (!Number.isInteger(size) || size < 0) throw new Error(`pickRound: size must be a non-negative integer, got ${size}`);
  const stateOf = (item: Item) => states.get(item.id)?.[skill];
  const isDue = (item: Item) => {
    const s = stateOf(item);
    return s !== undefined && s.due <= now;
  };
  const byDue = (a: Item, b: Item) => stateOf(a)!.due - stateOf(b)!.due;

  if (topicId === 'mixed') {
    const pool = items.filter((i) => mine.has(i.id));
    const due = pool.filter(isDue).sort(byDue);
    const rest = pool
      .filter((i) => !isDue(i))
      .map((item, index) => ({ item, index, level: stateOf(item)?.level ?? 0, due: stateOf(item)?.due ?? 0 }))
      .sort((a, b) => a.level - b.level || a.due - b.due || a.index - b.index)
      .map((r) => r.item);
    return [...due, ...rest].slice(0, size);
  }

  const pool = items.filter((i) => i.topicIds.includes(topicId));
  const due = pool.filter(isDue).sort(byDue);
  const fresh = pool.filter((i) => stateOf(i) === undefined);
  return [...due, ...fresh].slice(0, size);
}

export type SavedRound = { skill: Skill; topicId: string; itemIds: string[] };

/** The ids still to play in a saved round: its cards minus those already answered, in order. */
export function resumeRound(saved: Pick<SavedRound, 'itemIds'>, answeredIds: Set<string>): string[] {
  return saved.itemIds.filter((id) => !answeredIds.has(id));
}
