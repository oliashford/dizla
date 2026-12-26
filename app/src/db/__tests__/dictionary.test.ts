import { nodeDb } from '../__fixtures__/nodeDb';
import { dictionaryCopyAction, formsOf, lemmaForForm, lookupLemma, staleDictionaryFiles, verbReadings } from '../dictionary';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { dictFileName, versionModuleSource } = require('../../../scripts/dictVersion');

// openDictionary is device-only (asset import); these tests run the query functions on a
// small in-memory copy of the build.py schema.
jest.mock('expo-sqlite', () => ({ importDatabaseFromAssetAsync: jest.fn(), openDatabaseAsync: jest.fn() }));
jest.mock('../../../assets/dictionary.db', () => 1, { virtual: true });
jest.mock('../dictionaryVersion', () => ({ DICT_FILE: 'dictionary-0123456789ab.db', DICT_SHA256: '0123456789ab', DICT_BYTES: 1 }), {
  virtual: true,
});
jest.mock('expo-file-system', () => ({ Directory: jest.fn(), File: jest.fn() }));

const SCHEMA = `
CREATE TABLE lemma (id INTEGER PRIMARY KEY, word TEXT NOT NULL, pos TEXT NOT NULL CHECK (pos IN ('noun','verb','adj','other')),
  gender TEXT CHECK (gender IN ('m','f','mf')), senses TEXT NOT NULL, search_en TEXT NOT NULL, search_pt TEXT NOT NULL);
CREATE TABLE form (form TEXT NOT NULL, lemma_id INTEGER NOT NULL REFERENCES lemma(id), tags TEXT NOT NULL);
`;

function fixture() {
  const db = nodeDb();
  db.raw.exec(SCHEMA);
  const lemma = db.raw.prepare('INSERT INTO lemma (id, word, pos, gender, senses, search_en, search_pt) VALUES (?, ?, ?, ?, ?, ?, ?)');
  lemma.run(10, 'comboio', 'noun', 'm', '["train","convoy"]', 'train\nconvoy', 'comboio');
  // Same word, several rows: an adj with a lower id than the noun rows, two nouns.
  lemma.run(19, 'baliza', 'adj', null, '["adj sense"]', '', 'baliza');
  lemma.run(21, 'baliza', 'noun', 'mf', '["baton twirler"]', '', 'baliza');
  lemma.run(20, 'baliza', 'noun', 'f', '["boundary","buoy, marker","goal"]', '', 'baliza');
  lemma.run(30, 'jantar', 'verb', null, '["to dine"]', '', 'jantar');
  lemma.run(31, 'jantar', 'noun', 'm', '["dinner"]', '', 'jantar');
  lemma.run(40, 'ótica', 'noun', 'f', '["optics"]', '', 'otica');
  lemma.run(50, 'casa', 'noun', 'f', '["house"]', '', 'casa');
  lemma.run(51, 'casar', 'verb', null, '["to marry"]', '', 'casar');
  lemma.run(60, 'ser', 'verb', null, '["to be"]', '', 'ser');
  lemma.run(61, 'ir', 'verb', null, '["to go"]', '', 'ir');
  lemma.run(70, 'Lisboa', 'noun', 'f', '["Lisbon"]', '', 'lisboa');
  const form = db.raw.prepare('INSERT INTO form (form, lemma_id, tags) VALUES (?, ?, ?)');
  form.run('comboios', 10, '["plural"]');
  form.run('óptica', 40, '["pre-AO90"]');
  form.run('casa', 51, '["third-person","singular","present","indicative"]');
  form.run('fui', 61, '["first-person","preterite","singular"]');
  form.run('fui', 60, '["first-person","preterite","singular"]');
  form.run('jantares', 31, '["plural"]');
  form.run('jantei', 30, '["first-person","preterite","singular"]');
  return db;
}

describe('lookupLemma', () => {
  it('returns senses, gender and pos for a word', async () => {
    expect(await lookupLemma(fixture(), 'comboio')).toEqual({ senses: ['train', 'convoy'], gender: 'm', pos: 'noun' });
  });
  it('returns null for an unknown word', async () => {
    expect(await lookupLemma(fixture(), 'xyz')).toBeNull();
  });
  it('prefers a noun over other POS, then the lowest id', async () => {
    expect(await lookupLemma(fixture(), 'baliza')).toEqual({
      senses: ['boundary', 'buoy, marker', 'goal'], gender: 'f', pos: 'noun',
    });
    expect(await lookupLemma(fixture(), 'jantar')).toMatchObject({ pos: 'noun', senses: ['dinner'] });
  });
  it('takes a pos to pick a specific row', async () => {
    expect(await lookupLemma(fixture(), 'jantar', 'verb')).toEqual({ senses: ['to dine'], gender: null, pos: 'verb' });
  });
  it('fails loudly on malformed senses', async () => {
    const db = fixture();
    db.raw.exec(`INSERT INTO lemma VALUES (99, 'mau', 'adj', NULL, '{"x":1}', '', 'mau')`);
    await expect(lookupLemma(db, 'mau')).rejects.toThrow(/lemma 99 \(mau\): senses/);
  });
});

