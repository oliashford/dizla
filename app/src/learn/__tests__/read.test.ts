import { item } from '../__fixtures__/item';
import { wrongAnswers } from '../candidates';
import { blankless, firstLetterHint, readOptions } from '../read';
import type { Item } from '../types';

const noun = (id: string, en: string, topicIds = ['shops']): Item => item({ id, pt: id.replace(/-/g, ' '), en: [en], topicIds, gender: 'f' });

describe('readOptions (Read step 1)', () => {
  const target = noun('a-conta', 'the bill');
  const pool = [
    target,
    noun('a-ementa', 'the menu'),
    noun('a-mesa', 'the table'),
    noun('o-prato', 'the dish'),
    noun('a-sopa', 'the soup'),
    noun('o-comboio', 'the train', ['travel']),
    noun('o-bilhete', 'the ticket', ['travel']),
  ];

  it('the item’s first gloss plus 3 first glosses of its wrongAnswers, the round’s topic first', () => {
    const options = readOptions(target, 'shops', 's-x', pool);
    expect(options).toHaveLength(4);
    expect(options).toContain('the bill');
    expect([...options].sort()).toEqual(['the bill', 'the dish', 'the menu', 'the table']);
    // Every other option belongs to an item wrongAnswers lists.
    const wrong = new Set(wrongAnswers(target, pool));
    for (const en of options.filter((e) => e !== 'the bill')) expect(wrong.has(pool.find((i) => i.en[0] === en)!.pt)).toBe(true);
  });

  it('tops up from the item’s own topics, then any; mixed uses the item’s own topic', () => {
    const t = noun('a-conta', 'the bill', ['shops']);
    const items = [t, noun('o-comboio', 'the train', ['travel']), noun('a-mesa', 'the table', ['shops']), noun('o-golo', 'the goal', ['football']), noun('o-bilhete', 'the ticket', ['travel'])];
    expect([...readOptions(t, 'travel', 's-x', items)].sort()).toEqual(['the bill', 'the table', 'the ticket', 'the train']);
    expect(readOptions(t, 'mixed', 's-x', items)).toContain('the table');
  });

  it('never an item sharing the target’s meaning, nor the same English twice', () => {
    const golo = noun('o-golo', 'the goal (scored)');
    const items = [golo, noun('a-baliza', 'the goal (posts and net)'), noun('a-mesa', 'the table'), noun('a-mesa-2', 'The table.'), noun('o-prato', 'the dish'), noun('a-sopa', 'the soup')];
    const options = readOptions(golo, 'shops', 's-x', items);
    expect(options).not.toContain('the goal (posts and net)');
    expect(options.filter((e) => e.toLowerCase().includes('table'))).toHaveLength(1);
  });

  it('is the same order every time for the same sentence; the right one moves between sentences of one item', () => {
    expect(readOptions(target, 'shops', 's-a', pool)).toEqual(readOptions(target, 'shops', 's-a', pool));
    const places = new Set(['s-1', 's-2', 's-3', 's-4', 's-5', 's-6'].map((sid) => readOptions(target, 'shops', sid, pool).indexOf('the bill')));
    expect(places.size).toBeGreaterThan(1);
  });

  it('a frame’s blank is never shown', () => {
    const frame = item({ id: 'queria', pt: 'Queria ___, se faz favor.', en: ["I'd like ___, please."], kind: 'phrase', type: 'frame', pos: 'other', gender: null, topicIds: ['shops'] });
    const options = readOptions(frame, 'shops', 's-x', [frame, ...pool]);
    expect(options).toContain("I'd like …, please.");
    expect(options.some((e) => e.includes('_'))).toBe(false);
  });

  it('throws when there are fewer than 3 wrong answers', () => {
    expect(() => readOptions(target, 'shops', 's-x', [target, noun('a-mesa', 'the table')])).toThrow(/readOptions/);
  });
});

describe('firstLetterHint (Read: the typed-meaning hint)', () => {
  it('the first letter of the first gloss, after a leading the/a/an/to', () => {
    expect(firstLetterHint(item({ id: 'a-conta', pt: 'a conta', en: ['the bill', 'the check'] }))).toBe('Hint: it starts with "b".');
    expect(firstLetterHint(item({ id: 'ter', pt: 'ter', en: ['to have'], pos: 'verb' }))).toBe('Hint: it starts with "h".');
    expect(firstLetterHint(item({ id: 'mas', pt: 'mas', en: ['but'], pos: 'other' }))).toBe('Hint: it starts with "b".');
    expect(firstLetterHint(item({ id: 'x', pt: 'x', en: ["I'd like ___, please."], pos: 'other' }))).toBe('Hint: it starts with "i".');
  });

  it('a gloss that is only the/a/to keeps its own first letter', () => {
    expect(firstLetterHint(item({ id: 'a', pt: 'a', en: ['to'], pos: 'other' }))).toBe('Hint: it starts with "t".');
  });
});

describe('blankless', () => {
  it('shows a blank as …', () => {
    expect(blankless('Where is ___?')).toBe('Where is …?');
    expect(blankless('the bill')).toBe('the bill');
  });
});

describe('the shipped packs', () => {
  it('every item with a sentence gets 4 Read options, none with a blank', () => {
    const { ITEMS, sentencesFor } = jest.requireActual('../../content/packs') as typeof import('../../content/packs');
    for (const it of ITEMS.filter((i) => sentencesFor(i.id).length > 0)) {
      for (const topic of [...it.topicIds, 'mixed']) {
        const options = readOptions(it, topic, 's-x');
        expect(options).toHaveLength(4);
        expect(options.some((e) => e.includes('_'))).toBe(false);
      }
    }
  });
});
