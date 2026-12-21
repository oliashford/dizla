// Phase 0 hearing test set (dizla-99w).
// `said` is exactly what the speaker reads aloud and is the reference for scoring.
// Learner-error phrases also carry the correct pt-PT form, so scoring can tell whether a
// recogniser kept the mistake (good for a tutor) or silently "fixed" it (bad).

export type TestPhrase = {
  id: string; // stable file-name stem, e.g. "p07"
  said: string;
  kind: 'correct' | 'learner-error';
  correctForm?: string;
  note?: string;
};

export const TEST_SET: TestPhrase[] = [
  { id: 'p01', kind: 'correct', said: 'Podemos encontrar-nos no centro comercial mais tarde?' },
  { id: 'p02', kind: 'correct', said: 'Vou precisar de mais tempo para terminar este trabalho.' },
  { id: 'p03', kind: 'correct', said: 'Vou deitar-me cedo esta noite porque estou cansado.' },
  { id: 'p04', kind: 'correct', said: 'Onde é que estacionaste o carro?' },
  { id: 'p05', kind: 'correct', said: 'Bom dia, queria meio quilo de carne picada, por favor.' },
  { id: 'p06', kind: 'correct', said: 'São vinte e quatro euros e cinquenta cêntimos.' },
  { id: 'p07', kind: 'correct', said: 'Ao pequeno-almoço como pão com manteiga.' },
  { id: 'p08', kind: 'correct', said: 'Apanhei o autocarro às oito e um quarto.' },
  { id: 'p09', kind: 'correct', said: 'A minha filha está a estudar na faculdade.' },
  { id: 'p10', kind: 'correct', said: 'Tens de desligar o telemóvel antes de entrar.' },
  { id: 'p11', kind: 'correct', said: 'Ontem fomos jantar a casa dos meus sogros.' },
  { id: 'p12', kind: 'correct', said: 'Pode trazer-me a conta, se faz favor?' },
  { id: 'p13', kind: 'correct', said: 'Moro em Portugal há três anos.' },
  { id: 'p14', kind: 'correct', said: 'Não percebi, pode repetir mais devagar?' },
  { id: 'p15', kind: 'correct', said: 'Quanto custa um bilhete de ida e volta para o Porto?' },
  {
    id: 'p16',
    kind: 'learner-error',
    said: 'Eu estou fazendo o jantar agora.',
    correctForm: 'Eu estou a fazer o jantar agora.',
    note: 'Brazilian gerund instead of "a + infinitive"',
  },
  {
    id: 'p17',
    kind: 'learner-error',
    said: 'A problema é muito grande.',
    correctForm: 'O problema é muito grande.',
    note: 'wrong gender',
  },
  {
    id: 'p18',
    kind: 'learner-error',
    said: 'Ontem eu vai ao supermercado.',
    correctForm: 'Ontem eu fui ao supermercado.',
    note: 'wrong tense and person',
  },
  {
    id: 'p19',
    kind: 'learner-error',
    said: 'Eu sou cansado hoje.',
    correctForm: 'Eu estou cansado hoje.',
    note: 'ser instead of estar',
  },
  {
    id: 'p20',
    kind: 'learner-error',
    said: 'Nós vamos se encontrar amanhã.',
    correctForm: 'Nós vamos encontrar-nos amanhã.',
    note: 'Brazilian clitic placement and wrong pronoun',
  },
  // The same five sentences said correctly, so each learner-error phrase has a matched pair (dizla-9rk).
  { id: 'p21', kind: 'correct', said: 'Eu estou a fazer o jantar agora.', note: 'correct version of p16' },
  { id: 'p22', kind: 'correct', said: 'O problema é muito grande.', note: 'correct version of p17' },
  { id: 'p23', kind: 'correct', said: 'Ontem eu fui ao supermercado.', note: 'correct version of p18' },
  { id: 'p24', kind: 'correct', said: 'Eu estou cansado hoje.', note: 'correct version of p19' },
  { id: 'p25', kind: 'correct', said: 'Nós vamos encontrar-nos amanhã.', note: 'correct version of p20' },
];

export const SPEAKERS = ['oli', 'jo'] as const;
export type Speaker = (typeof SPEAKERS)[number];
