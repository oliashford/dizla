import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  backupDatabaseAsync,
  defaultDatabaseDirectory,
  openDatabaseAsync,
  type SQLiteDatabase,
} from 'expo-sqlite';

import { COLUMN_ADDED_IN, initLearner, LEARNER_COLUMNS, openLearner, SCHEMA_VERSION } from '../db/learner';
import { DB_HELP } from '../ui/messages';

/**
 * Back up my progress (spec, "Data safety"): learner.db is the only copy of the learning record,
 * so the learner can save it to a file and restore it later.
 * - Export: serialize the open learner db -> a dated file in the cache -> the share sheet.
 * - Import: pick a file -> check it on a scratch copy (SQLite, the learner tables and columns, a
 *   data version this app can read, intact) -> the caller confirms, shown what the copy holds ->
 *   a safety copy of the current learner.db is written -> the backup is copied into learner.db
 *   with SQLite's backup API, in place, on the shared connection. Nothing in learner.db changes
 *   until the checks pass, the learner confirms and the safety copy is written; a failed copy
 *   leaves it as it was (the backup API writes in one transaction), and screens keep a valid
 *   connection throughout.
 */

const SQLITE_MAGIC = 'SQLite format 3\u0000';
/** The picked file, written next to learner.db so expo-sqlite can open it for checking and copying. */
const IMPORT_NAME = 'learner-import.db';

const NOT_BACKUP = "This file isn't a dizla backup";

/** Largest file a restore will read. A learner db is a few MB at most; the dictionary is ~58 MB. */
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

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
 * intact, with a data version from 1 up to `current`, and every learner table and every column
 * its version has (a column added later, COLUMN_ADDED_IN, is added by initLearner after restore).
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
    .flatMap(([t, cols]) =>
      cols.filter((c) => (COLUMN_ADDED_IN[`${t}.${c}`] ?? 1) <= db.userVersion && !db.tables[t].includes(c)).map((c) => `${t}.${c}`),
    )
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

/** `text` as a sentence: a full stop added only if it doesn't already end with one (no "..""). */
function sentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

/**
 * A restore failure. `safetyCopy` is set when the safety copy of the earlier data was written, so
 * the screen can offer to save it ("Save the copy from before").
 */
export class RestoreError extends Error {
  readonly safetyCopy: string | null;
  constructor(message: string, safetyCopy: string | null) {
    super(message);
    this.name = 'RestoreError';
    this.safetyCopy = safetyCopy;
  }
}

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SAFETY_PREFIX = 'dizla-before-restore-';
/** 'dizla-before-restore-2026-12-21-230507.db', or with '-2', '-3'… when that name is taken. */
const SAFETY_NAME = /^dizla-before-restore-(\d{4}-\d{2}-\d{2}-\d{6})(?:-(\d+))?\.db$/;
/** How many safety copies are kept; older ones are deleted after a new one is written. */
export const SAFETY_COPIES_KEPT = 3;

