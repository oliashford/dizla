import type { SQLiteDatabase } from 'expo-sqlite';

import { answeredSince, deleteKv, getKv, KV_ROUND, setKv } from '../db/learner';
import { ACTIVITIES, activityInfo, type Activity } from '../learn/activities';
import { resumeRound } from '../learn/round';
import type { Item } from '../learn/types';

/**
 * The round in progress, saved in kv `round` (Ruling 20). It holds only what was dealt and when:
 * which cards are answered comes from attempt rows at or after `startedAt`, never from a counter
 * written separately, so a card is counted once however the app was left or killed.
 */
export type Round = {
  activity: Activity;
  /** A topic id, or 'mixed'. */
  topicId: string;
  /** The cards, in play order. */
  itemIds: string[];
  /** ms since epoch; attempts at or after it belong to this round. */
  startedAt: number;
};

export type ResumedRound = {
  round: Round;
  /** Playable cards still to play, in order. */
  remaining: string[];
  /** Cards of the round that this version's packs don't have (skipped, reported). */
  unknown: string[];
  /** Playable cards answered so far, of `total` playable cards ("8 of 10"). */
  answered: number;
  total: number;
};

/** loadRound's result: the round to offer (or none), and a note to show when cards were skipped or the round dropped. */
export type LoadedRound = { resumed: ResumedRound | null; note: string | null };

function skippedText(ids: string[]): string {
  return `${ids.length} ${ids.length === 1 ? 'card' : 'cards'} of the saved round ${ids.length === 1 ? 'is' : 'are'} not in this version of dizla: ${ids.join(', ')}`;
}

/** Throws, naming the problem, unless `value` is a well-formed Round. */
function checkRound(value: unknown): Round {
  if (typeof value !== 'object' || value === null) throw new Error('not an object');
  const r = value as Record<string, unknown>;
  if (!ACTIVITIES.some((a) => a.id === r.activity)) throw new Error(`activity must be listen/speak/vocab, got ${JSON.stringify(r.activity)}`);
  if (typeof r.topicId !== 'string' || r.topicId === '') throw new Error('topicId must be a non-empty string');
  if (!Array.isArray(r.itemIds) || !r.itemIds.every((id) => typeof id === 'string' && id !== '')) {
    throw new Error('itemIds must be a list of item ids');
  }
  if (r.itemIds.length === 0) throw new Error('a round with no cards');
  if (new Set(r.itemIds).size !== r.itemIds.length) throw new Error('an item appears twice in the round');
  if (typeof r.startedAt !== 'number' || !Number.isFinite(r.startedAt)) throw new Error('startedAt must be a time in ms');
  return { activity: r.activity as Activity, topicId: r.topicId, itemIds: [...r.itemIds] as string[], startedAt: r.startedAt };
}

/** Saves a newly dealt round, replacing any saved one. Task 8+ call this before the first card. */
export async function startRound(db: SQLiteDatabase, round: Round): Promise<void> {
  let checked: Round;
  try {
    checked = checkRound(round);
  } catch (e) {
    throw new Error(`startRound: ${e instanceof Error ? e.message : String(e)}`);
  }
  await setKv(db, KV_ROUND, JSON.stringify(checked));
}

/**
 * The saved round and its playable cards still to play, in order; resumed is null if none is
 * saved. A round with nothing playable remaining is cleared. Cards whose ids `items` lacks are
 * skipped and reported (note + console.warn), never silently dropped; if they were all that was
 * left, the round is cleared and the note says so. An unreadable saved round throws (it is left
 * in place, not silently dropped; clearRound discards it).
 */
export async function loadRound(db: SQLiteDatabase, items: readonly Item[]): Promise<LoadedRound> {
  const json = await getKv(db, KV_ROUND);
  if (json === null) return { resumed: null, note: null };
  let round: Round;
  try {
    round = checkRound(JSON.parse(json));
  } catch (e) {
    throw new Error(`The saved round in learner.db is unreadable (${e instanceof Error ? e.message : String(e)})`);
  }
  const known = new Set(items.map((i) => i.id));
  const unknown = round.itemIds.filter((id) => !known.has(id));
  const answered = new Set<string>();
  for (const skill of activityInfo(round.activity).skills) {
    for (const id of await answeredSince(db, skill, round.itemIds, round.startedAt)) answered.add(id);
  }
  const remaining = resumeRound(round, answered).filter((id) => known.has(id));
  if (unknown.length > 0) console.warn(`[dizla] ${skippedText(unknown)}`);
  if (remaining.length === 0) {
    await clearRound(db);
    return { resumed: null, note: unknown.length > 0 ? `The saved round was cleared: ${skippedText(unknown)}.` : null };
  }
  const total = round.itemIds.length - unknown.length;
  return {
    resumed: { round, remaining, unknown, answered: total - remaining.length, total },
    note: unknown.length > 0 ? `${skippedText(unknown)}. They are skipped.` : null,
  };
}

/** Forgets the saved round (a finished round, or one the learner abandoned). */
export async function clearRound(db: SQLiteDatabase): Promise<void> {
  await deleteKv(db, KV_ROUND);
}
