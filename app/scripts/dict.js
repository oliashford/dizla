#!/usr/bin/env node
// `npm run dict`: validate the content packs (app-content/core and app-content/scenarios) against the built dictionary, then install it for
// bundling: assets/dictionary.db plus the generated src/db/dictionaryVersion.ts naming the
// device copy after its sha256 (both gitignored). Both are written atomically (temp + rename).
// Then regenerates src/learn/englishWords.ts from its English glosses (committed; Ruling 52b).
// Build the dictionary first with tools/dictionary/build.py (see tools/dictionary/README.md).
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { writeEnglishWords } = require('./build-english-words');
const { versionModuleSource } = require('./dictVersion');

const app = path.resolve(__dirname, '..');
const repo = path.resolve(app, '..');
const db = path.join(repo, 'tools/dictionary/data/dictionary.db');
const venvPython = path.join(repo, 'tools/dictionary/.venv/bin/python');
const python = fs.existsSync(venvPython) ? venvPython : 'python3';
// Core before scenarios: a scenario may use any core pack (the validator takes them all as context).
const packDirs = ['app-content/core', 'app-content/scenarios'].map((d) => path.join(repo, d));
const assetDest = path.join(app, 'assets', 'dictionary.db');
const versionDest = path.join(app, 'src', 'db', 'dictionaryVersion.ts');

function fail(message) {
  console.error(`npm run dict: ${message}`);
  process.exit(1);
}

/** Write via a temp file in the same directory, then rename over the target. */
function installAtomically(dest, write) {
  const tmp = `${dest}.tmp-${process.pid}`;
  try {
    write(tmp);
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    fail(`could not write ${path.relative(repo, dest)}: ${e.message}`);
  }
}

if (!fs.existsSync(db)) fail(`${db} not found; build it with tools/dictionary/build.py first.`);
const packs = packDirs
  .filter((dir) => fs.existsSync(dir))
  .flatMap((dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f)));
if (packs.length === 0) fail(`no content packs in ${packDirs.map((d) => path.relative(repo, d)).join(' or ')}.`);

const r = spawnSync(python, ['-I', path.join(repo, 'tools/dictionary/validate_packs.py'), db, ...packs], {
  cwd: repo,
  stdio: 'inherit',
});
if (r.error) fail(`could not run ${python}: ${r.error.message}`);
if (r.status !== 0) fail(`pack validation failed (exit ${r.status}); nothing installed.`);

const bytes = fs.readFileSync(db);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

// Asset first, then the version module that names it: a crash in between leaves the old name,
// which only means the device keeps its old copy until the next successful run.
installAtomically(assetDest, (tmp) => fs.writeFileSync(tmp, bytes));
installAtomically(versionDest, (tmp) => fs.writeFileSync(tmp, versionModuleSource(sha256, bytes.length)));

console.log(`Installed ${path.relative(repo, db)} -> ${path.relative(repo, assetDest)} (${bytes.length} bytes)`);
console.log(`sha256 ${sha256}; device copy ${require('./dictVersion').dictFileName(sha256)}`);

let englishBytes;
try {
  englishBytes = writeEnglishWords(db);
} catch (e) {
  fail(`could not write src/learn/englishWords.ts: ${e.message}`);
}
console.log(`Wrote app/src/learn/englishWords.ts (${englishBytes} bytes); commit it if it changed.`);