/** The safety copy's name for `now` (local time, to the second); `n` > 1 for a name already taken. */
export function safetyCopyName(now: Date, n = 1): string {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${SAFETY_PREFIX}${stamp}${n > 1 ? `-${n}` : ''}.db`;
}

/** Safety-copy names among `names`, newest first (by time, then by -n). Other names are ignored. */
export function safetyCopiesNewestFirst(names: readonly string[]): string[] {
  const keyed = names.flatMap((name) => {
    const m = SAFETY_NAME.exec(name);
    return m === null ? [] : [{ name, stamp: m[1], n: m[2] === undefined ? 1 : Number(m[2]) }];
  });
  keyed.sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : b.n - a.n));
  return keyed.map((k) => k.name);
}

/**
 * Which safety copies to delete so SAFETY_COPIES_KEPT remain: `keep` (the one just written) always
 * stays and counts as one of them, plus the newest others. Ranking by name alone could otherwise
 * delete the new copy when the clock went back (DST, a manual change) and older names sort later.
 */
export function safetyCopiesToDelete(names: readonly string[], keep: string): string[] {
  return safetyCopiesNewestFirst(names)
    .filter((n) => n !== keep)
    .slice(SAFETY_COPIES_KEPT - 1);
}

/** Prunes safety copies, never deleting `keep`. Never throws (warns). */
function pruneSafetyCopies(keep: string): void {
  let names: string[];
  try {
    names = Paths.document.list().filter((entry) => entry instanceof File).map((f) => f.name);
  } catch (e) {
    console.warn(`[dizla] could not list the safety copies to prune them: ${errorText(e)}`);
    return;
  }
  for (const name of safetyCopiesToDelete(names, keep)) {
    deleteQuietly(new File(Paths.document, name), 'old safety copy');
  }
}

/** Shares a safety copy (e.g. to Drive), so it can be kept off the phone or restored later. */
export async function shareSafetyCopy(name: string): Promise<void> {
  const file = new File(Paths.document, name);
  if (!file.exists) throw new Error(`The copy from before ("${name}") is no longer on this phone.`);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this phone, so the copy cannot be saved.');
  await Sharing.shareAsync(file.uri, { mimeType: 'application/vnd.sqlite3', dialogTitle: 'Save the copy from before' });
}

/** What a picked backup holds, for the confirm: '12 words met · last practised 3 Dec 2026'. */
export function backupSummary(b: { met: number; lastPractised: number | null }): string {
  const met = `${b.met} ${b.met === 1 ? 'word' : 'words'} met`;
  if (b.lastPractised === null) return `${met} · never practised`;
  const d = new Date(b.lastPractised);
  return `${met} · last practised ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Writes `bytes` to `file` (replacing it) and checks the size on disk. Throws on any failure. */
async function writeChecked(file: File, bytes: Uint8Array): Promise<void> {
  file.create({ overwrite: true });
  await file.write(bytes);
  if (file.size !== bytes.length) throw new Error(`only ${file.size} of ${bytes.length} bytes were written`);
}

/** Deletes a file we wrote or were handed in our cache; a failure is a console.warn naming it. */
function deleteQuietly(file: File, what: string): void {
  try {
    if (file.exists) file.delete();
  } catch (e) {
    console.warn(`[dizla] could not delete ${what} ${file.uri}: ${errorText(e)}`);
  }
}

/** Closes a database; a failure is a console.warn (the work on it is already done). */
async function closeQuietly(db: SQLiteDatabase, what: string): Promise<void> {
  try {
    await db.closeAsync();
  } catch (e) {
    console.warn(`[dizla] closing ${what} failed: ${errorText(e)}`);
  }
}

/** Saves a copy of learner.db through the share sheet (Drive, email, Files…). Throws on failure. */
export async function exportLearner(now: Date = new Date()): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this phone, so a copy cannot be saved.');
  const db = await openLearner();
  const bytes = await db.serializeAsync();
  const file = new File(Paths.cache, backupFileName(now));
  try {
    await writeChecked(file, bytes);
  } catch (e) {
    throw new Error(`Writing the copy failed: ${sentence(errorText(e))}`);
  }
  await Sharing.shareAsync(file.uri, { mimeType: 'application/vnd.sqlite3', dialogTitle: 'Back up my progress' });
}

/** A checked backup, ready to restore or discard, with what it holds (for the confirm). */
export type PickedBackup = { name: string; met: number; lastPractised: number | null };

function sqliteDirectory(): Directory {
  const dirPath = String(defaultDatabaseDirectory);
  return new Directory(dirPath.startsWith('file://') ? dirPath : `file://${dirPath}`);
}

/**
 * Deletes the import copy and its SQLite sidecars. `strict` (before writing a new copy): a file that
 * can't be deleted throws, since a stale -wal next to a new copy could be replayed onto it.
 * Otherwise (tidying up afterwards) a failure is a console.warn naming the file.
 */
