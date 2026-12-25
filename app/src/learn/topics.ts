import { resolveTopicId } from '../content/packs';
import type { Item } from './types';

/** A topic's items, in pack order. An old topic id (TOPIC_ALIASES) gives its new topic's items. */
export function topicItems(items: readonly Item[], topicId: string): Item[] {
  const id = resolveTopicId(topicId);
  return items.filter((i) => i.topicIds.includes(id));
}

/** How many of `items` are in Mine. */
export function metCount(items: readonly Item[], mine: Set<string>): number {
  return items.filter((i) => mine.has(i.id)).length;
}
