// Same minimal pairs as spikes/hearing-eval/candidates.py (dizla-9rk): [correct, learner variant].
// p16-p20 are recorded with the variant (the mistake), p21-p25 are the same sentences said correctly.
const BASE: Record<string, [string, string]> = {
  p02: ['Vou precisar de mais tempo para terminar este trabalho.', 'Vou precisa de mais tempo para terminar este trabalho.'],
  p03: ['Vou deitar-me cedo esta noite porque estou cansado.', 'Vou deixar-me cedo esta noite porque estou cansado.'],
  p04: ['Onde é que estacionaste o carro?', 'Onde é que estacionaste o caro?'],
  p16: ['Eu estou a fazer o jantar agora.', 'Eu estou fazendo o jantar agora.'],
  p17: ['O problema é muito grande.', 'A problema é muito grande.'],
  p18: ['Ontem eu fui ao supermercado.', 'Ontem eu vai ao supermercado.'],
  p19: ['Eu estou cansado hoje.', 'Eu sou cansado hoje.'],
  p20: ['Nós vamos encontrar-nos amanhã.', 'Nós vamos se encontrar amanhã.'],
};

export const PAIRS: Record<string, [string, string]> = { ...BASE };
for (const id of ['p16', 'p17', 'p18', 'p19', 'p20']) PAIRS[`p${Number(id.slice(1)) + 5}`] = BASE[id];

/** Which candidate the take should match, when it is known (pronunciation takes p02-p04 are unlabelled). */
export function expectedFor(id: string): 'correct' | 'variant' | null {
  const n = Number(id.slice(1));
  if (n >= 16 && n <= 20) return 'variant';
  if (n >= 21 && n <= 25) return 'correct';
  return null;
}
