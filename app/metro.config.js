// Learn more https://docs.expo.io/guides/customizing-metro
const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// The shipped dictionary (assets/dictionary.db) is bundled as an asset.
config.resolver.assetExts.push('db');

// Content packs live outside the app root (../app-content/{core,scenarios}/*.json, imported by src/content/packs.ts).
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../app-content')];

// The dictionary and its generated version module come from `npm run dict` (both gitignored).
// Fail here, with what to do, rather than with a bare "unable to resolve" mid-bundle.
for (const generated of ['assets/dictionary.db', 'src/db/dictionaryVersion.ts']) {
  if (!fs.existsSync(path.join(__dirname, generated))) {
    throw new Error(`${generated} is missing: run \`npm run dict\` in app/ (needs tools/dictionary/data/dictionary.db).`);
  }
}

module.exports = config;
