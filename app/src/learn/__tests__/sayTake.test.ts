import { ITEMS, SENTENCES } from '../../content/packs';
import { item } from '../__fixtures__/item';
import VERB_FORMS from '../__fixtures__/verb-forms.json';
import {
  acceptedVariants,
  capCandidates,
  collapseVariants,
  creditFor,
  firstWordHint,
  lexFor,
  pronounFor,
  pronounQueries,
  spanSlots,
  type PronounLex,
} from '../sayTake';
import { sentenceCandidates } from '../sentenceCandidates';

const FORMS = VERB_FORMS as Record<string, { form: string; tags: string }[]>;
const TER = item({ id: 'ter', pt: 'ter', pos: 'verb', type: 'verb', gender: null });
const QUERER = item({ id: 'querer', pt: 'querer', pos: 'verb', type: 'verb', gender: null });
const CANSADO = item({ id: 'cansado', pt: 'cansado', pos: 'adj', gender: null });
const CANSADO_FORMS = [
  { form: 'cansada', tags: '["feminine"]' },
  { form: 'cansados', tags: '["masculine", "plural"]' },
  { form: 'cansadas', tags: '["feminine", "plural"]' },
  { form: 'mais cansado', tags: '["comparative"]' },
  { form: 'cansadíssimo', tags: '["superlative"]' },
  { form: 'cansadinho', tags: '["diminutive"]' },
];

describe('lexFor (ruling 1)', () => {
  it('a verb item: every form of its lemma gives the present persons eu, tu, ele, nós, eles, then the infinitive', () => {
    const lex = lexFor(TER, { verb: { lemma: 'ter', forms: FORMS.ter }, adj: null });
    const want = ['tenho', 'tens', 'tem', 'temos', 'têm', 'ter'];
    expect(lex.verbForms('tenho')).toEqual(want);
    expect(lex.verbForms('temos')).toEqual(want);
    expect(lex.verbForms('ter')).toEqual(want);
    expect(lex.verbForms('tinha')).toEqual(want);
    expect(lex.adjForms('tenho')).toEqual([]);
  });

  it('a word that is not one of the lemma’s forms gets nothing', () => {
    const lex = lexFor(TER, { verb: { lemma: 'ter', forms: FORMS.ter }, adj: null });
    expect(lex.verbForms('pergunta')).toEqual([]);
  });

  it('an adjective item: its gender and number forms (never comparatives and the like), for any of them', () => {
    const lex = lexFor(CANSADO, { verb: null, adj: { lemma: 'cansado', forms: CANSADO_FORMS } });
    const want = ['cansado', 'cansada', 'cansados', 'cansadas'];
    expect(lex.adjForms('cansado')).toEqual(want);
    expect(lex.adjForms('cansadas')).toEqual(want);
    expect(lex.adjForms('cansadinho')).toEqual([]);
    expect(lex.verbForms('cansado')).toEqual([]);
  });

  it('missing dictionary data gives empty lists, never a throw', () => {
    const lex = lexFor(TER, { verb: null, adj: null });
    expect(lex.verbForms('tenho')).toEqual([]);
    expect(lex.adjForms('tenho')).toEqual([]);
    const bad = lexFor(TER, { verb: { lemma: 'ter', forms: [{ form: 'tenho', tags: 'not json' }] }, adj: null });
    expect(bad.verbForms('tenho')).toEqual([]);
  });

  it('a noun item gets no forms', () => {
    const lex = lexFor(item({ id: 'a-conta', pt: 'a conta' }), { verb: null, adj: null });
    expect(lex.verbForms('conta')).toEqual([]);
  });

  it('feeds sentenceCandidates: "Tenho uma pergunta." for ter gets the other persons at the verb', () => {
    const lex = lexFor(TER, { verb: { lemma: 'ter', forms: FORMS.ter }, adj: null });
    const s = { id: 's', pt: 'Tenho uma pergunta.', en: '', teaches: ['ter'], topicId: 't', band: 'short' as const };
    const texts = sentenceCandidates(s, TER, lex).filter((c) => c.slot === 0).map((c) => c.text);
    // "Têm" folds to "Tem", so sentenceCandidates keeps one of them.
    expect(texts).toEqual(['Tens uma pergunta.', 'Tem uma pergunta.', 'Temos uma pergunta.']);
  });
});

