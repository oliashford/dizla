import type { SQLiteDatabase } from 'expo-sqlite';

import { getMine, getStates } from '../db/learner';
import type { Item } from '../learn/types';

/**
 * Startup integrity check (Ruling 19): item ids in Mine or in the skill table that match no pack
 * item in this version (e.g. a pack word was renamed). Sorted, each once. Reported, never deleted:
 * the data may resolve again once the pack is fixed.
 */
export async function findOrphans(db: SQLiteDatabase, items: readonly Item[]): Promise<string[]> {
  const known = new Set(items.map((i) => i.id));
  const [mine, states] = await Promise.all([getMine(db), getStates(db)]);
  const ids = new Set([...mine, ...states.keys()]);
  return [...ids].filter((id) => !known.has(id)).sort();
}

/** What Home shows when findOrphans finds any. */
export function orphanNotice(orphans: readonly string[]): string {
  const n = orphans.length;
  return `Learning data for ${n} ${n === 1 ? 'item' : 'items'} isn't in this version of dizla: ${orphans.join(', ')}. It's kept, not deleted. Tell Oli.`;
}

let warned = '';

/** console.warn the orphans once per distinct set (Home runs the check on every visit). */
export function warnOrphans(orphans: readonly string[]): void {
  const key = orphans.join(',');
  if (orphans.length === 0 || key === warned) return;
  warned = key;
  console.warn(`[dizla] learner data for item ids not in this version's packs: ${orphans.join(', ')}`);
}
