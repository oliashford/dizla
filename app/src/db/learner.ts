import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { SKILLS, type ItemStates, type Level, type Skill, type SkillState } from '../learn/types';

/** The learner's own data, on the device only. */
const DB_NAME = 'learner.db';

/** kv keys. */
export const KV_CURRENT_TOPIC = 'currentTopic';
/** The current round, as JSON (written by state/round.ts). */
export const KV_ROUND = 'round';

/**
 * learner.db's PRAGMA user_version. A backup must be at or below it to be restored.
 * 1: the first schema. 2: attempt.helped (Ruling 43). 3: attempt.step and attempt.sentence_id
 * (the sentence ladder).
 */
export const SCHEMA_VERSION = 3;

/** Every learner table and its columns: what a restored backup must have (src/data/backup.ts). */
export const LEARNER_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  mine: ['item_id', 'met_at'],
  skill: ['item_id', 'skill', 'level', 'due', 'last_wrong'],
  attempt: ['id', 'item_id', 'skill', 'at', 'correct', 'heard', 'helped', 'step', 'sentence_id'],
  kv: ['key', 'value'],
};

/**
 * Columns of LEARNER_COLUMNS added after version 1 ('table.column' -> the version that added it):
 * a backup older than that lacks them, and gets them when initLearner brings it up to date.
 */
export const COLUMN_ADDED_IN: Readonly<Record<string, number>> = {
  'attempt.helped': 2,
  'attempt.step': 3,
  'attempt.sentence_id': 3,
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
  heard TEXT,
  helped INTEGER NOT NULL DEFAULT 0 CHECK (helped IN (0, 1)),
  step INTEGER NULL CHECK (step IN (0, 1, 2, 3)),
  sentence_id TEXT NULL
);
CREATE INDEX IF NOT EXISTS attempt_item ON attempt (item_id, skill);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

/**
 * Creates the tables if missing and brings an older database up to SCHEMA_VERSION, keeping its
 * rows (v1 -> v2: attempt.helped, 0 for every earlier attempt; v2 -> v3: attempt.step and
 * attempt.sentence_id, NULL for every earlier attempt). Fails loudly on a database from a newer
 * schema.
 */
