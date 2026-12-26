import { DIALOGUES, ITEMS, SENTENCES, TOPICS, TOPIC_ALIASES, itemsFromPacks, loadPacks, practisable, resolveTopicId, sentencesFor, type Pack } from '../packs';
import { pickRound } from '../../learn/round';
import { pickVocabRound } from '../../learn/vocab';
import todaysIds from './fixtures/ids-2026-12-25.json';

const pack = (id: string, items: Pack['items'], more: Partial<Pack> = {}): Pack => ({ id, name: id, group: 'scenario', level: 'A1', items, ...more });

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
      id: 'a-ementa', pt: 'a ementa', en: ['the menu'], type: 'word', kind: 'word', pos: 'noun', gender: 'f', topicIds: ['r'],
    });
    expect(comboio.gender).toBe('m');
    expect(mesa.gender).toBe('f');
    expect(bilhetes.gender).toBe('m');
  });

  it('loads chunk/frame/verb/word with type and derived kind', () => {
    const items = itemsFromPacks([
      pack('c', [
        { pt: 'a conta, por favor', en: 'the bill, please', kind: 'chunk' },
        { pt: 'Queria ___, se faz favor.', en: "I'd like ___, please.", kind: 'frame' },
        { pt: 'ter', en: 'to have', kind: 'verb', forms: [{ pt: 'tenho', en: 'I have' }] },
        { pt: 'mas', en: 'but', kind: 'word', pos: 'other' },
        { pt: 'fresco', en: 'fresh', kind: 'word', pos: 'adj' },
      ]),
    ]);
    expect(items.map((i) => [i.pt, i.type, i.kind, i.pos, i.gender])).toEqual([
      ['a conta, por favor', 'chunk', 'phrase', 'other', null],
      ['Queria ___, se faz favor.', 'frame', 'phrase', 'other', null],
      ['ter', 'verb', 'word', 'verb', null],
      ['mas', 'word', 'word', 'other', null],
      ['fresco', 'word', 'word', 'adj', null],
    ]);
    expect(items[0].id).toBe('a-conta-por-favor');
  });

  it('a verb keeps its listed forms (the pt of each), for finding it in a sentence; other items have none', () => {
    const [ter, jogar, mas] = itemsFromPacks([
      pack('v', [
        { pt: 'ter', en: 'to have', kind: 'verb', forms: [{ pt: 'tenho', en: 'I have' }, { pt: 'tem', en: 'has' }] },
        { pt: 'jogar', en: 'to play', kind: 'verb' },
        { pt: 'mas', en: 'but', kind: 'word', pos: 'other' },
      ]),
    ]);
    expect(ter.forms).toEqual(['tenho', 'tem']);
    expect(jogar.forms).toBeUndefined();
    expect(mas.forms).toBeUndefined();
  });

  it('verb items get pos verb and gender null', () => {
    const [jogar] = itemsFromPacks([pack('f', [{ pt: 'jogar', en: 'to play', kind: 'verb' }])]);
    expect(jogar).toMatchObject({ id: 'jogar', type: 'verb', kind: 'word', pos: 'verb', gender: null });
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
      { id: 'o-pao', pt: 'o pão', en: ['the bread', 'bread'], type: 'word', kind: 'word', pos: 'noun', gender: 'm', topicIds: ['restaurant', 'butcher'] },
    ]);
  });

  it('caps merged English meanings at 3', () => {
    const p = (id: string, en: string) => pack(id, [{ pt: 'o pão', en, kind: 'word', pos: 'noun' }]);
    const [i] = itemsFromPacks([p('a', 'bread'), p('b', 'the bread'), p('c', 'a loaf'), p('d', 'a roll')]);
    expect(i.en).toEqual(['bread', 'the bread', 'a loaf']);
    expect(i.topicIds).toEqual(['a', 'b', 'c', 'd']);
  });

  it('fails loudly when the same pt has a different type or pos in two packs, naming both', () => {
    expect(() =>
      itemsFromPacks([
        pack('restaurant', [{ pt: 'a carne picada', en: 'mince', kind: 'chunk' }]),
        pack('butcher', [{ pt: 'a carne picada', en: 'mince', kind: 'word', pos: 'noun' }]),
      ]),
    ).toThrow(/a carne picada.*restaurant.*butcher|a carne picada.*butcher.*restaurant/);
  });

  it('fails loudly on a noun without an article', () => {
    expect(() => itemsFromPacks([pack('x', [{ pt: 'comboio', en: 'train', kind: 'word', pos: 'noun' }])])).toThrow(
      /x.*comboio.*article/,
    );
  });

  it('fails loudly on a word without a valid pos (verb is a kind, not a word pos)', () => {
    expect(() => itemsFromPacks([pack('x', [{ pt: 'bom', en: 'good', kind: 'word' }])])).toThrow(/x.*bom.*pos/);
    expect(() => itemsFromPacks([pack('x', [{ pt: 'jogar', en: 'to play', kind: 'word', pos: 'verb' }])])).toThrow(/x.*jogar.*pos/);
  });

  it('fails loudly on a v1 kind, a frame without exactly one blank, and forms on a non-verb', () => {
    expect(() => itemsFromPacks([pack('x', [{ pt: 'faz favor!', en: 'excuse me!', kind: 'phrase' }])])).toThrow(/x.*faz favor!.*kind/);
    expect(() => itemsFromPacks([pack('x', [{ pt: 'Queria um café.', en: 'I want', kind: 'frame' }])])).toThrow(/x.*Queria um café\..*___/);
    expect(() => itemsFromPacks([pack('x', [{ pt: '___ e ___', en: 'x and y', kind: 'frame' }])])).toThrow(/x.*___ e ___.*___/);
    expect(() => itemsFromPacks([pack('x', [{ pt: 'mas', en: 'but', kind: 'word', pos: 'other', forms: [] }])])).toThrow(/x.*mas.*forms/);
  });
});

