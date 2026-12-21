import type { Item } from './types';

/** NFD, strip combining marks, lowercase, trim: ' Pão ' -> 'pao'. Matches the dictionary build's fold. */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Folded text with punctuation turned into spaces, so word starts sit after a space. */
function words(s: string): string {
  return ' ' + fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Items whose Portuguese or any English meaning has a word starting with the query
 * (accents and case ignored; a multi-word query must match consecutive word starts).
 * Ranking: items whose pt or an en meaning starts with the query come first; within
 * a rank, shorter pt first; otherwise input order. A blank query returns [].
 */
export function searchItems(items: Item[], query: string): Item[] {
  const q = words(query);
  if (q.trim() === '') return [];
  const hits: { item: Item; rank: number; index: number }[] = [];
  items.forEach((item, index) => {
    const texts = [item.pt, ...item.en].map(words);
    if (!texts.some((t) => t.includes(q))) return;
    const rank = texts.some((t) => t.startsWith(q)) ? 0 : 1;
    hits.push({ item, rank, index });
  });
  hits.sort((a, b) => a.rank - b.rank || a.item.pt.length - b.item.pt.length || a.index - b.index);
  return hits.map((h) => h.item);
}
