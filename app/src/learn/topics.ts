import type { Item } from './types';

/** A topic's items, in pack order. */
export function topicItems(items: readonly Item[], topicId: string): Item[] {
  return items.filter((i) => i.topicIds.includes(topicId));
}

/** How many of `items` are in Mine. */
export function metCount(items: readonly Item[], mine: Set<string>): number {
  return items.filter((i) => mine.has(i.id)).length;
}
