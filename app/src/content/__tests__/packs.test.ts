import { ITEMS, TOPICS, itemsFromPacks, type Pack } from '../packs';

const pack = (id: string, items: Pack['items']): Pack => ({ id, name: id, items });

describe('itemsFromPacks (Rulings 1 and 11)', () => {
  it('takes noun gender from the written article and keeps pt as written', () => {
    const [ementa, comboio, mesa, bilhetes] = itemsFromPacks([
      pack('r', [
        { pt: 'a ementa', en: 'the menu', kind: 'word', pos: 'noun' },
        { pt: 'o comboio', en: 'the train', kind: 'word', pos: 'noun' },
        { pt: 'uma mesa', en: 'a table', kind: 'word', pos: 'noun' },
        { pt: 'os bilhetes', en: 'the tickets', kind: 'word', pos: 'noun' },
      ]),
    ]);
    expect(ementa).toEqual({
      id: 'a-ementa', pt: 'a ementa', en: ['the menu'], kind: 'word', pos: 'noun', gender: 'f', topicIds: ['r'],
    });
    expect(comboio.gender).toBe('m');
    expect(mesa.gender).toBe('f');
    expect(bilhetes.gender).toBe('m');
  });

  it('gives non-noun words no gender and phrases pos other', () => {
    const [jogar, phrase] = itemsFromPacks([
      pack('f', [
        { pt: 'jogar', en: 'to play', kind: 'word', pos: 'verb' },
        { pt: 'a conta, por favor', en: 'the bill, please', kind: 'phrase' },
      ]),
    ]);
    expect(jogar).toMatchObject({ pos: 'verb', gender: null, id: 'jogar' });
    expect(phrase).toMatchObject({ pos: 'other', gender: null, kind: 'phrase', id: 'a-conta-por-favor' });
  });

  it('folds accents and punctuation into a stable id', () => {
    const [i] = itemsFromPacks([pack('t', [{ pt: 'a estação', en: 'the station', kind: 'word', pos: 'noun' }])]);
    expect(i.id).toBe('a-estacao');
  });

  it('merges the same pt in two packs into one item with both topics (Ruling 19)', () => {
    const items = itemsFromPacks([
      pack('restaurant', [{ pt: 'o pão', en: 'the bread', kind: 'word', pos: 'noun' }]),
      pack('butcher', [{ pt: 'o Pão', en: 'bread', kind: 'word', pos: 'noun' }]),
    ]);
    expect(items).toEqual([
      { id: 'o-pao', pt: 'o pão', en: ['the bread', 'bread'], kind: 'word', pos: 'noun', gender: 'm', topicIds: ['restaurant', 'butcher'] },
    ]);
  });

  it('caps merged English meanings at 3', () => {
    const p = (id: string, en: string) => pack(id, [{ pt: 'o pão', en, kind: 'word', pos: 'noun' }]);
    const [i] = itemsFromPacks([p('a', 'bread'), p('b', 'the bread'), p('c', 'a loaf'), p('d', 'a roll')]);
    expect(i.en).toEqual(['bread', 'the bread', 'a loaf']);
    expect(i.topicIds).toEqual(['a', 'b', 'c', 'd']);
  });

  it('fails loudly when the same pt has a different kind or pos in two packs, naming both', () => {
    expect(() =>
      itemsFromPacks([
        pack('restaurant', [{ pt: 'a carne picada', en: 'mince', kind: 'phrase' }]),
        pack('butcher', [{ pt: 'a carne picada', en: 'mince', kind: 'word', pos: 'noun' }]),
      ]),
    ).toThrow(/a carne picada.*restaurant.*butcher|a carne picada.*butcher.*restaurant/);
  });

  it('fails loudly on a noun without an article', () => {
    expect(() => itemsFromPacks([pack('x', [{ pt: 'comboio', en: 'train', kind: 'word', pos: 'noun' }])])).toThrow(
      /x.*comboio.*article/,
    );
  });

  it('fails loudly on a word without a valid pos', () => {
    expect(() => itemsFromPacks([pack('x', [{ pt: 'bom', en: 'good', kind: 'word' }])])).toThrow(/x.*bom.*pos/);
  });
});

describe('shipped packs', () => {
  it('has the four topics', () => {
    expect(TOPICS.map((t) => t.id)).toEqual(['restaurant', 'football', 'butcher', 'travel']);
  });
  it('maps every pack item to an item with a unique id', () => {
    expect(ITEMS.length).toBeGreaterThanOrEqual(90);
    expect(new Set(ITEMS.map((i) => i.id)).size).toBe(ITEMS.length);
  });
  it('maps known items as Rulings 1 and 11 say', () => {
    const byId = new Map(ITEMS.map((i) => [i.id, i]));
    expect(byId.get('a-ementa')).toMatchObject({ pt: 'a ementa', gender: 'f', en: ['the menu'] });
    expect(byId.get('a-baliza')).toMatchObject({ gender: 'f' });
    expect(byId.get('o-comboio')).toMatchObject({ gender: 'm', pos: 'noun' });
    expect(byId.get('a-carne-picada')).toMatchObject({ kind: 'phrase', pos: 'other', gender: null });
  });
});
