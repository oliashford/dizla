import type { Sentence } from '../../content/packs';
import { MAX_SENTENCE_CANDIDATES, sentenceCandidates, words, type SlotCandidate } from '../sentenceCandidates';
import { fold } from '../search';
import type { Item } from '../types';
import { item } from '../__fixtures__/item';

const sentence = (pt: string): Sentence => ({ id: 's-x', pt, en: 'x', teaches: [], topicId: 't', band: 'short' });

type Lex = { verbForms: (w: string) => string[]; adjForms: (w: string) => string[] };
const table = (t: Record<string, string[]>) => (w: string) => t[w] ?? [];
const NO_LEX: Lex = { verbForms: () => [], adjForms: () => [] };

/** A focus item that doesn't occur in the sentence, so no slot is "focus". */
const ELSEWHERE = item({ id: 'zzz', pt: 'o zzz' });

const texts = (cs: SlotCandidate[]) => cs.map((c) => c.text);
const find = (cs: SlotCandidate[], text: string) => cs.find((c) => c.text === text);

/**
 * Checks the shape every candidate must have: not the original, no duplicates (folded), and
 * exactly one word slot changed — a swap keeps the length and changes only `slot`; a drop removes
 * only `slot` (a dropped first word passes its capital on); a clitic move turns the hyphenated
 * token at `slot` into two adjacent words.
 */
function expectWellFormed(pt: string, cs: SlotCandidate[]) {
  const orig = words(pt);
  const folded = cs.map((c) => fold(c.text));
  expect(new Set(folded).size).toBe(folded.length);
  expect(folded).not.toContain(fold(pt));
  for (const c of cs) {
    const w = words(c.text);
    expect(w.every((x) => x !== '')).toBe(true);
    expect(c.text).toBe(w.join(' '));
    if (c.kind === 'dropped') {
      expect(w.length).toBe(orig.length - 1);
      const rest = orig.filter((_, i) => i !== c.slot);
      expect(w.map((x) => x.toLowerCase())).toEqual(rest.map((x) => x.toLowerCase()));
    } else if (c.kind === 'clitic') {
      expect(w.length).toBe(orig.length + 1);
      expect(w.slice(0, c.slot)).toEqual(orig.slice(0, c.slot));
      expect(w.slice(c.slot + 2)).toEqual(orig.slice(c.slot + 1));
    } else {
      expect(w.length).toBe(orig.length);
      const diff = w.map((x, i) => (x !== orig[i] ? i : -1)).filter((i) => i >= 0);
      expect(diff).toEqual([c.slot]);
    }
  }
}

describe('words', () => {
  it('splits on whitespace, keeping punctuation on the word', () => {
    expect(words('Queria um café, se faz favor.')).toEqual(['Queria', 'um', 'café,', 'se', 'faz', 'favor.']);
  });
  it('collapses runs of whitespace and trims, never yielding empty words', () => {
    expect(words('  Vou \t para\n\ncasa.  ')).toEqual(['Vou', 'para', 'casa.']);
    expect(words('   ')).toEqual([]);
  });
});

