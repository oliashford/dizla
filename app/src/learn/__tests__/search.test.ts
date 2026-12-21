import { fold, searchItems } from '../search';
import { item } from '../__fixtures__/item';

const pao = item({ id: 'pao', pt: 'o pão', en: ['the bread'] });
const conta = item({ id: 'conta', pt: 'a conta', en: ['the bill'], gender: 'f' });
const contaPf = item({
  id: 'conta-pf', pt: 'a conta, por favor', en: ['the bill, please'], kind: 'phrase', pos: 'other', gender: null,
});
const ementa = item({ id: 'ementa', pt: 'a ementa', en: ['the menu'], gender: 'f' });
const comboio = item({ id: 'comboio', pt: 'o comboio', en: ['the train'] });
const all = [pao, contaPf, conta, ementa, comboio];

describe('fold', () => {
  it('strips accents, lowercases and trims', () => {
    expect(fold('  Pão ')).toBe('pao');
    expect(fold('ESTAÇÃO')).toBe('estacao');
  });
});

describe('searchItems', () => {
  it('finds o pão from an accent-free query', () => {
    expect(searchItems(all, 'pao')).toEqual([pao]);
  });
  it('finds a conta from its English meaning', () => {
    expect(searchItems(all, 'bill')).toContain(conta);
  });
  it('ignores case', () => {
    expect(searchItems(all, 'EMENTA')).toEqual([ementa]);
  });
  it('matches word prefixes only, not the middle of words', () => {
    expect(searchItems(all, 'rain')).toEqual([]);
    expect(searchItems(all, 'trai')).toEqual([comboio]);
  });
  it('ranks results that start with the query first', () => {
    // "the bill" / "the bill, please" both have a word starting with "the";
    // query "a conta" starts both pts; the shorter, exact one ranks first.
    expect(searchItems(all, 'a conta')).toEqual([conta, contaPf]);
    const bread = item({ id: 'b', pt: 'o pão', en: ['bread'] });
    const breadPhrase = item({ id: 'bp', pt: 'queria pão', en: ['I would like bread'], kind: 'phrase', pos: 'other' });
    expect(searchItems([breadPhrase, bread], 'bread')).toEqual([bread, breadPhrase]);
  });
  it('returns nothing for a blank query', () => {
    expect(searchItems(all, '   ')).toEqual([]);
  });
});
