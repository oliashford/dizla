#!/usr/bin/env node
// Writes src/learn/englishWords.ts from the English glosses (lemma.search_en) of the built
// dictionary (Ruling 52b). Run by `npm run dict`; on its own: `node scripts/build-english-words.js`.
// `--check` writes nothing and exits 1 if the committed module differs from what it would write.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const { englishWords, englishWordsModuleSource } = require('./englishWords');

const app = path.resolve(__dirname, '..');
const repo = path.resolve(app, '..');
const DB = path.join(repo, 'tools/dictionary/data/dictionary.db');
const DEST = path.join(app, 'src', 'learn', 'englishWords.ts');

/** The module source for the dictionary at `db`. */
function buildEnglishWordsSource(db = DB) {
  if (!fs.existsSync(db)) throw new Error(`${db} not found; build it with tools/dictionary/build.py first.`);
  const conn = new DatabaseSync(db, { readOnly: true });
  try {
    const rows = conn.prepare('SELECT search_en FROM lemma').all();
    return englishWordsModuleSource(englishWords(rows.map((r) => r.search_en)));
  } finally {
    conn.close();
  }
}

/** Writes DEST atomically (temp + rename); returns its size in bytes. */
function writeEnglishWords(db = DB) {
  const source = buildEnglishWordsSource(db);
  const tmp = `${DEST}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, source);
    fs.renameSync(tmp, DEST);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return Buffer.byteLength(source);
}

module.exports = { buildEnglishWordsSource, writeEnglishWords };

if (require.main === module) {
  try {
    const rel = path.relative(repo, DEST);
    if (process.argv.includes('--check')) {
      const current = fs.existsSync(DEST) ? fs.readFileSync(DEST, 'utf8') : null;
      if (current !== buildEnglishWordsSource()) {
        console.error(`${rel} is out of date: run node scripts/build-english-words.js and commit it.`);
        process.exit(1);
      }
      console.log(`${rel} is current.`);
    } else {
      console.log(`Wrote ${rel} (${writeEnglishWords()} bytes)`);
    }
  } catch (e) {
    console.error(`build-english-words: ${e.message}`);
    process.exit(1);
  }
}