describe('pack shape', () => {
  it('needs group core/scenario and level A1/A2, naming the pack', () => {
    expect(() => loadPacks([pack('x', [], { group: 'topic' })])).toThrow(/pack "x".*group/);
    expect(() => loadPacks([pack('x', [], { level: 'B1' })])).toThrow(/pack "x".*level/);
  });
  it('core packs need a unique integer order from 1; scenarios must not have one', () => {
    expect(() => loadPacks([pack('c', [], { group: 'core' })])).toThrow(/pack "c".*order/);
    expect(() => loadPacks([pack('c', [], { group: 'core', order: 0 })])).toThrow(/pack "c".*order/);
    expect(() => loadPacks([pack('a', [], { group: 'core', order: 1 }), pack('b', [], { group: 'core', order: 1 })])).toThrow(/pack "b".*order/);
    expect(() => loadPacks([pack('s', [], { order: 2 })])).toThrow(/pack "s".*order/);
  });
  it('pack ids are unique', () => {
    expect(() => loadPacks([pack('s', []), pack('s', [])])).toThrow(/pack "s".*twice|duplicate.*"s"/);
  });
  it('dialogues only in scenarios, 2–10 lines, who A or B, nativeChecked a boolean', () => {
    const line = (who: string) => ({ who, pt: 'Bom dia!', en: 'Good morning!' });
    const dlg = (lines: { who: string; pt: string; en: string }[], over = {}) => ({ id: 'd1', title: 'T', level: 'A1', nativeChecked: false, lines, ...over });
    expect(() => loadPacks([pack('c', [], { group: 'core', order: 1, dialogues: [dlg([line('A'), line('B')])] })])).toThrow(/pack "c".*dialogue/);
    expect(() => loadPacks([pack('s', [], { dialogues: [dlg([line('A')])] })])).toThrow(/pack "s".*d1.*lines/);
    expect(() => loadPacks([pack('s', [], { dialogues: [dlg([line('A'), line('C')])] })])).toThrow(/pack "s".*d1.*who/);
    expect(() => loadPacks([pack('s', [], { dialogues: [dlg([line('A'), line('B')], { nativeChecked: 'no' })] })])).toThrow(/pack "s".*d1.*nativeChecked/);
    const { dialogues } = loadPacks([pack('s', [], { dialogues: [dlg([line('A'), line('B')])] })]);
    expect(dialogues).toEqual([{ id: 'd1', topicId: 's', title: 'T', level: 'A1', nativeChecked: false, lines: [line('A'), line('B')] }]);
  });
});