describe('case', () => {
  it('lookupLemma and lemmaForForm fall back to the lowercased input', async () => {
    expect(await lookupLemma(fixture(), 'Comboio')).toMatchObject({ pos: 'noun', gender: 'm' });
    expect(await lemmaForForm(fixture(), 'Comboios')).toBe('comboio');
  });
  it('an exact capitalised lemma still matches as written', async () => {
    expect(await lookupLemma(fixture(), 'Lisboa')).toMatchObject({ senses: ['Lisbon'] });
    expect(await lemmaForForm(fixture(), 'Lisboa')).toBe('Lisboa');
  });
});

describe('lemmaForForm', () => {
  it('resolves an inflected form', async () => {
    expect(await lemmaForForm(fixture(), 'comboios')).toBe('comboio');
  });
  it('resolves a pre-AO90 spelling to its AO90 lemma', async () => {
    expect(await lemmaForForm(fixture(), 'óptica')).toBe('ótica');
  });
  it('resolves a lemma to itself, even when it is also a form of another lemma', async () => {
    expect(await lemmaForForm(fixture(), 'casa')).toBe('casa');
  });
  it('picks an ambiguous form deterministically (same POS: lowest id)', async () => {
    expect(await lemmaForForm(fixture(), 'fui')).toBe('ser');
  });
  it('returns null for an unknown form', async () => {
    expect(await lemmaForForm(fixture(), 'xyz')).toBeNull();
  });
});

describe('formsOf', () => {
  it('lists the forms of the picked lemma, or of the given pos', async () => {
    expect(await formsOf(fixture(), 'jantar')).toEqual([{ form: 'jantares', tags: '["plural"]' }]);
    expect(await formsOf(fixture(), 'jantar', 'verb')).toEqual([
      { form: 'jantei', tags: '["first-person","preterite","singular"]' },
    ]);
  });
  it('returns [] for an unknown lemma', async () => {
    expect(await formsOf(fixture(), 'xyz')).toEqual([]);
  });
});

describe('verbReadings', () => {
  it('every verb form row of a word (any verb lemma), and whether the word is also a lemma of another kind', async () => {
    const fui = await verbReadings(fixture(), 'fui');
    expect(fui.rows.map((r) => r.tags).sort()).toEqual(['["first-person","preterite","singular"]', '["first-person","preterite","singular"]']);
    expect(fui.otherWord).toBe(false);
    const casa = await verbReadings(fixture(), 'Casa');
    expect(casa.rows).toEqual([{ form: 'casa', tags: '["third-person","singular","present","indicative"]' }]);
    expect(casa.otherWord).toBe(true);
  });
  it('an unknown word: no rows', async () => {
    expect(await verbReadings(fixture(), 'xyz')).toEqual({ rows: [], otherWord: false });
  });
});

describe('dictionary file versioning (Ruling 17)', () => {
  const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

  it('names the device copy after the first 12 hex of the sha256', () => {
    expect(dictFileName(sha)).toBe('dictionary-a1b2c3d4e5f6.db');
    expect(() => dictFileName('not-a-hash')).toThrow(/sha256/);
  });

  it('generates a module exporting the file name and the full hash', () => {
    const src: string = versionModuleSource(sha, 58507264);
    expect(src).toContain(`export const DICT_SHA256 = '${sha}';`);
    expect(src).toContain('export const DICT_BYTES = 58507264;');
    expect(src).toContain(`export const DICT_FILE = 'dictionary-a1b2c3d4e5f6.db';`);
    expect(src).toMatch(/npm run dict/);
  });

  it('rejects a byte size that is not a positive integer', () => {
    expect(() => versionModuleSource(sha, 0)).toThrow(/bytes/);
    expect(() => versionModuleSource(sha, 1.5)).toThrow(/bytes/);
  });

  it('decides what to do with an existing device copy by its size', () => {
    expect(dictionaryCopyAction({ exists: true, size: 100 }, 100)).toBe('keep');
    expect(dictionaryCopyAction({ exists: true, size: 40 }, 100)).toBe('replace'); // truncated by a killed copy
    expect(dictionaryCopyAction({ exists: true, size: 0 }, 100)).toBe('replace');
    expect(dictionaryCopyAction({ exists: false, size: 0 }, 100)).toBe('import');
  });

  it('selects every other dictionary copy and its sidecars for deletion, and nothing else', () => {
    const current = dictFileName(sha);
    const names = [
      current, `${current}-journal`, 'dictionary.db', 'dictionary.db-journal', 'dictionary-000000000000.db',
      'dictionary-000000000000.db-wal', 'learner.db', 'learner.db-wal', 'dictionary-notes.txt', 'mydictionary.db',
    ];
    expect(staleDictionaryFiles(names, current)).toEqual([
      'dictionary-000000000000.db', 'dictionary-000000000000.db-wal', 'dictionary.db', 'dictionary.db-journal',
    ]);
  });
});