describe('sentenceCandidates (brief cases)', () => {
  it('"Queria um café, se faz favor." includes "Queria uma café, se faz favor." (article, slot 1)', () => {
    const pt = 'Queria um café, se faz favor.';
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
    expect(find(cs, 'Queria uma café, se faz favor.')).toEqual({ text: 'Queria uma café, se faz favor.', slot: 1, kind: 'article' });
    expectWellFormed(pt, cs);
  });

  it('"Eu estou cansado." includes "Eu sou cansado." (ser-estar) and "Eu estou cansada." (agreement)', () => {
    const pt = 'Eu estou cansado.';
    const lex: Lex = { verbForms: () => [], adjForms: table({ cansado: ['cansada', 'cansados', 'cansadas'] }) };
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex);
    expect(find(cs, 'Eu sou cansado.')).toEqual({ text: 'Eu sou cansado.', slot: 1, kind: 'ser-estar' });
    expect(find(cs, 'Eu estou cansada.')).toEqual({ text: 'Eu estou cansada.', slot: 2, kind: 'agreement' });
    expectWellFormed(pt, cs);
  });

  it('"Tenho de ir." with verbForms(tenho) gives one candidate per form at slot 0, never the original', () => {
    const pt = 'Tenho de ir.';
    const seen: string[] = [];
    const lex: Lex = {
      verbForms: (w) => {
        seen.push(w);
        return w === 'tenho' ? ['tem', 'temos', 'tive', 'tenho'] : [];
      },
      adjForms: () => [],
    };
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex);
    const verbs = cs.filter((c) => c.kind === 'verb');
    expect(verbs).toEqual([
      { text: 'Tem de ir.', slot: 0, kind: 'verb' },
      { text: 'Temos de ir.', slot: 0, kind: 'verb' },
      { text: 'Tive de ir.', slot: 0, kind: 'verb' },
    ]);
    expect(texts(cs)).not.toContain(pt);
    // the lexicon gets the lowercased word without punctuation
    expect(seen).toContain('tenho');
    expect(seen).toContain('ir');
    expect(seen).not.toContain('ir.');
    expectWellFormed(pt, cs);
  });

  it('"Dá-me um café." includes "Me dá um café." (clitic, slot = the verb)', () => {
    const pt = 'Dá-me um café.';
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
    expect(find(cs, 'Me dá um café.')).toEqual({ text: 'Me dá um café.', slot: 0, kind: 'clitic' });
    expectWellFormed(pt, cs);
  });

  it('a clitic later in the sentence keeps the words around it', () => {
    const pt = 'Ele chama-se Rui.';
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
    expect(find(cs, 'Ele se chama Rui.')).toEqual({ text: 'Ele se chama Rui.', slot: 1, kind: 'clitic' });
    expectWellFormed(pt, cs);
  });

  it('a hyphenated word without a clitic is not moved', () => {
    const cs = sentenceCandidates(sentence('Chove na segunda-feira.'), ELSEWHERE, NO_LEX);
    expect(cs.filter((c) => c.kind === 'clitic')).toEqual([]);
  });

  it('"Vou para casa." includes "Vou por casa." (por-para)', () => {
    const pt = 'Vou para casa.';
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
    expect(find(cs, 'Vou por casa.')).toEqual({ text: 'Vou por casa.', slot: 1, kind: 'por-para' });
    expectWellFormed(pt, cs);
  });

  it('"Quero o pão." includes "Quero pão." (dropped, slot 1)', () => {
    const pt = 'Quero o pão.';
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
    expect(find(cs, 'Quero pão.')).toEqual({ text: 'Quero pão.', slot: 1, kind: 'dropped' });
    expectWellFormed(pt, cs);
  });
});

