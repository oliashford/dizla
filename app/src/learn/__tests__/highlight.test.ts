import { item } from '../__fixtures__/item';
import { findHighlight } from '../highlight';

/** The highlighted text, or null. */
const hl = (sentence: string, it: Parameters<typeof findHighlight>[1]) => {
  const span = findHighlight(sentence, it);
  return span === null ? null : sentence.slice(span.start, span.end);
};

describe('findHighlight (Read: the card item inside its sentence)', () => {
  it('finds the item’s pt ignoring case, accents and punctuation', () => {
    expect(hl('Pode dar-me a conta, se faz favor?', item({ id: 'a-conta', pt: 'a conta' }))).toBe('a conta');
    expect(hl('A Estação é ali.', item({ id: 'a-estacao', pt: 'a estação' }))).toBe('A Estação');
    expect(hl('Onde fica a estacao?', item({ id: 'a-estacao', pt: 'a estação' }))).toBe('a estacao');
  });

  it('matches on word boundaries only', () => {
    // "a" is in "casa" and "obrigada", but only the word "a" counts.
    expect(hl('A casa é grande.', item({ id: 'casa', pt: 'casa', pos: 'other' }))).toBe('casa');
    expect(hl('Obrigada pela casa.', item({ id: 'a', pt: 'a', pos: 'other' }))).toBeNull();
    expect(hl('O pão é bom.', item({ id: 'pa', pt: 'pa', pos: 'other' }))).toBeNull();
  });

  it('a phrase highlights the whole run of words, across punctuation', () => {
    const chunk = item({ id: 'a-conta-por-favor', pt: 'a conta, por favor', kind: 'phrase', pos: 'other', gender: null });
    expect(hl('Boa noite. A conta por favor!', chunk)).toBe('A conta por favor');
    expect(hl('Queria a conta, por favor.', chunk)).toBe('a conta, por favor');
  });

  it('a verb highlights whichever listed form appears; the infinitive too', () => {
    const ter = item({ id: 'ter', pt: 'ter', pos: 'verb', gender: null, forms: ['tenho', 'tens', 'tem'] });
    expect(hl('Não tenho tempo.', ter)).toBe('tenho');
    expect(hl('Ela tem um cão.', ter)).toBe('tem');
    expect(hl('Vou ter tempo.', ter)).toBe('ter');
    expect(hl('Ele temia isso.', ter)).toBeNull();
  });

  it('a clitic after a hyphen does not hide the verb form', () => {
    const dar = item({ id: 'dar', pt: 'dar', pos: 'verb', gender: null, forms: ['dou', 'dá'] });
    expect(hl('Dá-me isso, se faz favor.', dar)).toBe('Dá');
    expect(hl('Pode dar-me isso?', dar)).toBe('dar');
  });

  it('a noun or phrase written with its article is found without it when the sentence uses another determiner', () => {
    expect(hl('Tem uma mesa para dois?', item({ id: 'a-mesa', pt: 'a mesa', gender: 'f' }))).toBe('mesa');
    const chunk = item({ id: 'a-carne-picada', pt: 'a carne picada', kind: 'phrase', pos: 'other', gender: null });
    expect(hl('Tem carne picada?', chunk)).toBe('carne picada');
  });

  it('a frame highlights from its first fixed words to its last, the filled slot included', () => {
    const queria = item({ id: 'queria', pt: 'Queria ___, se faz favor.', kind: 'phrase', type: 'frame', pos: 'other', gender: null });
    expect(hl('Boa tarde. Queria a conta, se faz favor.', queria)).toBe('Queria a conta, se faz favor');
    const onde = item({ id: 'onde-fica', pt: 'Onde fica ___?', kind: 'phrase', type: 'frame', pos: 'other', gender: null });
    expect(hl('Bom dia. Onde fica a farmácia?', onde)).toBe('Onde fica');
    // The slot needs a word: "Queria, se faz favor" does not fill it.
    expect(hl('Queria, se faz favor.', queria)).toBeNull();
  });

  it('an accent-exact match beats a folded one, whatever the pattern order', () => {
    // "é" folds to "e" ("and"); the exact pass finds "somos" first.
    const ser = item({ id: 'ser', pt: 'ser', pos: 'verb', gender: null, forms: ['sou', 'és', 'é', 'somos', 'são'] });
    expect(hl('Ela e eu somos de cá.', ser)).toBe('somos');
    expect(hl('É bom, mas é caro.', ser)).toBe('É');
  });

  it('a folded match still counts when no exact one is found', () => {
    const ser = item({ id: 'ser', pt: 'ser', pos: 'verb', gender: null, forms: ['sou', 'és', 'é'] });
    expect(hl('Ela e de ca.', ser)).toBe('e');
    expect(hl('Onde fica a estacao?', item({ id: 'a-estacao', pt: 'a estação' }))).toBe('a estacao');
  });

  it('the first occurrence wins', () => {
    const span = findHighlight('O pão e o pão.', item({ id: 'o-pao', pt: 'o pão' }));
    expect(span).toEqual({ start: 0, end: 5 });
  });

  it('nothing found is null, never a throw', () => {
    expect(hl('Quantas fatias quer?', item({ id: 'a-fatia', pt: 'a fatia', gender: 'f' }))).toBeNull();
  });
});
