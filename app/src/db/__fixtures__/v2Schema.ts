/**
 * learner.db as schema version 2 created it (attempt.helped, Ruling 43; before attempt.step and
 * attempt.sentence_id), for migration and restore tests. A historical record: never change it.
 */
export const V2_SCHEMA = `
CREATE TABLE mine (
  item_id TEXT PRIMARY KEY NOT NULL,
  met_at INTEGER NOT NULL
);
CREATE TABLE skill (
  item_id TEXT NOT NULL,
  skill TEXT NOT NULL CHECK (skill IN ('hear', 'say', 'understand')),
  level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 4),
  due INTEGER NOT NULL,
  last_wrong TEXT,
  PRIMARY KEY (item_id, skill)
);
CREATE TABLE attempt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  skill TEXT NOT NULL CHECK (skill IN ('hear', 'say', 'understand')),
  at INTEGER NOT NULL,
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  heard TEXT,
  helped INTEGER NOT NULL DEFAULT 0 CHECK (helped IN (0, 1))
);
CREATE INDEX attempt_item ON attempt (item_id, skill);
CREATE TABLE kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
PRAGMA user_version = 2;
`;
