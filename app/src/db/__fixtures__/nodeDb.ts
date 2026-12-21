/// <reference types="node" />
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * An in-memory SQLite database behind the subset of expo-sqlite's SQLiteDatabase API that
 * src/db uses, so the real SQL runs in Jest. withExclusiveTransactionAsync is BEGIN/COMMIT on
 * the same connection, rolling back when the task throws.
 * `path` opens a file instead (e.g. a backup written by a test).
 * Not modelled: expo-sqlite's withExclusiveTransactionAsync runs the task on a separate
 * connection opened for it, with a deferred BEGIN, so locking between that connection and the
 * main one (what busy_timeout is for) is only exercised on a device.
 */
export function nodeDb(path = ':memory:'): SQLiteDatabase & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  const args = (params: unknown[]) => params as SQLInputValue[];
  const api = {
    raw,
    async execAsync(sql: string) {
      raw.exec(sql);
    },
    async runAsync(sql: string, ...params: unknown[]) {
      const r = raw.prepare(sql).run(...args(params));
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async getFirstAsync(sql: string, ...params: unknown[]) {
      return raw.prepare(sql).get(...args(params)) ?? null;
    },
    async getAllAsync(sql: string, ...params: unknown[]) {
      return raw.prepare(sql).all(...args(params));
    },
    async closeAsync() {
      raw.close();
    },
    /** The whole database as bytes (VACUUM INTO a temp file, read back). */
    async serializeAsync() {
      const dir = mkdtempSync(join(tmpdir(), 'dizla-ser-'));
      try {
        const out = join(dir, 'db');
        raw.exec(`VACUUM INTO '${out}'`);
        return new Uint8Array(readFileSync(out));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async withExclusiveTransactionAsync(task: (txn: unknown) => Promise<void>) {
      raw.exec('BEGIN EXCLUSIVE');
      try {
        await task(api);
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return api as unknown as SQLiteDatabase & { raw: DatabaseSync };
}