describe('pronounFor', () => {
  const rows = (word: string, verb: string) => FORMS[verb].filter((f) => f.form === word);
  it('a form whose every finite reading is one person of eu, tu or nós', () => {
    expect(pronounFor(rows('temos', 'ter'), false)).toBe('nós');
    expect(pronounFor(rows('tenho', 'ter'), false)).toBe('eu');
    expect(pronounFor(rows('tens', 'ter'), false)).toBe('tu');
    expect(pronounFor(rows('quero', 'querer'), false)).toBe('eu');
  });
  it('null for the 3rd person, an ambiguous form, no rows, or a word that is also another kind of word', () => {
    expect(pronounFor(rows('tem', 'ter'), false)).toBeNull();
    expect(pronounFor(rows('queria', 'querer'), false)).toBeNull();
    expect(pronounFor([], false)).toBeNull();
    expect(pronounFor(rows('tenho', 'ter'), true)).toBeNull();
  });
});

describe('acceptedVariants (ruling 2, P12)', () => {
  const PRONOUNS: Record<string, 'eu' | 'tu' | 'nós'> = { temos: 'nós', quero: 'eu', tenho: 'eu', tens: 'tu', sei: 'eu' };
  const lex: PronounLex = { pronounOf: (w) => PRONOUNS[w] ?? null };

  it('"Temos uma pergunta." <-> "Nós temos uma pergunta."', () => {
    expect(acceptedVariants('Temos uma pergunta.', lex)).toEqual(['Nós temos uma pergunta.']);
    expect(acceptedVariants('Nós temos uma pergunta.', lex)).toEqual(['Temos uma pergunta.']);
  });

  it('"Eu quero ir." -> "Quero ir."', () => {
    expect(acceptedVariants('Eu quero ir.', lex)).toEqual(['Quero ir.']);
  });

  it('a 3rd-person sentence gets no added pronoun; one that starts with a 3rd-person pronoun may drop it', () => {
    expect(acceptedVariants('Tem a ementa em inglês?', lex)).toEqual([]);
    expect(acceptedVariants('Ela fica em Lisboa.', lex)).toEqual(['Fica em Lisboa.']);
  });

  it('never another person’s pronoun', () => {
    const vs = acceptedVariants('Temos uma pergunta.', lex);
    for (const p of ['Eu', 'Tu', 'Ele', 'Ela', 'Eles', 'Elas']) expect(vs.some((v) => v.startsWith(`${p} `))).toBe(false);
  });

  it('"o senhor" / "a senhora" before the verb: dropped, or after the verb', () => {
    expect(acceptedVariants('O senhor quer mais alguma coisa?', lex)).toEqual(['Quer mais alguma coisa?', 'Quer o senhor mais alguma coisa?']);
    expect(acceptedVariants('A senhora quer o frango cortado?', lex)).toEqual(['Quer o frango cortado?', 'Quer a senhora o frango cortado?']);
  });

  it('você is never dropped; a sentence not starting with a pronoun or a known verb gets nothing', () => {
    expect(acceptedVariants('Você quer ir?', lex)).toEqual([]);
    expect(acceptedVariants('Bom dia, queria um café.', lex)).toEqual([]);
  });

  it('"não" before the verb keeps its place after the added pronoun', () => {
    expect(acceptedVariants('Não sei, desculpe.', lex)).toEqual(['Eu não sei, desculpe.']);
  });
});

