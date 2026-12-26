/// <reference types="node" />
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { backupDatabaseAsync, openDatabaseAsync } from 'expo-sqlite';

import { nodeDb } from '../../db/__fixtures__/nodeDb';
import { V1_SCHEMA } from '../../db/__fixtures__/v1Schema';
import { V2_SCHEMA } from '../../db/__fixtures__/v2Schema';
import { getMine, initLearner, LEARNER_COLUMNS, markMet, openLearner, saveGrade, SCHEMA_VERSION } from '../../db/learner';
import {
  backupSummary,
  discardBackup,
  exportLearner,
  MAX_BACKUP_BYTES,
  pickBackup,
  removeImportCopy,
  restoreBackup,
  RestoreError,
  safetyCopiesNewestFirst,
  safetyCopiesToDelete,
  shareSafetyCopy,
} from '../backup';

/**
 * The backup orchestration against real SQLite files (node:sqlite) in a temp dir. expo-file-system
 * is a thin fake over node:fs; backupDatabaseAsync is a row copy in one transaction (the real one
 * is SQLite's backup API, which is also all-or-nothing). Failures are injected through mockFs.
 */
const mockFs: {
  root: string;
  failWrite: (path: string) => boolean;
  failDelete: (path: string) => boolean;
  /** Runs before File.create; may throw (e.g. another writer took the name). */
  beforeCreate: (path: string) => void;
} = { root: '', failWrite: () => false, failDelete: () => false, beforeCreate: () => {} };

jest.mock('expo-file-system', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const toPath = (uri: string) => uri.replace(/^file:\/\//, '');
  class Directory {
    uri: string;
    constructor(uri: string) {
      this.uri = uri.startsWith('file://') ? uri : `file://${uri}`;
    }
    list() {
      // eslint-disable-next-line @typescript-eslint/no-use-before-define
      return fs.readdirSync(toPath(this.uri)).map((n: string) => new File(this, n));
    }
  }
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = `file://${path.join(...parts.map((p) => (typeof p === 'string' ? toPath(p) : toPath(p.uri))))}`;
    }
    get path() {
      return toPath(this.uri);
    }
    get name() {
      return path.basename(this.path);
    }
    get exists() {
      return fs.existsSync(this.path);
    }
    get size() {
      return fs.statSync(this.path).size;
    }
    create(opts?: { overwrite?: boolean }) {
      mockFs.beforeCreate(this.path);
      if (this.exists && !opts?.overwrite) throw new Error('exists');
      fs.writeFileSync(this.path, new Uint8Array(0));
    }
    async write(bytes: Uint8Array) {
      if (mockFs.failWrite(this.path)) throw new Error('disk full');
      fs.writeFileSync(this.path, bytes);
    }
    async bytes() {
      return new Uint8Array(fs.readFileSync(this.path));
    }
    delete() {
      if (mockFs.failDelete(this.path)) throw new Error('busy');
      fs.unlinkSync(this.path);
    }
  }
  return {
    Directory,
    File,
    Paths: {
      get cache() {
        return new Directory(path.join(mockFs.root, 'cache'));
      },
      get document() {
        return new Directory(path.join(mockFs.root, 'documents'));
      },
    },
  };
});
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(),
  backupDatabaseAsync: jest.fn(),
  get defaultDatabaseDirectory() {
    return require('node:path').join(mockFs.root, 'SQLite');
  },
}));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(), isAvailableAsync: jest.fn() }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('../../db/learner', () => ({ ...jest.requireActual('../../db/learner'), openLearner: jest.fn() }));

type Db = ReturnType<typeof nodeDb>;
const dir = (name: string) => join(mockFs.root, name);
let learner: Db;
let failClose: boolean;

