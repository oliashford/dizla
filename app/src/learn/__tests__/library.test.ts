import { filterLibrary, isWeak, resolveMine, topicsLine } from '../library';
import { item } from '../__fixtures__/item';

const conta = item({ id: 'a-conta', pt: 'a conta', en: ['the bill'], gender: 'f', topicIds: ['restaurant'] });
const comboio = item({ id: 'o-comboio', pt: 'o comboio', en: ['the train'], topicIds: ['travel'] });
const pedir = item({ id: 'pedir', pt: 'pedir', en: ['to order'], pos: 'verb', gender: null, topicIds: ['restaurant'] });
const fresco = item({ id: 'fresco', pt: 'fresco', en: ['fresh'], pos: 'adj', gender: null, topicIds: ['butcher'] });
const contaPf = item({
  id: 'a-conta-por-favor', pt: 'a conta, por favor', en: ['the bill, please'],
  kind: 'phrase', pos: 'other', gender: null, topicIds: ['restaurant'],
});
const all = [pedir, contaPf, comboio, fresco, conta];

const none = { pos: 'all', topicId: null, query: '' } as const;

describe('resolveMine', () => {
  it('keeps items in Mine and reports ids it cannot resolve', () => {
    const r = resolveMine(all, new Set(['a-conta', 'pedir', 'gone-item']));
    expect(r.items).toEqual([pedir, conta]);
    expect(r.unknown).toEqual(['gone-item']);
  });
});

describe('filterLibrary', () => {
  it('lists everything alphabetically, ignoring the article', () => {
    expect(filterLibrary(all, none).map((i) => i.pt)).toEqual([
      'o comboio', 'a conta', 'a conta, por favor', 'fresco', 'pedir',
    ]);
  });

  it('filters by part of speech; phrases sit under Other', () => {
    expect(filterLibrary(all, { ...none, pos: 'noun' })).toEqual([comboio, conta]);
    expect(filterLibrary(all, { ...none, pos: 'verb' })).toEqual([pedir]);
    expect(filterLibrary(all, { ...none, pos: 'adj' })).toEqual([fresco]);
    expect(filterLibrary(all, { ...none, pos: 'other' })).toEqual([contaPf]);
  });

  it('filters by topic, combined with the chip', () => {
    expect(filterLibrary(all, { ...none, topicId: 'restaurant' })).toEqual([conta, contaPf, pedir]);
    expect(filterLibrary(all, { ...none, topicId: 'restaurant', pos: 'noun' })).toEqual([conta]);
  });

  it('searches English or Portuguese within the filters, in search rank order', () => {
    expect(filterLibrary(all, { ...none, query: 'bill' })).toEqual([conta, contaPf]);
    expect(filterLibrary(all, { ...none, query: 'bill', pos: 'other' })).toEqual([contaPf]);
    expect(filterLibrary(all, { ...none, query: 'comboio', topicId: 'restaurant' })).toEqual([]);
  });

  it('treats a blank query as no search', () => {
    expect(filterLibrary(all, { ...none, query: '   ' })).toHaveLength(5);
  });
});

describe('isWeak (the quiet ● marker)', () => {
  const ok = { level: 2, due: 0 } as const;
  it('is false when every skill is at level 2 or more', () => {
    expect(isWeak({ hear: ok, say: { level: 4, due: 0 }, understand: { level: 3, due: 0 } })).toBe(false);
  });
  it('is true when any skill is at level 1 or 0', () => {
    expect(isWeak({ hear: ok, say: { level: 1, due: 0 }, understand: ok })).toBe(true);
    expect(isWeak({ hear: { level: 0, due: 0 }, say: ok, understand: ok })).toBe(true);
  });
  it('ignores skills never practised (Ruling 23)', () => {
    expect(isWeak({ hear: ok, say: ok })).toBe(false);
    expect(isWeak({ say: { level: 1, due: 0 } })).toBe(true);
    expect(isWeak({})).toBe(false);
    expect(isWeak(undefined)).toBe(false);
  });
});

describe('topicsLine', () => {
  const topics = [{ id: 'restaurant', name: 'At the restaurant' }, { id: 'travel', name: 'Travel' }];
  it('names the one topic', () => {
    expect(topicsLine(['travel'], topics)).toBe('in topic: Travel');
  });
  it('names several topics in Topics order', () => {
    expect(topicsLine(['travel', 'restaurant'], topics)).toBe('in topics: At the restaurant · Travel');
  });
  it('throws on a topic id it does not know', () => {
    expect(() => topicsLine(['moon'], topics)).toThrow(/moon/);
  });
});
