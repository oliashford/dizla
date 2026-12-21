#!/usr/bin/env node
// `npm run dict`: validate the topic packs against the built dictionary, then copy the
// dictionary into assets/ for bundling (assets/dictionary.db is gitignored).
// Build the dictionary first with tools/dictionary/build.py (see tools/dictionary/README.md).
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const repo = path.resolve(__dirname, '..', '..');
const db = path.join(repo, 'tools/dictionary/data/dictionary.db');
const venvPython = path.join(repo, 'tools/dictionary/.venv/bin/python');
const python = fs.existsSync(venvPython) ? venvPython : 'python3';
const topicsDir = path.join(repo, 'app-content/topics');
const packs = fs.readdirSync(topicsDir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(topicsDir, f));
const dest = path.join(__dirname, '..', 'assets', 'dictionary.db');

function fail(message) {
  console.error(`npm run dict: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(db)) fail(`${db} not found; build it with tools/dictionary/build.py first.`);
if (packs.length === 0) fail(`no topic packs in ${topicsDir}.`);

const r = spawnSync(python, ['-I', path.join(repo, 'tools/dictionary/validate_packs.py'), db, ...packs], {
  cwd: repo,
  stdio: 'inherit',
});
if (r.error) fail(`could not run ${python}: ${r.error.message}`);
if (r.status !== 0) fail(`pack validation failed (exit ${r.status}); assets/dictionary.db not updated.`);

fs.copyFileSync(db, dest);
console.log(`Copied ${path.relative(repo, db)} -> ${path.relative(repo, dest)} (${fs.statSync(dest).size} bytes)`);