/** Row copy of every learner table plus user_version, in one transaction (stands in for the backup API). */
async function copyRows({ sourceDatabase, destDatabase }: { sourceDatabase: Db; destDatabase: Db }) {
  const src = sourceDatabase.raw;
  const dst = destDatabase.raw;
  dst.exec('BEGIN');
  try {
    for (const [t, cols] of Object.entries(LEARNER_COLUMNS)) {
      dst.exec(`DELETE FROM ${t}`);
      const insert = dst.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      for (const row of src.prepare(`SELECT ${cols.join(', ')} FROM ${t}`).all()) insert.run(...cols.map((c) => row[c] as never));
    }
    const v = src.prepare('PRAGMA user_version').get() as { user_version: number };
    dst.exec(`PRAGMA user_version = ${v.user_version}`);
    dst.exec('COMMIT');
  } catch (e) {
    dst.exec('ROLLBACK');
    throw e;
  }
}

/** A backup file (as a picked document in the cache), built by `build`. */
async function backupFile(name: string, build: (db: Db) => Promise<void>, pageSize?: number): Promise<string> {
  const path = join(dir('cache'), name);
  const db = nodeDb(path);
  if (pageSize !== undefined) db.raw.exec(`PRAGMA page_size = ${pageSize}`);
  await initLearner(db);
  await build(db);
  db.raw.close();
  return path;
}

function picks(path: string, name = 'dizla-progress-2026-12-01.db', size?: number) {
  (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValue({
    canceled: false,
    assets: [{ uri: `file://${path}`, name, size: size ?? readFileSync(path).length, lastModified: 0 }],
  });
}

const scratchFiles = () => readdirSync(dir('SQLite')).filter((n) => n.startsWith('learner-import'));
const mineOf = async (db: Db) => [...(await getMine(db))].sort();

beforeEach(async () => {
  jest.clearAllMocks();
  mockFs.root = mkdtempSync(join(tmpdir(), 'dizla-flow-'));
  mockFs.failWrite = () => false;
  mockFs.failDelete = () => false;
  mockFs.beforeCreate = () => {};
  failClose = false;
  for (const d of ['cache', 'documents', 'SQLite']) mkdirSync(dir(d));
  learner = nodeDb(join(dir('SQLite'), 'learner.db'));
  await initLearner(learner);
  await markMet(learner, 'o-comboio', 1);
  (openLearner as jest.Mock).mockResolvedValue(learner);
  (openDatabaseAsync as jest.Mock).mockImplementation(async (name: string) => {
    const db = nodeDb(join(dir('SQLite'), name));
    if (failClose) {
      db.closeAsync = async () => {
        db.raw.close();
        throw new Error('close failed');
      };
    }
    return db;
  });
  (backupDatabaseAsync as jest.Mock).mockImplementation(copyRows);
});

afterEach(() => {
  learner.raw.close();
  rmSync(mockFs.root, { recursive: true, force: true });
});

describe('exportLearner', () => {
  it('writes the whole learner db to a dated file in the cache and shares it', async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    await exportLearner(new Date(2026, 11, 21, 9, 0));
    const path = join(dir('cache'), 'dizla-progress-2026-12-21.db');
    expect(Sharing.shareAsync).toHaveBeenCalledWith(`file://${path}`, expect.objectContaining({ dialogTitle: 'Back up my progress' }));
    const copy = nodeDb(path);
    expect(await mineOf(copy)).toEqual(['o-comboio']);
    copy.raw.close();
  });

  it('fails loudly when sharing is unavailable or the write fails', async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(false);
    await expect(exportLearner()).rejects.toThrow(/Sharing is not available/);
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    mockFs.failWrite = () => true;
    await expect(exportLearner()).rejects.toThrow('Writing the copy failed: disk full.');
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });
});

