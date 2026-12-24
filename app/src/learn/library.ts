import { fold, searchItems } from './search';
import { SKILLS, type Item, type ItemStates, type Pos } from './types';

/** Library chip: All, or one part of speech (phrases are pos 'other'). */
export type PosFilter = 'all' | Pos;

export const POS_FILTERS: readonly { id: PosFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'noun', label: 'Noun' },
  { id: 'verb', label: 'Verb' },
  { id: 'adj', label: 'Adj' },
  { id: 'other', label: 'Other' },
];

export type LibraryFilter = { pos: PosFilter; topicId: string | null; query: string };

/**
 * The items in Mine, in `items` order, plus the Mine ids that match no item (learner data
 * that this version's packs no longer contain; the caller must show them, not drop them).
 */
export function resolveMine(items: Item[], mine: Set<string>): { items: Item[]; unknown: string[] } {
  const known = items.filter((i) => mine.has(i.id));
  const ids = new Set(known.map((i) => i.id));
  return { items: known, unknown: [...mine].filter((id) => !ids.has(id)).sort() };
}

const LEADING_ARTICLE = /^(o|a|os|as|um|uma|uns|umas) /;

/** Alphabetical key: folded pt without its article ('o comboio' sorts under c). */
function sortKey(item: Item): string {
  return fold(item.pt).replace(LEADING_ARTICLE, '');
}

/**
 * The Library list: the chip and topic filters, then the search (accent-free, English or
 * Portuguese, in search rank order). With a blank query: alphabetical, ignoring the article.
 */
export function filterLibrary(items: Item[], f: LibraryFilter): Item[] {
  const kept = items.filter(
    (i) => (f.pos === 'all' || i.pos === f.pos) && (f.topicId === null || i.topicIds.includes(f.topicId)),
  );
  if (f.query.trim() !== '') return searchItems(kept, f.query);
  return [...kept].sort((a, b) => {
    const ka = sortKey(a);
    const kb = sortKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

/**
 * The Library row's quiet ● marker (Ruling 23): any skill WITH a recorded state at level 1 or 0.
 * Skills never practised don't count, so a freshly met word carries no marker.
 */
export function isWeak(states: ItemStates | undefined): boolean {
  return SKILLS.some((s) => {
    const st = states?.[s];
    return st !== undefined && st.level <= 1;
  });
}

/** 'in topic: Travel' / 'in topics: A · B' (Topics order). Throws on an unknown topic id. */
export function topicsLine(topicIds: string[], topics: readonly { id: string; name: string }[]): string {
  for (const id of topicIds) {
    if (!topics.some((t) => t.id === id)) throw new Error(`unknown topic id "${id}"`);
  }
  const names = topics.filter((t) => topicIds.includes(t.id)).map((t) => t.name);
  return `${names.length === 1 ? 'in topic' : 'in topics'}: ${names.join(' · ')}`;
}
