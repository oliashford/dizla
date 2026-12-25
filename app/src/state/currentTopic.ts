import type { SQLiteDatabase } from 'expo-sqlite';

import { resolveTopicId, TOPICS } from '../content/packs';
import { getKv, KV_CURRENT_TOPIC, setKv } from '../db/learner';

/**
 * The one current topic, shared app-wide (spec): a topic id or 'mixed'. Picking a chip in
 * Activities and opening a topic in Topics both set it; it is kept in kv, so it survives launches.
 */
export type CurrentTopic = string;

const isKnown = (id: string) => id === 'mixed' || TOPICS.some((t) => t.id === id);

/**
 * The saved current topic. Unset -> the first topic. An old topic id -> its new topic
 * (resolveTopicId). A topic this version lacks -> the first topic, with a warning.
 */
export async function getCurrentTopic(db: SQLiteDatabase): Promise<CurrentTopic> {
  const saved = await getKv(db, KV_CURRENT_TOPIC);
  if (saved === null) return TOPICS[0].id;
  const id = resolveTopicId(saved);
  if (!isKnown(id)) {
    console.warn(`[dizla] saved current topic "${saved}" is not in this version; showing "${TOPICS[0].id}" instead`);
    return TOPICS[0].id;
  }
  return id;
}

export async function setCurrentTopic(db: SQLiteDatabase, id: CurrentTopic): Promise<void> {
  if (!isKnown(id)) throw new Error(`setCurrentTopic: unknown topic "${id}"`);
  await setKv(db, KV_CURRENT_TOPIC, id);
}