describe('pickBackup', () => {
  it('checks the file on a scratch copy, reports what it holds, and deletes the picker cache copy', async () => {
    const path = await backupFile('b.db', async (db) => {
      await markMet(db, 'a-conta', 1);
      await markMet(db, 'pedir', 2);
      await saveGrade(db, 'pedir', 'say', { level: 1, due: 0 }, { at: new Date(2026, 11, 3, 20).getTime(), correct: true });
    });
    picks(path);
    const picked = await pickBackup();
    expect(picked).toEqual({ name: 'dizla-progress-2026-12-01.db', met: 2, lastPractised: new Date(2026, 11, 3, 20).getTime() });
    expect(backupSummary(picked!)).toBe('2 words met · last practised 3 Dec 2026');
    expect(existsSync(path)).toBe(false);
    expect(scratchFiles()).toEqual(['learner-import.db']);
    expect(await mineOf(learner)).toEqual(['o-comboio']);
  });

  it('says "never practised" for a backup without attempts', () => {
    expect(backupSummary({ met: 1, lastPractised: null })).toBe('1 word met · never practised');
  });

  it('refuses an invalid file, leaving no scratch copy and learner.db untouched', async () => {
    const path = join(dir('cache'), 'photo.jpg');
    writeFileSync(path, 'not a database at all'.repeat(20));
    picks(path, 'photo.jpg');
    await expect(pickBackup()).rejects.toThrow("This file isn't a dizla backup (it isn't a database).");
    expect(scratchFiles()).toEqual([]);
    expect(existsSync(path)).toBe(false);
    expect(await mineOf(learner)).toEqual(['o-comboio']);
  });

  it('refuses a file over the size cap without reading it', async () => {
    const path = join(dir('cache'), 'big.db');
    writeFileSync(path, 'x');
    picks(path, 'big.db', MAX_BACKUP_BYTES + 1);
    await expect(pickBackup()).rejects.toThrow(/isn't a dizla backup \(it is 50.1 MB; a backup is well under 50 MB\)/);
    expect(scratchFiles()).toEqual([]);
  });

  it('refuses a backup with the wrong schema, removing the scratch copy', async () => {
    const path = await backupFile('b.db', async (db) => {
      db.raw.exec('DROP TABLE kv');
    });
    picks(path);
    await expect(pickBackup()).rejects.toThrow('missing tables: kv');
    expect(scratchFiles()).toEqual([]);
  });

  it('a cancelled pick does nothing', async () => {
    (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValue({ canceled: true, assets: null });
    expect(await pickBackup()).toBeNull();
  });

  it('refuses to start when an old scratch copy cannot be removed', async () => {
    writeFileSync(join(dir('SQLite'), 'learner-import.db-wal'), 'stale');
    mockFs.failDelete = (p) => p.endsWith('-wal');
    const path = await backupFile('b.db', async () => {});
    picks(path);
    await expect(pickBackup()).rejects.toThrow(/an old one is in the way/);
  });
});

describe('restoreBackup', () => {
  async function pickValid() {
    const path = await backupFile('b.db', async (db) => {
      await markMet(db, 'a-conta', 1);
    });
    picks(path);
    return (await pickBackup())!;
  }
  const NOW = new Date(2026, 11, 21, 23, 5, 0);
  const safetyFiles = () => readdirSync(dir('documents')).sort();
  const SAFETY = 'dizla-before-restore-2026-12-21-230500.db';
  /** As the real backup API does, the next copy brings the backup's (older) schema with it. */
  function copiesWithSchema(schema: string) {
    (backupDatabaseAsync as jest.Mock).mockImplementationOnce(async ({ sourceDatabase, destDatabase }: { sourceDatabase: Db; destDatabase: Db }) => {
      const dst = destDatabase.raw;
      dst.exec('DROP TABLE mine; DROP TABLE skill; DROP TABLE attempt; DROP TABLE kv;');
      dst.exec(schema);
      for (const t of ['mine', 'skill', 'attempt', 'kv']) {
        for (const row of sourceDatabase.raw.prepare(`SELECT * FROM ${t}`).all()) {
          const cols = Object.keys(row);
          dst.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c] as never));
        }
      }
    });
  }

  it('writes a safety copy of the current data, then replaces it with the backup', async () => {
    const picked = await pickValid();
    expect(await restoreBackup(picked, NOW)).toEqual({ safetyCopy: SAFETY });
    expect(await mineOf(learner)).toEqual(['a-conta']);
    const safety = nodeDb(join(dir('documents'), SAFETY));
    expect(await mineOf(safety)).toEqual(['o-comboio']);
    safety.raw.close();
    expect(scratchFiles()).toEqual([]);
  });

  it('restores a v1 backup and brings it up to v3, keeping its rows', async () => {
    const path = join(dir('cache'), 'v1.db');
    const v1 = nodeDb(path);
    v1.raw.exec(V1_SCHEMA);
    v1.raw.exec(`INSERT INTO mine VALUES ('a-conta', 1);
      INSERT INTO skill VALUES ('a-conta', 'hear', 2, 100, 'train');
      INSERT INTO attempt (item_id, skill, at, correct, heard) VALUES ('a-conta', 'hear', 50, 0, 'train');`);
    v1.raw.close();
    picks(path);
    const picked = (await pickBackup())!;
    copiesWithSchema(V1_SCHEMA);
    await restoreBackup(picked, NOW);
    expect(learner.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    expect(await mineOf(learner)).toEqual(['a-conta']);
    expect(learner.raw.prepare('SELECT item_id, at, correct, heard, helped, step, sentence_id FROM attempt').all()).toEqual([
      { item_id: 'a-conta', at: 50, correct: 0, heard: 'train', helped: 0, step: null, sentence_id: null },
    ]);
    await saveGrade(learner, 'a-conta', 'hear', { level: 2, due: 1 }, { at: 60, correct: false, helped: true });
    expect(learner.raw.prepare('SELECT helped FROM attempt ORDER BY id').all()).toEqual([{ helped: 0 }, { helped: 1 }]);
  });

  it('restores a v2 backup and brings it up to v3, keeping its rows with no step or sentence (Review Focus 2)', async () => {
    const path = join(dir('cache'), 'v2.db');
    const v2 = nodeDb(path);
    v2.raw.exec(V2_SCHEMA);
    v2.raw.exec(`INSERT INTO mine VALUES ('a-conta', 1);
      INSERT INTO skill VALUES ('a-conta', 'say', 1, 100, NULL);
      INSERT INTO attempt (item_id, skill, at, correct, heard, helped) VALUES ('a-conta', 'say', 50, 1, NULL, 0);
      INSERT INTO attempt (item_id, skill, at, correct, heard, helped) VALUES ('a-conta', 'say', 55, 0, 'conta', 1);`);
    v2.raw.close();
    picks(path);
    const picked = (await pickBackup())!;
    copiesWithSchema(V2_SCHEMA);
    await restoreBackup(picked, NOW);
    expect(learner.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    expect(await mineOf(learner)).toEqual(['a-conta']);
    expect(learner.raw.prepare('SELECT item_id, at, correct, heard, helped, step, sentence_id FROM attempt ORDER BY id').all()).toEqual([
      { item_id: 'a-conta', at: 50, correct: 1, heard: null, helped: 0, step: null, sentence_id: null },
      { item_id: 'a-conta', at: 55, correct: 0, heard: 'conta', helped: 1, step: null, sentence_id: null },
    ]);
    await saveGrade(learner, 'a-conta', 'say', { level: 2, due: 1 }, { at: 60, correct: true, step: 1, sentenceId: 's-x' });
    expect(learner.raw.prepare('SELECT step, sentence_id FROM attempt ORDER BY id DESC LIMIT 1').get()).toEqual({ step: 1, sentence_id: 's-x' });
  });

  it('never overwrites a safety copy: two restores in the same second keep both, with the right contents', async () => {
    expect(await restoreBackup(await pickValid(), NOW)).toEqual({ safetyCopy: SAFETY });
    // Now learner.db holds a-conta; restore a different backup at the same moment.
    const path = await backupFile('c.db', async (db) => markMet(db, 'pedir', 1));
    picks(path);
    const second = await restoreBackup((await pickBackup())!, NOW);
    expect(second).toEqual({ safetyCopy: 'dizla-before-restore-2026-12-21-230500-2.db' });
    expect(await mineOf(learner)).toEqual(['pedir']);
    const first = nodeDb(join(dir('documents'), SAFETY));
    const next = nodeDb(join(dir('documents'), second.safetyCopy));
    expect(await mineOf(first)).toEqual(['o-comboio']);
    expect(await mineOf(next)).toEqual(['a-conta']);
    first.raw.close();
    next.raw.close();
  });

  it('keeps only the newest 3 safety copies, leaving other files alone', async () => {
    for (const name of [
      'dizla-before-restore-2026-12-01-100000.db',
      'dizla-before-restore-2026-12-02-100000.db',
      'dizla-before-restore-2026-12-03-100000.db',
      'dizla-before-restore-2026-12-03-100000-2.db',
      'notes.txt',
    ]) {
      writeFileSync(join(dir('documents'), name), 'x');
    }
    await restoreBackup(await pickValid(), NOW);
    expect(safetyFiles()).toEqual([
      'dizla-before-restore-2026-12-03-100000-2.db',
      'dizla-before-restore-2026-12-03-100000.db',
      SAFETY,
      'notes.txt',
    ]);
  });

  it('never prunes the copy just written, even when older copies carry later stamps (clock went back)', async () => {
    const future = [
      'dizla-before-restore-2027-01-01-100000.db',
      'dizla-before-restore-2027-01-02-100000.db',
      'dizla-before-restore-2027-01-03-100000.db',
    ];
    for (const name of future) writeFileSync(join(dir('documents'), name), 'x');
    expect(await restoreBackup(await pickValid(), NOW)).toEqual({ safetyCopy: SAFETY });
    expect(safetyFiles()).toEqual([future[1], future[2], SAFETY].sort());
    const safety = nodeDb(join(dir('documents'), SAFETY));
    expect(await mineOf(safety)).toEqual(['o-comboio']);
    safety.raw.close();
  });

  it('safetyCopiesToDelete keeps the given copy plus the 2 newest others', () => {
    const names = [1, 2, 3, 4].map((d) => `dizla-before-restore-2026-12-0${d}-000000.db`);
    // Kept: names[0] (just written, oldest stamp) + names[3], names[2].
    expect(safetyCopiesToDelete(names, names[0])).toEqual([names[1]]);
    expect(safetyCopiesToDelete(names, names[3])).toEqual([names[0]]);
  });

  it('a safety-copy name taken meanwhile aborts the restore and leaves that file untouched', async () => {
    const picked = await pickValid();
    const target = join(dir('documents'), SAFETY);
    mockFs.beforeCreate = (p) => {
      if (p === target) {
        writeFileSync(p, 'someone else'); // the race: the name appears after the free-name check
        throw new Error('exists');
      }
    };
    await expect(restoreBackup(picked, NOW)).rejects.toThrow(
      "Couldn't save a safety copy of your current progress first (exists), so nothing was restored. Your progress on this phone is unchanged.",
    );
    expect(readFileSync(target, 'utf8')).toBe('someone else');
    expect(backupDatabaseAsync).not.toHaveBeenCalled();
    expect(await mineOf(learner)).toEqual(['o-comboio']);
  });

  it('orders safety copies newest first, -n after its base name', () => {
    expect(
      safetyCopiesNewestFirst([
        'dizla-before-restore-2026-12-03-100000.db',
        'other.db',
        'dizla-before-restore-2026-12-03-100000-2.db',
        'dizla-before-restore-2026-12-03-100000-10.db',
        'dizla-before-restore-2026-12-04-000000.db',
      ]),
    ).toEqual([
      'dizla-before-restore-2026-12-04-000000.db',
      'dizla-before-restore-2026-12-03-100000-10.db',
      'dizla-before-restore-2026-12-03-100000-2.db',
      'dizla-before-restore-2026-12-03-100000.db',
    ]);
  });

  it('a failure after the copy says the copy was restored and where the earlier data is', async () => {
    const picked = await pickValid();
    (backupDatabaseAsync as jest.Mock).mockImplementation(async (args: { sourceDatabase: Db; destDatabase: Db }) => {
      await copyRows(args);
      args.destDatabase.raw.exec('PRAGMA user_version = 99'); // initLearner then refuses it
    });
    const err = await restoreBackup(picked, NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RestoreError);
    expect((err as RestoreError).message).toBe(
      `The copy was restored, but learner.db has schema version 99; this app knows up to ${SCHEMA_VERSION}. Your progress from before is in "${SAFETY}". Close and reopen dizla. If it keeps happening, tell Oli.`,
    );
    expect((err as RestoreError).safetyCopy).toBe(SAFETY);
    expect((err as RestoreError).message).not.toMatch(/unchanged/);
  });

  it('shares a safety copy through the share sheet', async () => {
    await restoreBackup(await pickValid(), NOW);
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    await shareSafetyCopy(SAFETY);
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      `file://${join(dir('documents'), SAFETY)}`,
      expect.objectContaining({ mimeType: 'application/vnd.sqlite3' }),
    );
    await expect(shareSafetyCopy('dizla-before-restore-2000-01-01-000000.db')).rejects.toThrow(/no longer on this phone/);
  });

  it('a page-size mismatch is refused: unchanged, scratch copy removed', async () => {
    const path = await backupFile('b.db', async (db) => markMet(db, 'a-conta', 1), 8192);
    picks(path);
    const picked = (await pickBackup())!;
    await expect(restoreBackup(picked, NOW)).rejects.toThrow(
      /8192-byte pages and this phone's data 4096-byte pages, so it can't be copied in\. Your progress on this phone is unchanged\.$/,
    );
    expect(await mineOf(learner)).toEqual(['o-comboio']);
    expect(scratchFiles()).toEqual([]);
  });

  it('a failing copy leaves the data unchanged and says so', async () => {
    const picked = await pickValid();
    (backupDatabaseAsync as jest.Mock).mockRejectedValue(new Error('SQLITE_BUSY'));
    await expect(restoreBackup(picked, NOW)).rejects.toThrow('SQLITE_BUSY. Your progress on this phone is unchanged.');
    expect(await mineOf(learner)).toEqual(['o-comboio']);
    expect(scratchFiles()).toEqual([]);
  });

  it('if the safety copy cannot be written, nothing is restored', async () => {
    const picked = await pickValid();
    mockFs.failWrite = (p) => p.includes('/documents/');
    await expect(restoreBackup(picked, NOW)).rejects.toThrow(
      "Couldn't save a safety copy of your current progress first (disk full), so nothing was restored. Your progress on this phone is unchanged.",
    );
    expect(backupDatabaseAsync).not.toHaveBeenCalled();
    expect(await mineOf(learner)).toEqual(['o-comboio']);
    expect(existsSync(join(dir('documents'), SAFETY))).toBe(false);
  });

  it('a close failure after the copy is only a warning: the restore succeeded and is not called "unchanged"', async () => {
    const picked = await pickValid();
    failClose = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(restoreBackup(picked, NOW)).resolves.toEqual({ safetyCopy: SAFETY });
    expect(await mineOf(learner)).toEqual(['a-conta']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('close failed'));
    warn.mockRestore();
  });

  it('discardBackup removes the scratch copy; removeImportCopy(false) only warns', async () => {
    const picked = await pickValid();
    await discardBackup(picked);
    expect(scratchFiles()).toEqual([]);
    writeFileSync(join(dir('SQLite'), 'learner-import.db'), 'x');
    mockFs.failDelete = () => true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => removeImportCopy(false)).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not delete learner-import.db'));
    warn.mockRestore();
  });
});