describe('TOPICS order', () => {
  it('TOPICS lists core by order, then scenarios', () => {
    const { topics } = loadPacks([
      pack('shops', []),
      pack('two', [], { group: 'core', order: 2, level: 'A2' }),
      pack('home', []),
      pack('one', [], { group: 'core', order: 1 }),
    ]);
    expect(topics).toEqual([
      { id: 'one', name: 'one', group: 'core', order: 1, level: 'A1' },
      { id: 'two', name: 'two', group: 'core', order: 2, level: 'A2' },
      { id: 'shops', name: 'shops', group: 'scenario', level: 'A1' },
      { id: 'home', name: 'home', group: 'scenario', level: 'A1' },
    ]);
  });
});

describe('sentences', () => {
  const items: Pack['items'] = [
    { pt: 'Queria ___, se faz favor.', en: "I'd like ___, please.", kind: 'frame' },
    { pt: 'o café', en: 'the coffee', kind: 'word', pos: 'noun' },
    { pt: 'pode repetir?', en: 'can you say that again?', kind: 'chunk' },
  ];

  it('maps teaches to item ids, with a stable id and the topic', () => {
    const { sentences } = loadPacks([
      pack('s', items, { sentences: [{ pt: 'Queria um café, se faz favor.', en: "I'd like a coffee, please.", teaches: ['Queria ___, se faz favor.', 'o café'] }] }),
    ]);
    expect(sentences).toEqual([
      { id: 's-queria-um-cafe-se-faz-favor', pt: 'Queria um café, se faz favor.', en: "I'd like a coffee, please.", teaches: ['queria-se-faz-favor', 'o-cafe'], topicId: 's', band: 'short' },
    ]);
  });

  it('teaches may name an item of another pack (matched folded)', () => {
    const { sentences } = loadPacks([
      pack('one', [{ pt: 'pode repetir?', en: 'again?', kind: 'chunk' }], { group: 'core', order: 1 }),
      pack('s', [], { sentences: [{ pt: 'Desculpe, pode repetir?', en: 'Sorry, again?', teaches: ['Pode repetir?'] }] }),
    ]);
    expect(sentences[0].teaches).toEqual(['pode-repetir']);
  });

  it('a sentence teaching an unknown pt throws, naming pack and sentence', () => {
    expect(() =>
      loadPacks([pack('s', items, { sentences: [{ pt: 'Queria um café, se faz favor.', en: 'x', teaches: ['o cafe com leite'] }] })]),
    ).toThrow(/pack "s".*sentence "Queria um café, se faz favor\.".*"o cafe com leite"/);
  });

  it('teaches must be a non-empty list', () => {
    expect(() => loadPacks([pack('s', items, { sentences: [{ pt: 'Queria um café, por favor.', en: 'x', teaches: [] }] })])).toThrow(
      /pack "s".*sentence "Queria um café, por favor\.".*teaches/,
    );
  });

  it('sentence ids are stable and unique; a duplicate pt across packs throws', () => {
    const s = { pt: 'O café está bom.', en: 'The coffee is good.', teaches: ['o café'] };
    const once = loadPacks([pack('s', items, { sentences: [s] })]).sentences;
    const again = loadPacks([pack('s', items, { sentences: [s] })]).sentences;
    expect(once[0].id).toBe('s-o-cafe-esta-bom');
    expect(again[0].id).toBe(once[0].id);
    expect(() => loadPacks([pack('s', items, { sentences: [s] }), pack('t', [], { sentences: [{ ...s, pt: 'o café está bom!' }] })])).toThrow(
      /pack "t".*sentence "o café está bom!".*s-o-cafe-esta-bom/,
    );
  });

  it('band is derived from token count (3–6 short, 7–15 long)', () => {
    const band = (pt: string) => loadPacks([pack('s', items, { sentences: [{ pt, en: 'x', teaches: ['o café'] }] })]).sentences[0].band;
    expect(band('Um café, faz favor.')).toBe('short'); // 4
    expect(band('O café: está bom.')).toBe('short'); // 4
    expect(band('Eu chamo-me Ana e o café está muito bom.')).toBe('long'); // 9, chamo-me is one token
    expect(band('Hoje quero um café com leite, se faz.')).toBe('long'); // 8
    expect(band('Um café, por favor, se faz.')).toBe('short'); // 6
    expect(band('Um café, por favor, se faz já.')).toBe('long'); // 7
    expect(band('Um dois três quatro cinco seis sete oito nove dez onze doze treze catorze quinze.')).toBe('long'); // 15
  });

  it('a blank ("_") in a sentence or dialogue line throws, naming pack and text', () => {
    const load = (pt: string) => () => loadPacks([pack('s', items, { sentences: [{ pt, en: 'x', teaches: ['o café'] }] })]);
    expect(load('Queria o ___ ___, se faz favor.')).toThrow(/pack "s".*sentence "Queria o ___ ___, se faz favor\.".*blank/);
    expect(load('Queria um café_ se faz favor.')).toThrow(/pack "s".*sentence "Queria um café_ se faz favor\.".*blank/);
    const lines = [
      { who: 'A', pt: 'Bom dia!', en: 'Good morning!' },
      { who: 'B', pt: 'Queria ___.', en: "I'd like ___." },
    ];
    const dlg = { id: 'd1', title: 'T', level: 'A1', nativeChecked: false, lines };
    expect(() => loadPacks([pack('s', [], { dialogues: [dlg] })])).toThrow(/pack "s" dialogue "d1" line 2.*"Queria ___\.".*blank/);
  });

  it('loads a change (cue, pt, en) and leaves it off a sentence without one', () => {
    const change = { cue: 'for nós', pt: 'Queremos um café, se faz favor.', en: "We'd like a coffee, please." };
    const { sentences } = loadPacks([
      pack('s', items, {
        sentences: [
          { pt: 'Quero um café, se faz favor.', en: "I'd like a coffee, please.", teaches: ['o café'], change },
          { pt: 'O café está bom.', en: 'The coffee is good.', teaches: ['o café'] },
        ],
      }),
    ]);
    expect(sentences[0].change).toEqual(change);
    expect('change' in sentences[1]).toBe(false);
  });

  it('a change that is not an object, lacks a field, or has a blank throws, naming pack and sentence', () => {
    const load = (change: unknown) => () =>
      loadPacks([pack('s', items, { sentences: [{ pt: 'O café está bom.', en: 'x', teaches: ['o café'], change } as never] })]);
    expect(load('for nós')).toThrow(/pack "s".*sentence "O café está bom\.".*change/);
    expect(load(null)).toThrow(/pack "s".*sentence "O café está bom\.".*change/);
    expect(load(['for nós'])).toThrow(/pack "s".*sentence "O café está bom\.".*change/);
    expect(load({ pt: 'Os cafés estão bons.', en: 'x' })).toThrow(/pack "s".*sentence "O café está bom\.".*change.*cue/);
    expect(load({ cue: 'for eles', pt: 'Os cafés estão ___.', en: 'x' })).toThrow(
      /pack "s".*sentence "O café está bom\.".*change "Os cafés estão ___\.".*blank/,
    );
  });

  it('sentences and dialogues must be lists, naming the pack', () => {
    const bad = (more: object) => () => loadPacks([pack('s', items, more as Partial<Pack>)]);
    expect(bad({ sentences: 'Queria um café.' })).toThrow('pack "s": sentences must be a list');
    expect(bad({ sentences: {} })).toThrow('pack "s": sentences must be a list');
    expect(bad({ dialogues: 7 })).toThrow('pack "s": dialogues must be a list');
    expect(bad({ dialogues: {} })).toThrow('pack "s": dialogues must be a list');
  });

  it('a sentence outside 3–15 tokens throws, naming pack and sentence', () => {
    const load = (pt: string) => () => loadPacks([pack('s', items, { sentences: [{ pt, en: 'x', teaches: ['o café'] }] })]);
    expect(load('O café.')).toThrow(/pack "s".*sentence "O café\.".*2 words/);
    expect(load('Um dois três quatro cinco seis sete oito nove dez onze doze treze catorze quinze dezasseis.')).toThrow(/pack "s".*16 words/);
  });
});

