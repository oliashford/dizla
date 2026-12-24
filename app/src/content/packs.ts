import { fold } from '../learn/search';
import type { Gender, Item, Pos } from '../learn/types';

import butcher from '../../../app-content/topics/butcher.json';
import football from '../../../app-content/topics/football.json';
import restaurant from '../../../app-content/topics/restaurant.json';
import travel from '../../../app-content/topics/travel.json';

/** A topic pack as written in app-content/topics/*.json. */
export type PackItem = { pt: string; en: string; kind: string; pos?: string };
export type Pack = { id: string; name: string; items: PackItem[] };

export type Topic = { id: string; name: string };

/** Written article -> gender (Ruling 11: the pack's article is the gender source for pack nouns). */
const ARTICLE_GENDER: Record<string, Exclude<Gender, null>> = { o: 'm', os: 'm', um: 'm', a: 'f', as: 'f', uma: 'f' };

const WORD_POS: readonly Pos[] = ['noun', 'verb', 'adj', 'other'];

/** 'a conta, por favor' -> 'a-conta-por-favor' (folded, punctuation and spaces -> '-'). */
function slug(pt: string): string {
  return fold(pt).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function toItem(pack: Pack, p: PackItem): Item {
  const where = `pack "${pack.id}" item "${p.pt}"`;
  if (typeof p.pt !== 'string' || p.pt.trim() === '' || typeof p.en !== 'string' || p.en.trim() === '') {
    throw new Error(`${where}: pt and en must be non-empty strings`);
  }
  const base = { pt: p.pt, en: [p.en.trim()], topicIds: [pack.id] };
  if (p.kind === 'phrase') {
    return { ...base, id: slug(p.pt), kind: 'phrase', pos: 'other', gender: null };
  }
  if (p.kind !== 'word') throw new Error(`${where}: kind must be "word" or "phrase", got ${JSON.stringify(p.kind)}`);
  if (!WORD_POS.includes(p.pos as Pos)) {
    throw new Error(`${where}: a word needs pos noun/verb/adj/other, got ${JSON.stringify(p.pos)}`);
  }
  const pos = p.pos as Pos;
  let gender: Gender = null;
  if (pos === 'noun') {
    const article = p.pt.split(' ')[0].toLowerCase();
    gender = ARTICLE_GENDER[article];
    if (gender === undefined) {
      throw new Error(`${where}: a pack noun must start with its article (o/a/os/as/um/uma)`);
    }
  }
  return { ...base, id: slug(p.pt), kind: 'word', pos, gender };
}

/** Most English meanings an item keeps (display shows up to 3). */
const MAX_EN = 3;

/**
 * Pack items -> Items (Rulings 1, 11 and 19).
 * - `pt` exactly as written; `en` = [pack gloss].
 * - Nouns: gender from the written article. Other words: gender null. Phrases: pos 'other', gender null.
 * - Id = slug of the folded pt ('a conta, por favor' -> 'a-conta-por-favor'): stable across
 *   launches and pack order (learner data keys on it).
 * - The same folded pt in several packs is one Item listing every topic, with distinct glosses
 *   appended up to 3. If its kind or pos differs between packs, that's an authoring error: throws.
 * Throws on malformed items and on two different pts mapping to one id.
 */
export function itemsFromPacks(packs: Pack[]): Item[] {
  const byKey = new Map<string, { item: Item; packId: string }>();
  const ids = new Map<string, string>();
  for (const pack of packs) {
    for (const p of pack.items) {
      const item = toItem(pack, p);
      const key = fold(item.pt);
      const seen = byKey.get(key);
      if (seen) {
        const first = seen.item;
        if (first.kind !== item.kind || first.pos !== item.pos) {
          throw new Error(
            `"${p.pt}" is a ${item.kind}/${item.pos} in pack "${pack.id}" but a ${first.kind}/${first.pos} in pack "${seen.packId}"`,
          );
        }
        if (!first.topicIds.includes(pack.id)) first.topicIds.push(pack.id);
        if (!first.en.includes(item.en[0]) && first.en.length < MAX_EN) first.en.push(item.en[0]);
        continue;
      }
      const clash = ids.get(item.id);
      if (clash !== undefined) {
        throw new Error(`pack "${pack.id}" item "${p.pt}": id ${item.id} is already used by "${clash}"`);
      }
      ids.set(item.id, p.pt);
      byKey.set(key, { item, packId: pack.id });
    }
  }
  return [...byKey.values()].map((v) => v.item);
}

/** Shipped packs, in Topics order. */
export const PACKS: Pack[] = [restaurant, football, butcher, travel];

export const TOPICS: Topic[] = PACKS.map(({ id, name }) => ({ id, name }));

export const ITEMS: Item[] = itemsFromPacks(PACKS);