describe('sentenceCandidates (rulings)', () => {
  it('swaps contractions within their row', () => {
    const pt = 'Moro no centro da cidade.';
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
    expect(texts(cs)).toEqual(expect.arrayContaining(['Moro na centro da cidade.', 'Moro no centro do cidade.']));
    expectWellFormed(pt, cs);
  });

  it('keeps a capitalised word capitalised and trailing punctuation on the word', () => {
    const pt = 'O café, por favor.';
    const lex: Lex = { verbForms: () => [], adjForms: () => [] };
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex);
    expect(find(cs, 'A café, por favor.')?.kind).toBe('article');
    expect(find(cs, 'O café, para favor.')?.kind).toBe('por-para');
    // dropping the first word passes its capital on
    expect(find(cs, 'Café, por favor.')).toEqual({ text: 'Café, por favor.', slot: 0, kind: 'dropped' });
    expectWellFormed(pt, cs);
  });

  it('keeps punctuation on a form from the lexicon ("café," -> "chá," style)', () => {
    const pt = 'Estamos cansados, mas contentes.';
    const lex: Lex = { verbForms: () => [], adjForms: table({ cansados: ['cansadas'] }) };
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex);
    expect(find(cs, 'Estamos cansadas, mas contentes.')?.kind).toBe('agreement');
    expect(find(cs, 'Somos cansados, mas contentes.')?.kind).toBe('ser-estar');
    expectWellFormed(pt, cs);
  });

  it('ser/estar uses only the fixed table, both ways, infinitives included', () => {
    const pairs: [string, string][] = [
      ['Eu estou aqui.', 'Eu sou aqui.'],
      ['Tu és alto.', 'Tu estás alto.'],
      ['Ela é alta.', 'Ela está alta.'],
      ['Nós somos amigos.', 'Nós estamos amigos.'],
      ['Eles são altos.', 'Eles estão altos.'],
      ['Quero estar aqui.', 'Quero ser aqui.'],
      ['Quero ser médico.', 'Quero estar médico.'],
    ];
    for (const [pt, wrong] of pairs) {
      const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
      expect(find(cs, wrong)?.kind).toBe('ser-estar');
      expectWellFormed(pt, cs);
    }
    // "era" / "estava" are not in the table
    const cs = sentenceCandidates(sentence('Ele estava cansado.'), ELSEWHERE, NO_LEX);
    expect(cs.filter((c) => c.kind === 'ser-estar')).toEqual([]);
  });

  it('por/para: para<->por only, no contractions', () => {
    const cs = sentenceCandidates(sentence('Passo pelo parque por ti.'), ELSEWHERE, NO_LEX);
    expect(texts(cs)).toContain('Passo pelo parque para ti.');
    expect(cs.filter((c) => c.kind === 'por-para').map((c) => c.slot)).toEqual([3]);
  });

  it('drops the prepositions de, em and com but nothing else', () => {
    const pt = 'Vou com ela em maio.';
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX);
    expect(cs.filter((c) => c.kind === 'dropped').map((c) => c.text)).toEqual(['Vou ela em maio.', 'Vou com ela maio.']);
    expectWellFormed(pt, cs);
  });

  it('never drops a one-word focus item, but drops inside a longer one', () => {
    const de = item({ id: 'de', pt: 'de', kind: 'word', pos: 'other', gender: null });
    const one = sentenceCandidates(sentence('Tenho de ir.'), de, NO_LEX);
    expect(one.filter((c) => c.kind === 'dropped')).toEqual([]);

    const chunk = item({ id: 'o-pao', pt: 'o pão', kind: 'word', pos: 'noun', gender: 'm' });
    const two = sentenceCandidates(sentence('Quero o pão.'), chunk, NO_LEX);
    expect(find(two, 'Quero pão.')?.kind).toBe('dropped');
  });

  it('a sentence with nothing to change gives no candidates', () => {
    expect(sentenceCandidates(sentence('Bom dia!'), ELSEWHERE, NO_LEX)).toEqual([]);
  });
});

