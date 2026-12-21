import { nodeDb } from '../__fixtures__/nodeDb';
import { formsOf, lemmaForForm, lookupLemma } from '../dictionary';

// openDictionary is device-only (asset import); these tests run the query functions on a
// small in-memory copy of the build.py schema.
jest.mock('expo-sqlite', () => ({ importDatabaseFromAssetAsync: jest.fn(), openDatabaseAsync: jest.fn() }));
jest.mock('../../../assets/dictionary.db', () => 1, { virtual: true });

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
