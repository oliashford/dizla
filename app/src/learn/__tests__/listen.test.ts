import { ITEMS } from '../../content/packs';
import { matchesMeaning, STOPWORDS } from '../listen';
import type { Item } from '../types';

function item(pt: string, en: string[], extra: Partial<Item> = {}): Item {
  return { id: pt, pt, en, kind: 'word', pos: 'noun', gender: null, topicIds: [], ...extra };
}

const conta = item('a conta', ['the bill'], { gender: 'f' });
const ementa = item('a ementa', ['the menu'], { gender: 'f' });
const jogar = item('jogar', ['to play (a game)'], { pos: 'verb' });

describe('matchesMeaning (brief cases)', () => {
  it('"bill" and "the bill" match a conta', () => {
    expect(matchesMeaning('bill', conta)).toBe(true);
    expect(matchesMeaning('the bill', conta)).toBe(true);
  });
  it('"menu" matches a ementa', () => expect(matchesMeaning('menu', ementa)).toBe(true));
  it('"play" matches jogar', () => expect(matchesMeaning('play', jogar)).toBe(true));
  it('"train" does not match a conta', () => expect(matchesMeaning('train', conta)).toBe(false));
  it('empty input is false', () => expect(matchesMeaning('', conta)).toBe(false));
});

describe('matchesMeaning (normalisation)', () => {
  it('whitespace-only input is false', () => expect(matchesMeaning('   \t ', conta)).toBe(false));
  it('ignores case, accents, punctuation and extra spaces', () => {
    expect(matchesMeaning('  The   BILL! ', conta)).toBe(true);
    expect(matchesMeaning('café', item('o café', ['coffee', 'café']))).toBe(true);
  });
  it('strips a leading a/an/to from typed text', () => {
    expect(matchesMeaning('a bill', conta)).toBe(true);
    expect(matchesMeaning('to play', jogar)).toBe(true);
    expect(matchesMeaning('an apple', item('a maçã', ['apple']))).toBe(true);
  });
  it('ignores the parenthetical note, and accepts it too', () => {
    expect(matchesMeaning('play', jogar)).toBe(true);
    expect(matchesMeaning('play a game', jogar)).toBe(true);
    expect(matchesMeaning('to play (a game)', jogar)).toBe(true);
    expect(matchesMeaning('play game', jogar)).toBe(true);
  });
  it('matches any of several senses', () => {
    const it2 = item('o prato', ['the plate', 'the dish']);
    expect(matchesMeaning('dish', it2)).toBe(true);
    expect(matchesMeaning('plate', it2)).toBe(true);
  });
  it('multi-word typed text needs every content word in one sense', () => {
    const it2 = item('o prato', ['the plate', 'the dish']);
    expect(matchesMeaning('plate dish', it2)).toBe(false);
    expect(matchesMeaning('the main course', item('o prato principal', ['the main course']))).toBe(true);
    expect(matchesMeaning('course', item('o prato principal', ['the main course']))).toBe(true);
    expect(matchesMeaning('main dish', item('o prato principal', ['the main course']))).toBe(false);
  });
  it('word order does not matter, but partial words do not match', () => {
    expect(matchesMeaning('course main', item('x', ['the main course']))).toBe(true);
    expect(matchesMeaning('bil', conta)).toBe(false);
  });
});

describe('matchesMeaning (false positives)', () => {
  it('a single stopword is false', () => {
    for (const w of ['the', 'a', 'an', 'to', 'of', 'and', 'or']) {
      expect(matchesMeaning(w, conta)).toBe(false);
      expect(matchesMeaning(w, item('x', ['the bill of the day']))).toBe(false);
    }
  });
  it('only stopwords is false', () => {
    expect(matchesMeaning('the a to', conta)).toBe(false);
  });
  it('sharing only a stopword with the gloss is false', () => {
    expect(matchesMeaning('the train', conta)).toBe(false);
    expect(matchesMeaning('to eat', jogar)).toBe(false);
    expect(matchesMeaning('a game of chess', item('x', ['a game of cards']))).toBe(false);
  });
  it('an extra wrong content word is false', () => {
    expect(matchesMeaning('bill train', conta)).toBe(false);
  });
  it('lists the stopwords explicitly', () => {
    expect([...STOPWORDS]).toEqual(expect.arrayContaining(['the', 'a', 'an', 'to', 'of', 'and', 'or']));
  });
});

describe('matchesMeaning against real pack data', () => {
  const LEAD = /^(the|to)\s+/i;
  it('has items to test', () => expect(ITEMS.length).toBeGreaterThan(50));

  it('every item matches its own glosses', () => {
    const failures = ITEMS.flatMap((i) => i.en.filter((g) => !matchesMeaning(g, i)).map((g) => `${i.pt}: ${g}`));
    expect(failures).toEqual([]);
  });
  it('every item matches its glosses without a leading the/to', () => {
    const failures = ITEMS.flatMap((i) =>
      i.en.filter((g) => !matchesMeaning(g.replace(LEAD, ''), i)).map((g) => `${i.pt}: ${g}`),
    );
    expect(failures).toEqual([]);
  });
  it('an unrelated gloss from another item never matches', () => {
    const content = (g: string) =>
      g
        .replace(/\(.*?\)/g, ' ')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w && !STOPWORDS.has(w));
    const failures: string[] = [];
    ITEMS.forEach((i, idx) => {
      const own = new Set(i.en.flatMap(content));
      const other = ITEMS.slice(idx + 1)
        .concat(ITEMS.slice(0, idx))
        .find((o) => o.en.every((g) => content(g).length > 0 && content(g).every((w) => !own.has(w))));
      if (!other) throw new Error(`no unrelated item found for ${i.pt}`);
      if (matchesMeaning(other.en[0], i)) failures.push(`${i.pt} accepted "${other.en[0]}"`);
    });
    expect(failures).toEqual([]);
  });
});