describe('pronounQueries', () => {
  it('the first word, and the second after "não", as pronounOf gets them', () => {
    expect(pronounQueries('Temos uma pergunta.')).toEqual(['temos']);
    expect(pronounQueries('Não sei, desculpe.')).toEqual(['não', 'sei']);
    expect(pronounQueries('')).toEqual([]);
  });
});

describe('collapseVariants', () => {
  it('the target’s score is the best of the target and its variants, with that text’s token count; the candidates follow', () => {
    // texts: target, 2 variants, 2 candidates
    expect(collapseVariants([-10, -4, -12, -8, -9], [5, 6, 4, 5, 5], 2)).toEqual({ scores: [-4, -8, -9], tokens: [6, 5, 5], fromVariant: 1 });
    expect(collapseVariants([-3, -4, -9], [5, 6, 5], 1)).toEqual({ scores: [-3, -9], tokens: [5, 5], fromVariant: null });
    expect(collapseVariants([-3, -9], [5, 5], 0)).toEqual({ scores: [-3, -9], tokens: [5, 5], fromVariant: null });
  });
  it('throws on mismatched lengths', () => {
    expect(() => collapseVariants([-3], [5, 5], 0)).toThrow(/collapseVariants/);
    expect(() => collapseVariants([-3], [5], 1)).toThrow(/collapseVariants/);
  });
});

describe('spanSlots', () => {
  it('maps a character span to word indexes of words(target)', () => {
    const t = 'Queria a conta, se faz favor.';
    expect(spanSlots(t, { start: 7, end: 14 })).toEqual([1, 2]);
    expect(spanSlots(t, { start: 0, end: 6 })).toEqual([0]);
  });
});

describe('creditFor (ruling 3)', () => {
  const byId = (id: string) => {
    const it = ITEMS.find((i) => i.id === id);
    if (it === undefined) throw new Error(id);
    return it;
  };
  const sentence = (pt: string) => {
    const s = SENTENCES.find((x) => x.pt === pt);
    if (s === undefined) throw new Error(pt);
    return s;
  };

  it('a slot inside another item the sentence teaches credits it; the frame’s blank is not the frame’s own', () => {
    const s = sentence('Queria a conta, se faz favor.');
    const frame = byId('queria-se-faz-favor');
    expect(creditFor(s.pt, 1, frame, s.teaches)).toEqual(['a-conta']);
    expect(creditFor(s.pt, 2, frame, s.teaches)).toEqual(['a-conta']);
  });

  it('a slot inside the card’s own item credits nothing else', () => {
    const s = sentence('Queria a conta, se faz favor.');
    expect(creditFor(s.pt, 1, byId('a-conta'), s.teaches)).toEqual([]);
    expect(creditFor(s.pt, 0, byId('queria-se-faz-favor'), s.teaches)).toEqual([]);
  });

  it('a slot in no item credits nothing', () => {
    const s = sentence('Queria o peixe com salada, se faz favor.');
    expect(creditFor(s.pt, 3, byId('o-peixe'), s.teaches)).toEqual([]);
  });
});

describe('firstWordHint (ruling 5)', () => {
  it('the target’s first word, without punctuation', () => {
    expect(firstWordHint('Temos uma pergunta.')).toBe('It starts with "Temos".');
    expect(firstWordHint('Sim, sou eu.')).toBe('It starts with "Sim".');
  });
});

describe('capCandidates (P21)', () => {
  const cands = Array.from({ length: 20 }, (_, i) => ({ text: `c${i}`, slot: 0, kind: 'article' as const }));
  it('target + variants + candidates are at most 20 scored texts; candidates are trimmed from the end', () => {
    expect(capCandidates(cands, 0).map((c) => c.text)).toEqual(cands.slice(0, 19).map((c) => c.text));
    expect(capCandidates(cands, 2).map((c) => c.text)).toEqual(cands.slice(0, 17).map((c) => c.text));
    expect(capCandidates(cands.slice(0, 5), 2)).toHaveLength(5);
  });
});
