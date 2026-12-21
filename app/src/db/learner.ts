import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { SKILLS, type ItemStates, type Level, type Skill, type SkillState } from '../learn/types';

/** The learner's own data, on the device only. */
const DB_NAME = 'learner.db';

/** kv keys. */
export const KV_CURRENT_TOPIC = 'currentTopic';
/** The current round, as JSON (written by state/round.ts). */
export const KV_ROUND = 'round';

/** learner.db's PRAGMA user_version. A backup must be at or below it to be restored. */
export const SCHEMA_VERSION = 1;

/** Every learner table and its columns: what a restored backup must have (src/data/backup.ts). */
export const LEARNER_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  mine: ['item_id', 'met_at'],
  skill: ['item_id', 'skill', 'level', 'due', 'last_wrong'],
  attempt: ['id', 'item_id', 'skill', 'at', 'correct', 'heard'],
  kv: ['key', 'value'],
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mine (
  item_id TEXT PRIMARY KEY NOT NULL,
  met_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS skill (
  item_id TEXT NOT NULL,
  skill TEXT NOT NULL CHECK (skill IN ('hear', 'say', 'understand')),
  level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 4),
  due INTEGER NOT NULL,
  last_wrong TEXT,
  PRIMARY KEY (item_id, skill)
);
CREATE TABLE IF NOT EXISTS attempt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  skill TEXT NOT NULL CHECK (skill IN ('hear', 'say', 'understand')),
  at INTEGER NOT NULL,
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  heard TEXT
);
CREATE INDEX IF NOT EXISTS attempt_item ON attempt (item_id, skill);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

/** Creates the tables if missing. Fails loudly on a database from a newer schema. */
export async function initLearner(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    throw new Error(`learner.db has schema version ${version}; this app knows up to ${SCHEMA_VERSION}`);
  }
  await db.execAsync(SCHEMA);
  if (version < SCHEMA_VERSION) await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}

let opening: Promise<SQLiteDatabase> | null = null;

/** Opens (and creates) learner.db. One shared connection; a failure is not cached. */
export function openLearner(): Promise<SQLiteDatabase> {
  if (opening === null) {
    opening = (async () => {
      const db = await openDatabaseAsync(DB_NAME);
      try {
        // busy_timeout: withExclusiveTransactionAsync writes on its own connection, so a read
        // on this one can briefly meet a lock; wait for it instead of failing at once.
        await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
        await initLearner(db);
      } catch (e) {
        await db.closeAsync().catch((c: unknown) =>
          console.warn(`[dizla] closing ${DB_NAME} failed: ${c instanceof Error ? c.message : String(c)}`),
        );
        throw e;
      }
      return db;
    })().catch((e: unknown) => {
      opening = null;
      throw new Error(`Could not open your learning data (${DB_NAME}): ${e instanceof Error ? e.message : String(e)}`);
    });
  }
  return opening;
}

/** Adds an item to Mine (first meeting only; later calls keep the first met_at). */
export async function markMet(db: SQLiteDatabase, itemId: string, now: number): Promise<void> {
  await db.runAsync('INSERT OR IGNORE INTO mine (item_id, met_at) VALUES (?, ?)', itemId, now);
}

/** Ids of every item in Mine. */
export async function getMine(db: SQLiteDatabase): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ item_id: string }>('SELECT item_id FROM mine');
  return new Set(rows.map((r) => r.item_id));
}

type SkillRow = { item_id: string; skill: string; level: number; due: number; last_wrong: string | null };

/** Every stored skill state, by item id. */
export async function getStates(db: SQLiteDatabase): Promise<Map<string, ItemStates>> {
  const rows = await db.getAllAsync<SkillRow>('SELECT item_id, skill, level, due, last_wrong FROM skill');
  const states = new Map<string, ItemStates>();
  for (const r of rows) {
    if (!SKILLS.includes(r.skill as Skill) || !Number.isInteger(r.level) || r.level < 0 || r.level > 4) {
      throw new Error(`learner.db skill row for ${r.item_id} is invalid: skill=${r.skill} level=${r.level}`);
    }
    const state: SkillState = { level: r.level as Level, due: r.due };
    if (r.last_wrong !== null) state.lastWrong = r.last_wrong;
    const entry = states.get(r.item_id) ?? {};
    entry[r.skill as Skill] = state;
    states.set(r.item_id, entry);
  }
  return states;
}

export type Attempt = {
  at: number;
  correct: boolean;
  /** What the learner typed (Listen) or the variant heard (Speak); null/absent when nothing was captured. */
  heard?: string | null;
};

/** Stores a skill's new state and the attempt that produced it, in one transaction. */
export async function saveGrade(
  db: SQLiteDatabase,
  itemId: string,
  skill: Skill,
  state: SkillState,
  attempt: Attempt,
): Promise<void> {
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      `INSERT INTO skill (item_id, skill, level, due, last_wrong) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (item_id, skill) DO UPDATE SET level = excluded.level, due = excluded.due, last_wrong = excluded.last_wrong`,
      itemId, skill, state.level, state.due, state.lastWrong ?? null,
    );
    await txn.runAsync(
      'INSERT INTO attempt (item_id, skill, at, correct, heard) VALUES (?, ?, ?, ?, ?)',
      itemId, skill, attempt.at, attempt.correct ? 1 : 0, attempt.heard ?? null,
    );
  });
}

/**
 * Which of `itemIds` have an attempt in `skill` at or after `since` (Ruling 20: a round's answered
 * cards come from attempt rows, never from a separate counter, so a card is counted once however
 * often it was saved or the app was killed). Task 7 keeps the round's start time in kv.
 */
export async function answeredSince(db: SQLiteDatabase, skill: Skill, itemIds: string[], since: number): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await db.getAllAsync<{ item_id: string }>(
    `SELECT DISTINCT item_id FROM attempt WHERE skill = ? AND at >= ? AND item_id IN (${itemIds.map(() => '?').join(', ')})`,
    skill, since, ...itemIds,
  );
  return new Set(rows.map((r) => r.item_id));
}

/**
 * The answers in `skills` to any of `itemIds` at or after `since`, oldest first: a round's
 * results come from its attempt rows (Ruling 20), so nothing like a score is stored.
 */
export async function attemptsSince(
  db: SQLiteDatabase,
  skills: readonly Skill[],
  itemIds: string[],
  since: number,
): Promise<{ itemId: string; skill: Skill; at: number; correct: boolean }[]> {
  if (itemIds.length === 0 || skills.length === 0) return [];
  const rows = await db.getAllAsync<{ item_id: string; skill: Skill; at: number; correct: number }>(
    `SELECT item_id, skill, at, correct FROM attempt
     WHERE at >= ? AND skill IN (${skills.map(() => '?').join(', ')}) AND item_id IN (${itemIds.map(() => '?').join(', ')})
     ORDER BY at, id`,
    since, ...skills, ...itemIds,
  );
  return rows.map((r) => ({ itemId: r.item_id, skill: r.skill, at: r.at, correct: r.correct === 1 }));
}

/** A kv value, or null if unset. */
export async function getKv(db: SQLiteDatabase, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
  return row?.value ?? null;
}

export async function setKv(db: SQLiteDatabase, key: string, value: string): Promise<void> {
  await db.runAsync('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
}

export async function deleteKv(db: SQLiteDatabase, key: string): Promise<void> {
  await db.runAsync('DELETE FROM kv WHERE key = ?', key);
}
