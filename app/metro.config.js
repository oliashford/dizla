// Learn more https://docs.expo.io/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// The shipped dictionary (assets/dictionary.db) is bundled as an asset.
config.resolver.assetExts.push('db');

// Topic packs live outside the app root (../app-content/topics/*.json, imported by src/content/packs.ts).
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../app-content')];

module.exports = config;