describe('frames are never practised (Review Focus 2)', () => {
  const items = itemsFromPacks([
    pack('s', [
      { pt: 'Queria ___, se faz favor.', en: "I'd like ___, please.", kind: 'frame' },
      { pt: 'o café', en: 'the coffee', kind: 'word', pos: 'noun' },
      { pt: 'faz favor!', en: 'excuse me!', kind: 'chunk' },
    ]),
  ]);
  const frame = items[0];

  it('frames are never practisable and pickRound never deals one', () => {
    expect(practisable(frame)).toBe(false);
    expect(items.slice(1).every(practisable)).toBe(true);
    const mine = new Set(items.map((i) => i.id));
    for (const topicId of ['s', 'mixed']) {
      for (const skill of ['hear', 'say', 'understand'] as const) {
        const round = pickRound({ skill, topicId, items, states: new Map(), mine, now: 1, size: 10 });
        expect(round.map((i) => i.id)).toEqual(['o-cafe', 'faz-favor']);
      }
    }
    const filled = pickRound({
      skill: 'say', topicId: 's', items, mine, now: 10, size: 10, fillUpTo: 2,
      states: new Map(items.map((i) => [i.id, { say: { level: 1 as const, due: 100 } }])),
    });
    expect(filled.map((i) => i.id)).toEqual(['o-cafe', 'faz-favor']);
  });

  it('pickVocabRound never deals one', () => {
    const mine = new Set(items.map((i) => i.id));
    for (const topicId of ['s', 'mixed']) {
      const cards = pickVocabRound({ topicId, items, states: new Map(), mine, now: 1, size: 10 });
      expect(cards.map((c) => c.item.id)).not.toContain(frame.id);
      expect(cards.length).toBeGreaterThan(0);
    }
  });
});

