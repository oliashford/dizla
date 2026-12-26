/// <reference types="node" />
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { nodeDb } from '../../db/__fixtures__/nodeDb';
import { initLearner, markMet, SCHEMA_VERSION } from '../../db/learner';
import { V1_SCHEMA } from '../../db/__fixtures__/v1Schema';
import { V2_SCHEMA } from '../../db/__fixtures__/v2Schema';
import { backupFileName, checkBackup, describeDatabase, readSqliteHeader } from '../backup';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ Directory: jest.fn(), File: jest.fn(), Paths: {} }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(), isAvailableAsync: jest.fn() }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dizla-backup-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A database file written the way an export is (a whole learner db), as bytes, plus a handle on it. */
async function fileDb(build: (db: ReturnType<typeof nodeDb>) => Promise<void>) {
  const path = join(dir, `b${Math.random().toString(36).slice(2)}.db`);
  const db = nodeDb(path);
  await build(db);
  return { db, bytes: () => new Uint8Array(readFileSync(path)) };
}

async function validate(bytes: Uint8Array, db: ReturnType<typeof nodeDb>) {
  return checkBackup(readSqliteHeader(bytes), await describeDatabase(db));
}

describe('backup validation', () => {
  it('accepts a learner database at the current schema version', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      await initLearner(d);
      await markMet(d, 'o-comboio', 1);
    });
    const header = readSqliteHeader(bytes());
    expect(header.userVersion).toBe(SCHEMA_VERSION);
    expect(header.pageSize).toBe(4096);
    await expect(validate(bytes(), db)).resolves.toBeUndefined();
  });

  it('accepts an older schema version (it is upgraded on restore)', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      await initLearner(d);
    });
    const desc = await describeDatabase(db);
    expect(() => checkBackup({ pageSize: 4096, userVersion: 1 }, { ...desc, userVersion: 1 }, 2)).not.toThrow();
    expect(bytes().length).toBeGreaterThan(0);
  });

  it("rejects a file that isn't SQLite at all", () => {
    expect(() => readSqliteHeader(new TextEncoder().encode('Olá! This is a photo, honest.'.repeat(10)))).toThrow(
      "This file isn't a dizla backup (it isn't a database).",
    );
    expect(() => readSqliteHeader(new Uint8Array(10))).toThrow(/isn't a database/);
  });

  it('rejects a backup from a newer dizla', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      await initLearner(d);
      d.raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    });
    await expect(validate(bytes(), db)).rejects.toThrow(
      `This backup comes from a newer version of dizla (data version ${SCHEMA_VERSION + 1}; this one reads up to ${SCHEMA_VERSION}). Update dizla, then restore it.`,
    );
  });

  it('rejects some other SQLite database (e.g. the dictionary)', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      d.raw.exec('CREATE TABLE lemma (id INTEGER PRIMARY KEY, word TEXT); PRAGMA user_version = 1;');
    });
    await expect(validate(bytes(), db)).rejects.toThrow(
      "This file isn't a dizla backup (missing tables: attempt, kv, mine, skill).",
    );
  });

  it('rejects a database with no version (never set up by dizla)', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      await initLearner(d);
      d.raw.exec('PRAGMA user_version = 0');
    });
    await expect(validate(bytes(), db)).rejects.toThrow("This file isn't a dizla backup (no data version).");
  });

  it('rejects a learner database with a missing column', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      await initLearner(d);
      d.raw.exec('ALTER TABLE skill DROP COLUMN last_wrong');
    });
    await expect(validate(bytes(), db)).rejects.toThrow(
      "This file isn't a dizla backup (missing columns: skill.last_wrong).",
    );
  });

  it('accepts a v1 backup, which has no attempt.helped yet (it is added on restore)', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      d.raw.exec(V1_SCHEMA);
    });
    expect(readSqliteHeader(bytes()).userVersion).toBe(1);
    await expect(validate(bytes(), db)).resolves.toBeUndefined();
  });

  it('accepts a v2 backup, which has no attempt.step or attempt.sentence_id yet (added on restore)', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      d.raw.exec(V2_SCHEMA);
    });
    expect(readSqliteHeader(bytes()).userVersion).toBe(2);
    await expect(validate(bytes(), db)).resolves.toBeUndefined();
  });

  it('rejects a v3 backup without attempt.step and attempt.sentence_id', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      d.raw.exec(V2_SCHEMA);
      d.raw.exec('PRAGMA user_version = 3');
    });
    await expect(validate(bytes(), db)).rejects.toThrow("This file isn't a dizla backup (missing columns: attempt.sentence_id, attempt.step).");
  });

  it('rejects a v2 backup without attempt.helped', async () => {
    const { db, bytes } = await fileDb(async (d) => {
      d.raw.exec(V1_SCHEMA);
      d.raw.exec('PRAGMA user_version = 2');
    });
    await expect(validate(bytes(), db)).rejects.toThrow("This file isn't a dizla backup (missing columns: attempt.helped).");
  });

  it('rejects a damaged database', () => {
    expect(() =>
      checkBackup(
        { pageSize: 4096, userVersion: 1 },
        { userVersion: 1, integrity: '*** in database main ***\nPage 3: btree damaged', tables: {} },
      ),
    ).toThrow('This backup is damaged (*** in database main ***). Try another copy.');
  });

  it('rejects a header whose version disagrees with the opened database', () => {
    expect(() =>
      checkBackup({ pageSize: 4096, userVersion: 1 }, { userVersion: 2, integrity: 'ok', tables: {} }),
    ).toThrow(/disagree/);
  });

  it('names export files by date', () => {
    expect(backupFileName(new Date(2026, 11, 21, 23, 5))).toBe('dizla-progress-2026-12-21.db');
  });
});
