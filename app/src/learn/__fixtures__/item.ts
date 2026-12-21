import type { Item } from '../types';

/** Build a test item; defaults to a bare masculine noun in one topic. */
export function item(over: Partial<Item> & Pick<Item, 'id' | 'pt'>): Item {
  return { en: ['x'], kind: 'word', pos: 'noun', gender: 'm', topicIds: ['t'], ...over };
}
