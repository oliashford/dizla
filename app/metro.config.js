// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// The shipped dictionary (assets/dictionary.db) is bundled as an asset.
config.resolver.assetExts.push('db');

module.exports = config;
