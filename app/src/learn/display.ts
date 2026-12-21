import type { Item } from './types';

/** Portuguese articles a pack writer may put in front of a noun. */
const ARTICLE = /^(o|a|os|as|um|uma|uns|umas) /i;

const ARTICLE_FOR = { m: 'o', f: 'a', mf: 'o/a' } as const;

/**
 * The Portuguese as shown on screen.
 * - A noun with known gender and no written article gets `o `, `a ` or `o/a ` (mf).
 * - Text that already starts with an article (pack items) is shown as written.
 * - Verbs (infinitive), adjectives, phrases and nouns of unknown gender: as is.
 */
export function displayPt(item: Item): string {
  if (item.kind !== 'word' || item.pos !== 'noun' || item.gender === null) return item.pt;
  if (ARTICLE.test(item.pt)) return item.pt;
  return `${ARTICLE_FOR[item.gender]} ${item.pt}`;
}

/** English meanings joined with ` · ` (items carry at most 3 display senses). */
export function displayEn(item: Item): string {
  return item.en.join(' · ');
}

/** What TTS reads: the displayed Portuguese, but never the written-out "o/a" of an mf noun. */
export function spokenPt(item: Item): string {
  const shown = displayPt(item);
  return shown.startsWith('o/a ') ? item.pt : shown;
}