describe('old topic ids (Review Focus 1)', () => {
  it('resolveTopicId maps the four old ids and passes others through', () => {
    expect(TOPIC_ALIASES).toEqual({ restaurant: 'shops-services', butcher: 'shops-services', travel: 'shops-services', football: 'neighbours' });
    expect(['restaurant', 'butcher', 'travel', 'football'].map(resolveTopicId)).toEqual(['shops-services', 'shops-services', 'shops-services', 'neighbours']);
    expect(resolveTopicId('shops-services')).toBe('shops-services');
    expect(resolveTopicId('mixed')).toBe('mixed');
    expect(resolveTopicId('nope')).toBe('nope');
  });
  it('every alias points at a shipped topic', () => {
    for (const to of Object.values(TOPIC_ALIASES)) expect(TOPICS.map((t) => t.id)).toContain(to);
  });
});

describe('shipped packs', () => {
  it('every id from the 2026-12-25 fixture is still an item id (Review Focus 3)', () => {
    const now = new Set(ITEMS.map((i) => i.id));
    expect(todaysIds.length).toBe(100);
    expect(todaysIds.filter((id) => !now.has(id))).toEqual([]);
  });
  it('has the three pilot core units in order, then the two scenarios', () => {
    expect(TOPICS).toEqual([
      { id: 'coping', name: 'Coping and politeness', group: 'core', order: 1, level: 'A1' },
      { id: 'core-verbs', name: 'Core verbs', group: 'core', order: 2, level: 'A1' },
      { id: 'connectors', name: 'Linking and question words', group: 'core', order: 3, level: 'A1' },
      { id: 'shops-services', name: 'Shops and services', group: 'scenario', level: 'A1' },
      { id: 'neighbours', name: 'Neighbours and social', group: 'scenario', level: 'A1' },
    ]);
  });
  it('maps every pack item to an item with a unique id', () => {
    expect(new Set(ITEMS.map((i) => i.id)).size).toBe(ITEMS.length);
  });
  it('maps known items as Rulings 1 and 11 say', () => {
    const byId = new Map(ITEMS.map((i) => [i.id, i]));
    expect(byId.get('a-ementa')).toMatchObject({ pt: 'a ementa', gender: 'f', en: ['the menu'], type: 'word', topicIds: ['shops-services'] });
    expect(byId.get('a-baliza')).toMatchObject({ gender: 'f', topicIds: ['neighbours'] });
    expect(byId.get('o-comboio')).toMatchObject({ gender: 'm', pos: 'noun' });
    expect(byId.get('a-carne-picada')).toMatchObject({ type: 'chunk', kind: 'phrase', pos: 'other', gender: null });
    expect(byId.get('pedir')).toMatchObject({ type: 'verb', kind: 'word', pos: 'verb', gender: null });
  });
  it('exports sentences and dialogues, and sentencesFor finds an item\'s sentences', () => {
    expect(Array.isArray(SENTENCES)).toBe(true);
    expect(Array.isArray(DIALOGUES)).toBe(true);
    for (const s of SENTENCES) for (const id of s.teaches) expect(sentencesFor(id)).toContain(s);
    expect(sentencesFor('no-such-item')).toEqual([]);
  });
});