describe('sentenceCandidates (order and cap, Review Focus 4)', () => {
  // 15 words, almost every one swappable.
  const pt = 'O meu pai está no centro da cidade com a minha mãe para o jantar.';
  const lex: Lex = {
    verbForms: table({ está: ['estou', 'estás', 'estamos', 'estão'] }),
    adjForms: table({ meu: ['minha', 'meus', 'minhas'], minha: ['meu', 'minhas', 'meus'] }),
  };

  it('the test sentence is 15 words', () => {
    expect(words(pt)).toHaveLength(15);
  });

  it('gives at most MAX_SENTENCE_CANDIDATES (20)', () => {
    expect(MAX_SENTENCE_CANDIDATES).toBe(20);
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex);
    expect(cs.length).toBeLessThanOrEqual(MAX_SENTENCE_CANDIDATES);
    expect(cs.length).toBe(MAX_SENTENCE_CANDIDATES); // there are more than 20 to choose from
    expectWellFormed(pt, cs);
  });

  it('without a focus in the sentence, goes left to right', () => {
    const slots = sentenceCandidates(sentence(pt), ELSEWHERE, lex).map((c) => c.slot);
    expect(slots).toEqual([...slots].sort((a, b) => a - b));
  });

  it('slots inside focus.pt come first, then the rest left to right', () => {
    const focus = item({ id: 'o-jantar', pt: 'o jantar', kind: 'word', pos: 'noun', gender: 'm' });
    const cs = sentenceCandidates(sentence(pt), focus, lex);
    expect(cs.length).toBeLessThanOrEqual(MAX_SENTENCE_CANDIDATES);
    // "o jantar." is words 13-14; "o" has an article swap and a drop
    expect(cs.slice(0, 2)).toEqual([
      { text: 'O meu pai está no centro da cidade com a minha mãe para a jantar.', slot: 13, kind: 'article' },
      { text: 'O meu pai está no centro da cidade com a minha mãe para jantar.', slot: 13, kind: 'dropped' },
    ]);
    const rest = cs.slice(2).map((c) => c.slot);
    expect(rest).toEqual([...rest].sort((a, b) => a - b));
    expect(rest.every((s) => s < 13)).toBe(true);
  });

  it('finds a noun focus written with another article ("o café" in "um café"), article included', () => {
    const focus = item({ id: 'o-cafe', pt: 'o café', kind: 'word', pos: 'noun', gender: 'm' });
    const cs = sentenceCandidates(sentence('Ela quer para casa um café.'), focus, NO_LEX);
    expect(cs[0]).toEqual({ text: 'Ela quer para casa uma café.', slot: 4, kind: 'article' });
  });

  it('finds a verb focus through its forms ("ter" in "Tenho")', () => {
    const focus = item({ id: 'ter', pt: 'ter', kind: 'word', pos: 'verb', gender: null });
    const vlex: Lex = { verbForms: table({ tenho: ['tem', 'ter'] }), adjForms: () => [] };
    const cs = sentenceCandidates(sentence('Ela vai para casa e tenho fome.'), focus, vlex);
    // focus found via 'ter' in the list; 'ter' itself is not offered for the conjugated 'tenho'
    expect(cs.map((c) => c.slot)[0]).toBe(5);
    expect(cs.filter((c) => c.slot === 5).map((c) => c.text)).toEqual(['Ela vai para casa e tem fome.']);
  });
});

