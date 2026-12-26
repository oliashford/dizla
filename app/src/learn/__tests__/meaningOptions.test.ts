import type { Sentence } from '../../content/packs';
import { item } from '../__fixtures__/item';
import { meaningOptions, ptOptions } from '../meaningOptions';

const s = (id: string, topicId: string, teaches: string[], en = `en ${id}`): Sentence => ({ id, pt: `pt ${id}`, en, teaches, topicId, band: 'short' });
const card = item({ id: 'c', pt: 'c' });

describe('meaningOptions (ruling 2)', () => {
  it('the target English plus 3 from the same topic that do not teach the item', () => {
    const target = s('t', 'shops', ['c']);
    const all = [target, s('a', 'shops', ['x']), s('b', 'shops', ['c', 'y']), s('d', 'shops', ['y']), s('e', 'shops', ['z']), s('f', 'other', ['q'])];
    const options = meaningOptions(target, card, 'shops', all);
    expect([...options].sort()).toEqual(['en a', 'en d', 'en e', 'en t']);
  });

  it('tops up from the target sentence’s own pack, then from any pack', () => {
    const target = s('t', 'pack', ['c']);
    const all = [s('z', 'far', ['q']), target, s('a', 'topic', ['x']), s('b', 'pack', ['y']), s('d', 'far2', ['y'])];
    expect([...meaningOptions(target, card, 'topic', all)].sort()).toEqual(['en a', 'en b', 'en t', 'en z']);
  });

  it('never repeats an English text, nor uses the target’s', () => {
    const target = s('t', 'shops', ['c'], 'Same.');
    const all = [target, s('a', 'shops', ['x'], 'same'), s('b', 'shops', ['x'], 'Other.'), s('d', 'shops', ['x'], 'other'), s('e', 'shops', ['x']), s('f', 'shops', ['x'])];
    const options = meaningOptions(target, card, 'shops', all);
    expect([...options].sort()).toEqual(['Other.', 'Same.', 'en e', 'en f']);
  });

  it('is the same order every time for the same sentence', () => {
    const target = s('t', 'shops', ['c']);
    const all = [target, s('a', 'shops', ['x']), s('b', 'shops', ['y']), s('d', 'shops', ['y'])];
    expect(meaningOptions(target, card, 'shops', all)).toEqual(meaningOptions(target, card, 'shops', all));
  });

  it('throws when the content has fewer than 3 distractors', () => {
    const target = s('t', 'shops', ['c']);
    expect(() => meaningOptions(target, card, 'shops', [target, s('a', 'shops', ['x'])])).toThrow(/distractor/);
  });
});

describe('ptOptions (Say step 1, ruling 4)', () => {
  it('the target Portuguese plus 3 from the same topic that do not teach the item, topped up the same way', () => {
    const target = s('t', 'pack', ['c']);
    const all = [s('z', 'far', ['q']), target, s('a', 'topic', ['x']), s('b', 'pack', ['y']), s('c2', 'topic', ['c']), s('d', 'far2', ['y'])];
    expect([...ptOptions(target, card, 'topic', all)].sort()).toEqual(['pt a', 'pt b', 'pt t', 'pt z']);
  });

  it('never repeats a Portuguese text (folded, punctuation ignored), nor uses the target’s', () => {
    const target = { ...s('t', 'shops', ['c']), pt: 'Tem mesa?' };
    const all = [target, { ...s('a', 'shops', ['x']), pt: 'tem mesa' }, s('b', 'shops', ['x']), s('d', 'shops', ['x']), s('e', 'shops', ['x'])];
    expect([...ptOptions(target, card, 'shops', all)].sort()).toEqual(['Tem mesa?', 'pt b', 'pt d', 'pt e']);
  });

  it('throws when the content has fewer than 3 distractors', () => {
    const target = s('t', 'shops', ['c']);
    expect(() => ptOptions(target, card, 'shops', [target, s('a', 'shops', ['x'])])).toThrow(/distractor/);
  });
});