export function removeImportCopy(strict: boolean): void {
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

function tooBig(bytes: number): Error {
  // Rounded up to 0.1 MB, so a file just over the cap never reads as "50 MB".
  const mb = (Math.ceil((bytes / 1024 / 1024) * 10) / 10).toFixed(1);
  return new Error(`${NOT_BACKUP} (it is ${mb} MB; a backup is well under ${MAX_BACKUP_BYTES / 1024 / 1024} MB).`);
}

/**
 * Lets the learner pick a file and checks it, without touching learner.db. Null if the pick was
 * cancelled; throws with the reason if the file can't be restored. The picker's cache copy is
 * deleted once read; a checked scratch copy stays for restoreBackup / discardBackup.
 */
export async function pickBackup(): Promise<PickedBackup | null> {
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const pickedFile = new File(asset.uri);
  let bytes: Uint8Array;
  try {
    if (asset.size !== undefined && asset.size > MAX_BACKUP_BYTES) throw tooBig(asset.size);
    bytes = await pickedFile.bytes();
    if (bytes.length > MAX_BACKUP_BYTES) throw tooBig(bytes.length);
  } finally {
    deleteQuietly(pickedFile, 'the picked file\'s cache copy');
  }
  const header = readSqliteHeader(bytes);

  removeImportCopy(true);
  let checked: PickedBackup | null = null;
  try {
    await writeChecked(new File(sqliteDirectory(), IMPORT_NAME), bytes);
    const db = await openDatabaseAsync(IMPORT_NAME);
    try {
      // Our own copy: take it out of WAL so it is a single file, read and copied as one.
      await db.execAsync('PRAGMA journal_mode = DELETE');
      checkBackup(header, await describeDatabase(db));
      const met = await db.getFirstAsync<{ n: number }>('SELECT count(*) AS n FROM mine');
      const last = await db.getFirstAsync<{ at: number | null }>('SELECT max(at) AS at FROM attempt');
      checked = { name: asset.name, met: met?.n ?? 0, lastPractised: last?.at ?? null };
    } finally {
      await closeQuietly(db, IMPORT_NAME);
    }
  } finally {
    if (checked === null) removeImportCopy(false);
  }
  return checked;
}

/**
 * Replaces the learning data in learner.db with the checked backup. Call only after the learner
 * confirmed. Before copying, the current learner.db is saved as a safety copy in the app's
 * documents under a name never used before (never overwriting an earlier one); if that fails,
 * nothing is restored. Then only the newest SAFETY_COPIES_KEPT are kept. Returns the safety copy's
 * name. Throws a RestoreError for the learner that says whether their data changed.
 */
export async function restoreBackup(_picked: PickedBackup, now: Date = new Date()): Promise<{ safetyCopy: string }> {
  const learner = await openLearner();
  let safetyCopy: string | null = null;
  let copied = false;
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
      const current = await learner.serializeAsync();
      let n = 1;
      while (new File(Paths.document, safetyCopyName(now, n)).exists) n += 1;
      const safety = new File(Paths.document, safetyCopyName(now, n));
      let created = false;
      try {
        // Never overwrite: if the name was taken meanwhile, create throws and nothing is restored.
        safety.create({ overwrite: false });
        created = true;
        await safety.write(current);
        if (safety.size !== current.length) throw new Error(`only ${safety.size} of ${current.length} bytes were written`);
      } catch (e) {
        // Only a file this call created is ours to delete.
        if (created) deleteQuietly(safety, 'the unfinished safety copy');
        throw new Error(`Couldn't save a safety copy of your current progress first (${errorText(e)}), so nothing was restored.`);
      }
      safetyCopy = safety.name;
      pruneSafetyCopies(safetyCopy);
      // SQLite's backup API: one write transaction on learner.db; on error it is left as it was.
      await backupDatabaseAsync({ sourceDatabase: source, destDatabase: learner });
      copied = true;
    } finally {
      await closeQuietly(source, IMPORT_NAME);
      removeImportCopy(false);
    }
  } catch (e) {
    if (copied) throw afterCopy(e, safetyCopy!);
    throw new RestoreError(`${sentence(errorText(e))} Your progress on this phone is unchanged.`, safetyCopy);
  }
  // From here learner.db holds the backup. An older one is brought up to this version's schema.
  try {
    await initLearner(learner);
    const check = await learner.getAllAsync<{ quick_check: string }>('PRAGMA quick_check');
    const result = check.map((c) => c.quick_check).join('\n');
    if (result !== 'ok') throw new Error(`your learning data now fails its check (${result.split('\n')[0]})`);
  } catch (e) {
    throw afterCopy(e, safetyCopy!);
  }
  return { safetyCopy: safetyCopy! };
}

/** A failure once learner.db already holds the backup. */
function afterCopy(e: unknown, safetyCopy: string): RestoreError {
  return new RestoreError(
    `The copy was restored, but ${sentence(errorText(e))} Your progress from before is in "${safetyCopy}". ${DB_HELP}`,
    safetyCopy,
  );
}

/** Drops a picked backup the learner chose not to restore. */
export async function discardBackup(_picked: PickedBackup): Promise<void> {
  removeImportCopy(false);
}
