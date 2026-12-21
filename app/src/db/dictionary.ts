import { importDatabaseFromAssetAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import type { Gender, Pos } from '../learn/types';

/**
 * The shipped pt-PT dictionary (read-only; built by tools/dictionary/build.py, copied into
 * assets/ by `npm run dict`). Schema:
 *   lemma(id, word, pos noun|verb|adj|other, gender m|f|mf|NULL, senses JSON array (<= 3), search_en, search_pt)
 *   form(form, lemma_id, tags JSON array, e.g. ["plural"] or ["pre-AO90"])
 */

export type LemmaInfo = { senses: string[]; gender: Gender; pos: Pos };

const DB_NAME = 'dictionary.db';

let opening: Promise<SQLiteDatabase> | null = null;

/**
 * Opens the dictionary, copying it out of the app's assets on first use. One shared connection.
 * Note: the copy is not refreshed when the bundled asset changes (expo-sqlite only overwrites
 * with forceOverwrite); an app update that ships a new dictionary needs a versioned import.
 * A failure is rethrown with context and not cached, so a later call retries.
 */
export function openDictionary(): Promise<SQLiteDatabase> {
  if (opening === null) {
    opening = (async () => {
      await importDatabaseFromAssetAsync(DB_NAME, { assetId: require('../../assets/dictionary.db') });
      return openDatabaseAsync(DB_NAME);
    })().catch((e: unknown) => {
      opening = null;
      throw new Error(`Could not open the dictionary (${DB_NAME}): ${e instanceof Error ? e.message : String(e)}`);
    });
  }
  return opening;
}

/**
 * Several lemma rows can share a word (different POS or etymology). The pick is deterministic:
 * noun first, then verb, adj, other; among rows of one POS, the lowest id (the first in the
 * Wiktionary extract, which lists the main entry first).
 */
const POS_ORDER = `CASE pos WHEN 'noun' THEN 0 WHEN 'verb' THEN 1 WHEN 'adj' THEN 2 ELSE 3 END, id`;

type LemmaRow = { id: number; word: string; pos: Pos; gender: Gender; senses: string };

async function pickLemma(db: SQLiteDatabase, word: string, pos?: Pos): Promise<LemmaRow | null> {
  return pos === undefined
    ? db.getFirstAsync<LemmaRow>(`SELECT id, word, pos, gender, senses FROM lemma WHERE word = ? ORDER BY ${POS_ORDER} LIMIT 1`, word)
    : db.getFirstAsync<LemmaRow>(`SELECT id, word, pos, gender, senses FROM lemma WHERE word = ? AND pos = ? ORDER BY id LIMIT 1`, word, pos);
}

function parseSenses(row: LemmaRow): string[] {
  const senses: unknown = JSON.parse(row.senses);
  if (!Array.isArray(senses) || !senses.every((s) => typeof s === 'string')) {
    throw new Error(`dictionary lemma ${row.id} (${row.word}): senses is not a JSON array of strings`);
  }
  return senses;
}

/**
 * The dictionary entry for an exact lemma word (case and accents as stored), or null.
 * Without `pos`, picks by the rule above (noun, verb, adj, other; then lowest id).
 */
export async function lookupLemma(db: SQLiteDatabase, word: string, pos?: Pos): Promise<LemmaInfo | null> {
  const row = await pickLemma(db, word, pos);
  return row === null ? null : { senses: parseSenses(row), gender: row.gender, pos: row.pos };
}

/**
 * The lemma word for a word as met in text, or null.
 * - A word that is itself a lemma resolves to itself (so 'casa' -> 'casa', not the verb 'casar').
 * - Otherwise its form rows decide, including pre-AO90 spellings ('óptica' -> 'ótica');
 *   an ambiguous form picks its lemma by the POS rule above.
 */
export async function lemmaForForm(db: SQLiteDatabase, form: string): Promise<string | null> {
  const own = await db.getFirstAsync<{ word: string }>('SELECT word FROM lemma WHERE word = ? LIMIT 1', form);
  if (own !== null) return own.word;
  const row = await db.getFirstAsync<{ word: string }>(
    `SELECT l.word AS word FROM form f JOIN lemma l ON l.id = f.lemma_id WHERE f.form = ?
     ORDER BY CASE l.pos WHEN 'noun' THEN 0 WHEN 'verb' THEN 1 WHEN 'adj' THEN 2 ELSE 3 END, l.id LIMIT 1`,
    form,
  );
  return row?.word ?? null;
}

/**
 * The forms of a lemma (picked as in lookupLemma, or by `pos`), with their tags as the
 * stored JSON array string. [] when the lemma is unknown or has no forms.
 */
export async function formsOf(db: SQLiteDatabase, lemma: string, pos?: Pos): Promise<{ form: string; tags: string }[]> {
  const row = await pickLemma(db, lemma, pos);
  if (row === null) return [];
  return db.getAllAsync<{ form: string; tags: string }>('SELECT form, tags FROM form WHERE lemma_id = ? ORDER BY rowid', row.id);
}
