import { displayEn, displayPt, spokenPt } from '../display';
import { item } from '../__fixtures__/item';

describe('displayPt', () => {
  it('prefixes a for a feminine noun', () => {
    expect(displayPt(item({ id: '1', pt: 'ementa', gender: 'f' }))).toBe('a ementa');
  });
  it('prefixes o for a masculine noun', () => {
    expect(displayPt(item({ id: '1', pt: 'comboio', gender: 'm' }))).toBe('o comboio');
  });
  it('prefixes o/a for an mf noun', () => {
    expect(displayPt(item({ id: '1', pt: 'estudante', gender: 'mf' }))).toBe('o/a estudante');
  });
  it('shows a verb as the bare infinitive', () => {
    expect(displayPt(item({ id: '1', pt: 'jogar', pos: 'verb', gender: null }))).toBe('jogar');
  });
  it('shows a noun of unknown gender with no article', () => {
    expect(displayPt(item({ id: '1', pt: 'futebol', gender: null }))).toBe('futebol');
  });
  it('leaves a phrase unchanged, even one starting with an article', () => {
    expect(
      displayPt(item({ id: '1', pt: 'a conta, por favor', kind: 'phrase', pos: 'other', gender: null })),
    ).toBe('a conta, por favor');
  });
  it('leaves pack text that already carries an article as written', () => {
    expect(displayPt(item({ id: '1', pt: 'a ementa', gender: 'f' }))).toBe('a ementa');
    expect(displayPt(item({ id: '1', pt: 'o comboio', gender: 'm' }))).toBe('o comboio');
    expect(displayPt(item({ id: '1', pt: 'uma mesa', gender: 'f' }))).toBe('uma mesa');
  });
  it('adds an article to a noun that merely starts with the letter a or o', () => {
    expect(displayPt(item({ id: '1', pt: 'água', gender: 'f' }))).toBe('a água');
    expect(displayPt(item({ id: '1', pt: 'osso', gender: 'm' }))).toBe('o osso');
  });
});

describe('displayEn', () => {
  it('joins senses with a middle dot', () => {
    expect(displayEn(item({ id: '1', pt: 'comboio', en: ['train', 'convoy'] }))).toBe('train · convoy');
  });
  it('shows a single sense as is', () => {
    expect(displayEn(item({ id: '1', pt: 'a conta', en: ['the bill'] }))).toBe('the bill');
  });
});

describe('spokenPt', () => {
  it('speaks what is shown, but never the written-out o/a of an mf noun', () => {
    expect(spokenPt(item({ id: '1', pt: 'comboio', gender: 'm' }))).toBe('o comboio');
    expect(spokenPt(item({ id: '1', pt: 'a ementa', gender: 'f' }))).toBe('a ementa');
    expect(spokenPt(item({ id: '1', pt: 'estudante', gender: 'mf' }))).toBe('estudante');
  });
});