describe('sentenceCandidates (fix round 1)', () => {
  const kinds = (cs: SlotCandidate[], kind: string) => cs.filter((c) => c.kind === kind);

  it('I1: no ser/estar swap right after "onde"', () => {
    const cs = sentenceCandidates(sentence('Desculpe, onde é a casa de banho?'), ELSEWHERE, NO_LEX);
    expect(kinds(cs, 'ser-estar')).toEqual([]);
    const cs2 = sentenceCandidates(sentence('Onde está o pão?'), ELSEWHERE, NO_LEX);
    expect(kinds(cs2, 'ser-estar')).toEqual([]);
  });

  it('I1: no ser/estar swap before "que" (cleft "é que")', () => {
    const cs = sentenceCandidates(sentence('Como é que se diz?'), ELSEWHERE, NO_LEX);
    expect(kinds(cs, 'ser-estar')).toEqual([]);
  });

  it('I1: no ser/estar swap before bom, boa or bem', () => {
    for (const pt of ['É bom assim.', 'Está boa a sopa.', 'Está bem, obrigado.']) {
      expect(kinds(sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX), 'ser-estar')).toEqual([]);
    }
    // elsewhere it still swaps
    expect(kinds(sentenceCandidates(sentence('Eu estou cansado.'), ELSEWHERE, NO_LEX), 'ser-estar')).toHaveLength(1);
  });

  it('I1: never drops "o" before "que"', () => {
    const cs = sentenceCandidates(sentence('O que deseja?'), ELSEWHERE, NO_LEX);
    expect(texts(cs)).not.toContain('Que deseja?');
    expect(kinds(cs, 'dropped')).toEqual([]);
  });

  it('I1: never drops an indefinite article; definite drops stay', () => {
    for (const pt of ['Queria um café, se faz favor.', 'Quero uma sopa.', 'Tenho uns amigos.', 'Vi umas casas.']) {
      expect(kinds(sentenceCandidates(sentence(pt), ELSEWHERE, NO_LEX), 'dropped')).toEqual([]);
    }
    expect(find(sentenceCandidates(sentence('Quero o pão.'), ELSEWHERE, NO_LEX), 'Quero pão.')?.kind).toBe('dropped');
    expect(find(sentenceCandidates(sentence('Quero a sopa.'), ELSEWHERE, NO_LEX), 'Quero sopa.')?.kind).toBe('dropped');
  });

  const TWELVE = ['tens', 'tem', 'temos', 'têm', 'tive', 'teve', 'tivemos', 'tinha', 'terei', 'teria', 'tenha', 'ter'];
  const pt = 'Desculpe, não tenho tempo, tenho de ir.';
  const lex12: Lex = { verbForms: table({ tenho: TWELVE }), adjForms: table({ não: ['a', 'b', 'c', 'd', 'e', 'f'] }) };

  it('I2: at most 4 lex verb forms per slot, in lex order, never the infinitive for a conjugated word', () => {
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex12);
    const slot2 = cs.filter((c) => c.slot === 2 && c.kind === 'verb');
    expect(slot2.map((c) => words(c.text)[2])).toEqual(['tens', 'tem', 'temos', 'tive']); // têm folds to tem
    expect(cs.some((c) => words(c.text).includes('ter'))).toBe(false);
    expectWellFormed(pt, cs);
  });

  it('I2: at most 4 lex adjective forms per slot', () => {
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex12);
    expect(cs.filter((c) => c.kind === 'agreement' && c.slot === 1)).toHaveLength(4);
  });

  it('I2: the second "tenho" also gets candidates', () => {
    const cs = sentenceCandidates(sentence(pt), ELSEWHERE, lex12);
    expect(cs.filter((c) => c.slot === 4 && c.kind === 'verb').length).toBeGreaterThan(0);
  });

  it('I2: verb focus is still found through the full list (infinitive last of 12)', () => {
    const ter = item({ id: 'ter', pt: 'ter', kind: 'word', pos: 'verb', gender: null });
    const cs = sentenceCandidates(sentence(pt), ter, lex12);
    expect(cs.slice(0, 4).every((c) => c.slot === 2)).toBe(true);
    expect(cs.filter((c) => c.slot === 4).length).toBeGreaterThan(0);
    expect(cs.findIndex((c) => c.slot === 4)).toBeLessThan(cs.findIndex((c) => c.slot === 1 || c.slot === 6));
  });

  it('I2: an infinitive in the sentence may still get conjugated forms', () => {
    const cs = sentenceCandidates(sentence('Quero ter tempo.'), ELSEWHERE, { verbForms: table({ ter: ['tenho', 'tem'] }), adjForms: () => [] });
    expect(texts(cs)).toEqual(expect.arrayContaining(['Quero tenho tempo.', 'Quero tem tempo.']));
  });

  it('P5: a frame item matches by its literal words around the blank', () => {
    const frame = item({ id: 'queria-se-faz-favor', pt: 'Queria ___, se faz favor.', kind: 'phrase', pos: 'other', gender: null });
    const cs = sentenceCandidates(sentence('Ela queria um café para casa, se faz favor.'), frame, {
      verbForms: table({ queria: ['quero'], faz: ['fazes'], para: [] }),
      adjForms: () => [],
    });
    // focus slots 1 (queria), 6 (se), 7 (faz), 8 (favor.) come first
    expect(cs.slice(0, 2).map((c) => c.slot)).toEqual([1, 7]);
    expect(cs[2].slot).toBe(2);
  });
});
