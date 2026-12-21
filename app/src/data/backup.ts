import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  backupDatabaseAsync,
  defaultDatabaseDirectory,
  openDatabaseAsync,
  type SQLiteDatabase,
} from 'expo-sqlite';

import { initLearner, LEARNER_COLUMNS, openLearner, SCHEMA_VERSION } from '../db/learner';
import { DB_HELP } from '../ui/messages';

/**
 * Back up my progress (spec, "Data safety"): learner.db is the only copy of the learning record,
 * so the learner can save it to a file and restore it later.
 * - Export: serialize the open learner db -> a dated file in the cache -> the share sheet.
 * - Import: pick a file -> check it (SQLite, the learner tables and columns, a data version this
 *   app can read, intact) -> the caller confirms -> copy it into learner.db with SQLite's backup
 *   API, in place, on the shared connection. Nothing in learner.db changes until the checks pass
 *   and the learner confirms; a failed copy leaves it as it was (the backup API writes in one
 *   transaction), and screens keep a valid connection throughout.
 */

const SQLITE_MAGIC = 'SQLite format 3\u0000';
/** The picked file, written next to learner.db so expo-sqlite can open it for checking and copying. */
const IMPORT_NAME = 'learner-import.db';

const NOT_BACKUP = "This file isn't a dizla backup";

export type SqliteHeader = { pageSize: number; userVersion: number };