export async function initLearner(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    throw new Error(`learner.db has schema version ${version}; this app knows up to ${SCHEMA_VERSION}`);
  }
  if (version === SCHEMA_VERSION) {
    await db.execAsync(SCHEMA);
    return;
  }
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.execAsync(SCHEMA);
    // A v1 attempt table predates helped (CREATE TABLE IF NOT EXISTS left it as it was).
    const hasColumn = async (name: string) =>
      ((await txn.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM pragma_table_info('attempt') WHERE name = ?`, name))?.n ?? 0) > 0;
    if (!(await hasColumn('helped'))) {
      await txn.execAsync('ALTER TABLE attempt ADD COLUMN helped INTEGER NOT NULL DEFAULT 0 CHECK (helped IN (0, 1))');
    }
    // A v1 or v2 attempt table predates step and sentence_id.
    if (!(await hasColumn('step'))) {
      await txn.execAsync('ALTER TABLE attempt ADD COLUMN step INTEGER NULL CHECK (step IN (0, 1, 2, 3))');
    }
    if (!(await hasColumn('sentence_id'))) {
      await txn.execAsync('ALTER TABLE attempt ADD COLUMN sentence_id TEXT NULL');
    }
    await txn.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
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
  /**
   * Right only with the word shown (Ruling 43): neither a failure nor a full success. Stored with
   * correct = 0, so nothing that reads `correct` alone counts it as known; never with correct.
   * Absent: false.
   */
  helped?: boolean;
  /** The ladder step the card was on (src/learn/ladder.ts). Absent: NULL (a word drill, or before v3). */
  step?: 0 | 1 | 2 | 3;
  /** The sentence that carried the card. Absent: NULL. */
  sentenceId?: string;
};

const UPSERT_SKILL = `INSERT INTO skill (item_id, skill, level, due, last_wrong) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (item_id, skill) DO UPDATE SET level = excluded.level, due = excluded.due, last_wrong = excluded.last_wrong`;

/**
 * Stores a skill's new state and the attempt that produced it, in one transaction. Returns the
 * attempt row's id (for updateGrade).
 */
export async function saveGrade(
  db: SQLiteDatabase,
  itemId: string,
  skill: Skill,
  state: SkillState,
  attempt: Attempt,
): Promise<number> {
  if (attempt.helped === true && attempt.correct) {
    throw new Error(`saveGrade: a helped answer cannot also be correct (${itemId}, ${skill})`);
  }
  let id = -1;
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(UPSERT_SKILL, itemId, skill, state.level, state.due, state.lastWrong ?? null);
    const r = await txn.runAsync(
      'INSERT INTO attempt (item_id, skill, at, correct, heard, helped, step, sentence_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      itemId, skill, attempt.at, attempt.correct ? 1 : 0, attempt.heard ?? null, attempt.helped === true ? 1 : 0,
      attempt.step ?? null, attempt.sentenceId ?? null,
    );
    id = r.lastInsertRowId;
  });
  return id;
}

/**
 * Replaces a saved answer (Listen's I was right / I was wrong after the answer was saved): the
 * skill's state and attempt row `attemptId` (its correct, heard, helped, step and sentence; `at`
 * as given), in
 * one transaction, so a changed mind never adds a second row. Throws, changing nothing, if that
 * row isn't this item's attempt in this skill.
 */
export async function updateGrade(
  db: SQLiteDatabase,
  attemptId: number,
  itemId: string,
  skill: Skill,
  state: SkillState,
  attempt: Attempt,
): Promise<void> {
  if (attempt.helped === true && attempt.correct) {
    throw new Error(`updateGrade: a helped answer cannot also be correct (${itemId}, ${skill})`);
  }
  await db.withExclusiveTransactionAsync(async (txn) => {
    const r = await txn.runAsync(
      'UPDATE attempt SET at = ?, correct = ?, heard = ?, helped = ?, step = ?, sentence_id = ? WHERE id = ? AND item_id = ? AND skill = ?',
      attempt.at, attempt.correct ? 1 : 0, attempt.heard ?? null, attempt.helped === true ? 1 : 0,
      attempt.step ?? null, attempt.sentenceId ?? null, attemptId, itemId, skill,
    );
    if (r.changes !== 1) throw new Error(`updateGrade: no attempt ${attemptId} for ${itemId} in ${skill} to change`);
    await txn.runAsync(UPSERT_SKILL, itemId, skill, state.level, state.due, state.lastWrong ?? null);
  });
}

/**
 * Which of `itemIds` have an attempt in `skill` at or after `since` (Ruling 20: a round's answered
 * cards come from attempt rows, never from a separate counter, so a card is counted once however
 * often it was saved or the app was killed). Task 7 keeps the round's start time in kv.
 * `stepped` (sentence rounds, P22): only attempts with a ladder step count, so a Say credit for
 * another item (saved with step NULL) never answers that item's card.
 */
export async function answeredSince(
  db: SQLiteDatabase,
  skill: Skill,
  itemIds: string[],
  since: number,
  opts: { stepped?: boolean } = {},
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await db.getAllAsync<{ item_id: string }>(
    `SELECT DISTINCT item_id FROM attempt WHERE skill = ? AND at >= ?${opts.stepped === true ? ' AND step IS NOT NULL' : ''} AND item_id IN (${itemIds.map(() => '?').join(', ')})`,
    skill, since, ...itemIds,
  );
  return new Set(rows.map((r) => r.item_id));
}

/**
 * The answers in `skills` to any of `itemIds` at or after `since`, oldest first: a round's
 * results come from its attempt rows (Ruling 20), so nothing like a score is stored.
 * `stepped` (sentence rounds, P22): only attempts with a ladder step, so a Say credit for another
 * item (step NULL) never changes that item's card in the round's tally.
 */
export async function attemptsSince(
  db: SQLiteDatabase,
  skills: readonly Skill[],
  itemIds: string[],
  since: number,
  opts: { stepped?: boolean } = {},
): Promise<{ itemId: string; skill: Skill; at: number; correct: boolean; helped?: true }[]> {
  if (itemIds.length === 0 || skills.length === 0) return [];
  const rows = await db.getAllAsync<{ item_id: string; skill: Skill; at: number; correct: number; helped: number }>(
    `SELECT item_id, skill, at, correct, helped FROM attempt
     WHERE at >= ?${opts.stepped === true ? ' AND step IS NOT NULL' : ''} AND skill IN (${skills.map(() => '?').join(', ')}) AND item_id IN (${itemIds.map(() => '?').join(', ')})
     ORDER BY at, id`,
    since, ...skills, ...itemIds,
  );
  // `helped` only when set, so a plain answer reads as before.
  return rows.map((r) => ({ itemId: r.item_id, skill: r.skill, at: r.at, correct: r.correct === 1, ...(r.helped === 1 ? { helped: true as const } : {}) }));
}

/** An item's answers in one skill, as the ladder reads them (src/learn/ladder.ts). */
export type History = {
  /** Every attempt in the skill. */
  attempts: number;
  /** Correct and not helped, at any step (and pre-v3 answers, step NULL). */
  correct: number;
  /**
   * Distinct local calendar days with a correct, unhelped answer at step 2 (sentence recall) only
   * (ruling P10): word-drill and pre-v3 answers (step NULL) count toward `correct`, not here, so
   * an upgrading learner isn't sent straight to long sentences never practised as sentences.
   */
  recallDays: number;
  /** sentence_id of the latest attempt (by time, then by row), or null (including when it had none). */
  lastSentence: string | null;
};

/**
 * The History in `skill` of each of `itemIds`, in one query. An item with no attempt in the skill
 * is absent from the map. Days are the device's local calendar days.
 */
export async function histories(db: SQLiteDatabase, skill: Skill, itemIds: string[]): Promise<Map<string, History>> {
  const out = new Map<string, History>();
  if (itemIds.length === 0) return out;
  const rows = await db.getAllAsync<{ item_id: string; at: number; correct: number; helped: number; step: number | null; sentence_id: string | null }>(
    `SELECT item_id, at, correct, helped, step, sentence_id FROM attempt
     WHERE skill = ? AND item_id IN (${itemIds.map(() => '?').join(', ')})
     ORDER BY at, id`,
    skill, ...itemIds,
  );
  const days = new Map<string, Set<string>>();
  for (const r of rows) {
    const h = out.get(r.item_id) ?? { attempts: 0, correct: 0, recallDays: 0, lastSentence: null };
    h.attempts += 1;
    // Rows come oldest first, so the last one seen is the latest.
    h.lastSentence = r.sentence_id;
    if (r.correct === 1 && r.helped !== 1) {
      h.correct += 1;
      if (r.step === 2) {
        const d = new Date(r.at);
        const set = days.get(r.item_id) ?? new Set<string>();
        set.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
        days.set(r.item_id, set);
        h.recallDays = set.size;
      }
    }
    out.set(r.item_id, h);
  }
  return out;
}

/** The latest attempt of an item in a skill (by time, then by row), or null if it has none. */
export async function lastAttempt(
  db: SQLiteDatabase,
  itemId: string,
  skill: Skill,
): Promise<{ at: number; correct: boolean; helped: boolean } | null> {
  const row = await db.getFirstAsync<{ at: number; correct: number; helped: number }>(
    'SELECT at, correct, helped FROM attempt WHERE item_id = ? AND skill = ? ORDER BY at DESC, id DESC LIMIT 1',
    itemId, skill,
  );
  return row === null ? null : { at: row.at, correct: row.correct === 1, helped: row.helped === 1 };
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
