import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ITEMS } from '../../content/packs';
import { ENGLISH_WORDS } from '../englishWords';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { englishWords, englishWordsModuleSource } = require('../../../scripts/englishWords');

// The committed module is generated from the gitignored dictionary (tools/dictionary/data/dictionary.db)
// by `npm run dict`; `node scripts/build-english-words.js --check` compares it with the dictionary.
// Here, without the dictionary: the generator's rules, and that the module is exactly its output.
describe('englishWords generator (Ruling 52b)', () => {
  it('folds, splits on anything but a-z, keeps 4+ letters, dedupes and sorts', () => {
    expect(englishWords(['The Café (a drink)', 'butcher\u2019s shop; café', 'to be, an ox'])).toEqual(['butcher', 'cafe', 'drink', 'shop']);
  });
  it('fails loudly on a non-string gloss and on an empty or unfolded list', () => {
    expect(() => englishWords([null])).toThrow(/expected strings/);
    expect(() => englishWordsModuleSource([])).toThrow(/no words/);
    expect(() => englishWordsModuleSource(['Bread'])).toThrow(/not a folded word/);
  });
  it('the committed module is exactly what the generator writes for its own words', () => {
    const source = readFileSync(join(__dirname, '..', 'englishWords.ts'), 'utf8');
    const words = [...ENGLISH_WORDS];
    expect(words).toEqual(englishWords(words));
    expect(source).toBe(englishWordsModuleSource(words));
  });
  it('is the dictionary-sized list, with the everyday words a typo might land on', () => {
    expect(ENGLISH_WORDS.size).toBeGreaterThan(40000);
    for (const w of ['bread', 'break', 'drunk', 'desert', 'diner', 'wafer', 'rabbit', 'restaurant']) expect(ENGLISH_WORDS.has(w)).toBe(true);
    for (const w of ['rabit', 'restuarant', 'resturant', 'brekfast', 'tiket', 'sanwich']) expect(ENGLISH_WORDS.has(w)).toBe(false);
  });
  it('lists most pack gloss words of 4+ letters (Listen adds the pack words itself)', () => {
    const pack = new Set(ITEMS.flatMap((i) => englishWords(i.en)));
    const missing = [...pack].filter((w) => !ENGLISH_WORDS.has(w));
    expect(missing.length).toBeLessThan(pack.size / 10);
  });
});