/** The SQLite file header fields a restore needs. Throws if the bytes aren't a SQLite database. */
export function readSqliteHeader(bytes: Uint8Array): SqliteHeader {
  const magic = String.fromCharCode(...bytes.subarray(0, 16));
  if (bytes.length < 100 || magic !== SQLITE_MAGIC) throw new Error(`${NOT_BACKUP} (it isn't a database).`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const raw = view.getUint16(16);
  return { pageSize: raw === 1 ? 65536 : raw, userVersion: view.getUint32(60) };
}

export type DatabaseDescription = {
  userVersion: number;
  /** PRAGMA quick_check's result: 'ok' or the problems found. */
  integrity: string;
  /** Table name -> column names. */
  tables: Record<string, string[]>;
};

/** What checkBackup needs to know about an opened database. */
export async function describeDatabase(db: SQLiteDatabase): Promise<DatabaseDescription> {
  const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const checks = await db.getAllAsync<{ quick_check: string }>('PRAGMA quick_check');
  const names = await db.getAllAsync<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`);
  const tables: Record<string, string[]> = {};
  for (const { name } of names) {
    const cols = await db.getAllAsync<{ name: string }>(`SELECT name FROM pragma_table_info(?)`, name);
    tables[name] = cols.map((c) => c.name);
  }
  return {
    userVersion: version?.user_version ?? 0,
    integrity: checks.map((c) => c.quick_check).join('\n'),
    tables,
  };
}

/**
 * Throws, with a message for the learner, unless the file is a restorable learner database:
 * intact, with a data version from 1 up to `current`, and every learner table and column.
 */
export function checkBackup(header: SqliteHeader, db: DatabaseDescription, current: number = SCHEMA_VERSION): void {
  if (db.integrity !== 'ok') {
    throw new Error(`This backup is damaged (${db.integrity.split('\n')[0]}). Try another copy.`);
  }
  if (header.userVersion !== db.userVersion) {
    throw new Error(`${NOT_BACKUP} (its header and contents disagree on the data version: ${header.userVersion} vs ${db.userVersion}).`);
  }
  if (db.userVersion > current) {
    throw new Error(
      `This backup comes from a newer version of dizla (data version ${db.userVersion}; this one reads up to ${current}). Update dizla, then restore it.`,
    );
  }
  const missingTables = Object.keys(LEARNER_COLUMNS).filter((t) => db.tables[t] === undefined).sort();
  if (missingTables.length > 0) throw new Error(`${NOT_BACKUP} (missing tables: ${missingTables.join(', ')}).`);
  if (db.userVersion < 1) throw new Error(`${NOT_BACKUP} (no data version).`);
  const missingColumns = Object.entries(LEARNER_COLUMNS)
    .flatMap(([t, cols]) => cols.filter((c) => !db.tables[t].includes(c)).map((c) => `${t}.${c}`))
    .sort();
  if (missingColumns.length > 0) throw new Error(`${NOT_BACKUP} (missing columns: ${missingColumns.join(', ')}).`);
}

/** 'dizla-progress-2026-12-21.db' (local date). */
export function backupFileName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `dizla-progress-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.db`;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Saves a copy of learner.db through the share sheet (Drive, email, Files…). Throws on failure. */
export async function exportLearner(now: Date = new Date()): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this phone, so a copy cannot be saved.');
  const db = await openLearner();
  const bytes = await db.serializeAsync();
  const file = new File(Paths.cache, backupFileName(now));
  file.create({ overwrite: true });
  await file.write(bytes);
  if (file.size !== bytes.length) {
    throw new Error(`Writing the copy failed: ${file.size} of ${bytes.length} bytes written.`);
  }
  await Sharing.shareAsync(file.uri, { mimeType: 'application/vnd.sqlite3', dialogTitle: 'Back up my progress' });
}

/** A checked backup, ready to restore or discard. */
export type PickedBackup = { name: string };

function sqliteDirectory(): Directory {
  const dirPath = String(defaultDatabaseDirectory);
  return new Directory(dirPath.startsWith('file://') ? dirPath : `file://${dirPath}`);
}

/**
 * Deletes the import copy and its SQLite sidecars. `strict` (before writing a new copy): a file that
 * can't be deleted throws, since a stale -wal next to a new copy could be replayed onto it.
 * Otherwise (tidying up afterwards) a failure is a console.warn naming the file.
 */
function removeImportCopy(strict: boolean): void {
  const dir = sqliteDirectory();
  for (const name of [`${IMPORT_NAME}-wal`, `${IMPORT_NAME}-shm`, `${IMPORT_NAME}-journal`, IMPORT_NAME]) {
    const f = new File(dir, name);
    if (!f.exists) continue;
    try {
      f.delete();
    } catch (e) {
      const message = `could not delete ${name} (${errorText(e)})`;
      if (strict) throw new Error(`Restoring needs a scratch copy, but an old one is in the way: ${message}. Close and reopen dizla, then try again.`);
      console.warn(`[dizla] ${message}`);
    }
  }
}

/**
 * Lets the learner pick a file and checks it, without touching learner.db. Null if the pick was
 * cancelled; throws with the reason if the file can't be restored.
 */
export async function pickBackup(): Promise<PickedBackup | null> {
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const bytes = await new File(asset.uri).bytes();
  const header = readSqliteHeader(bytes);

  removeImportCopy(true);
  const copy = new File(sqliteDirectory(), IMPORT_NAME);
  copy.create({ overwrite: true });
  await copy.write(bytes);
  let ok = false;
  const db = await openDatabaseAsync(IMPORT_NAME);
  try {
    // Our own copy: take it out of WAL so it is a single file, read and copied as one.
    await db.execAsync('PRAGMA journal_mode = DELETE');
    checkBackup(header, await describeDatabase(db));
    ok = true;
  } finally {
    await db.closeAsync();
    if (!ok) removeImportCopy(false);
  }
  return { name: asset.name };
}

/**
 * Replaces the learning data in learner.db with the checked backup. Call only after the learner
 * confirmed. Throws with a message for the learner that says whether their data changed.
 */
export async function restoreBackup(_picked: PickedBackup): Promise<void> {
  const learner = await openLearner();
  try {
    const source = await openDatabaseAsync(IMPORT_NAME);
    try {
      // Checked again: the copy sat on disk while the learner was asked.
      const description = await describeDatabase(source);
      checkBackup({ pageSize: 0, userVersion: description.userVersion }, description);
      const sourcePage = await source.getFirstAsync<{ page_size: number }>('PRAGMA page_size');
      const learnerPage = await learner.getFirstAsync<{ page_size: number }>('PRAGMA page_size');
      if (sourcePage?.page_size !== learnerPage?.page_size) {
        throw new Error(
          `This backup uses ${sourcePage?.page_size}-byte pages and this phone's data ${learnerPage?.page_size}-byte pages, so it can't be copied in.`,
        );
      }
      // SQLite's backup API: one write transaction on learner.db; on error it is left as it was.
      await backupDatabaseAsync({ sourceDatabase: source, destDatabase: learner });
    } finally {
      await source.closeAsync();
      removeImportCopy(false);
    }
  } catch (e) {
    throw new Error(`${errorText(e)} Your progress on this phone is unchanged.`);
  }
  // From here learner.db holds the backup. An older one is brought up to this version's schema.
  await initLearner(learner);
  const check = await learner.getAllAsync<{ quick_check: string }>('PRAGMA quick_check');
  const result = check.map((c) => c.quick_check).join('\n');
  if (result !== 'ok') {
    throw new Error(`The copy was restored, but your learning data now fails its check (${result.split('\n')[0]}). ${DB_HELP}`);
  }
}

/** Drops a picked backup the learner chose not to restore. */
export async function discardBackup(_picked: PickedBackup): Promise<void> {
  removeImportCopy(false);
}
