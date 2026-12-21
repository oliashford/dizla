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
    return { ...base, id: `${pack.id}:${slug(p.pt)}`, kind: 'phrase', pos: 'other', gender: null };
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
  return { ...base, id: `${pack.id}:${slug(p.pt)}`, kind: 'word', pos, gender };
}

/**
 * Pack items -> Items (Rulings 1 and 11).
 * - `pt` exactly as written; `en` = [pack gloss].
 * - Nouns: gender from the written article. Other words: gender null. Phrases: pos 'other', gender null.
 * - Ids are `<topic>:<folded pt slug>`, stable across launches (learner data keys on them).
 * - The same folded pt + pos in several packs is one Item: its id comes from the first pack in
 *   `packs` order, it lists every topic, and distinct glosses are appended (so add new packs at
 *   the end of PACKS to keep existing ids stable).
 * Throws on malformed items and on two different items mapping to one id.
 */
export function itemsFromPacks(packs: Pack[]): Item[] {
  const byKey = new Map<string, Item>();
  const ids = new Set<string>();
  for (const pack of packs) {
    for (const p of pack.items) {
      const item = toItem(pack, p);
      const key = `${fold(item.pt)}|${item.pos}`;
      const existing = byKey.get(key);
      if (existing) {
        if (!existing.topicIds.includes(pack.id)) existing.topicIds.push(pack.id);
        if (!existing.en.includes(item.en[0])) existing.en.push(item.en[0]);
        continue;
      }
      if (ids.has(item.id)) throw new Error(`pack "${pack.id}" item "${p.pt}": id ${item.id} is already used by another item`);
      ids.add(item.id);
      byKey.set(key, item);
    }
  }
  return [...byKey.values()];
}

/** Shipped packs, in Topics order. Append new packs at the end (see itemsFromPacks). */
export const PACKS: Pack[] = [restaurant, football, butcher, travel];

export const TOPICS: Topic[] = PACKS.map(({ id, name }) => ({ id, name }));

export const ITEMS: Item[] = itemsFromPacks(PACKS);
