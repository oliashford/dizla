import { ITEMS } from '../../content/packs';
import { candidates, MAX_CANDIDATES } from '../candidates';
import { displayPt } from '../display';
import { fold } from '../search';
import type { Item } from '../types';
import { item } from '../__fixtures__/item';
import VERB_FORMS from '../__fixtures__/verb-forms.json';

/**
 * verb-forms.json is copied verbatim from the real dictionary.db (every form row of each verb
 * lemma, in rowid order, tags exactly as stored), so these tests see the real tag shapes:
 *   select f.form, f.tags from form f join lemma l on l.id = f.lemma_id
 *   where l.word = ? and l.pos = 'verb' order by f.rowid
 */
const FORMS: Record<string, { form: string; tags: string }[]> = VERB_FORMS;

const pack = (pt: string): Item => {
  const found = ITEMS.find((i) => i.pt === pt);
  if (!found) throw new Error(`no pack item ${pt}`);
  return found;
};

const formsFor = (i: Item) => (i.pos === 'verb' ? FORMS[i.pt] : []);

describe('candidates (brief cases)', () => {
  it('candidates(a ementa) includes "o ementa"', () => {
    expect(candidates(pack('a ementa'), [])).toContain('o ementa');
  });

  it('candidates(jogar, forms) includes "jogo" and never repeats the target', () => {
    const jogar = item({ id: 'jogar', pt: 'jogar', pos: 'verb', gender: null });
    const out = candidates(jogar, FORMS.jogar);
    expect(out).toContain('jogo');
    expect(out.filter((c) => fold(c) === fold('jogar'))).toEqual(['jogar']);
  });

  it('a phrase with no swappable article -> [target]', () => {
    expect(candidates(pack('quem ganhou?'), [])).toEqual(['quem ganhou?']);
    expect(candidates(pack('faz favor!'), [])).toEqual(['faz favor!']);
  });
});

describe('candidates: nouns', () => {
  it('swaps the article to the opposite gender, target first', () => {
    expect(candidates(pack('o comboio'), [])).toEqual(['o comboio', 'a comboio']);
    expect(candidates(pack('a água'), [])).toEqual(['a água', 'o água']);
  });

  it('swaps only the leading article of a multi-word noun', () => {
    expect(candidates(pack('o cartão amarelo'), [])).toEqual(['o cartão amarelo', 'a cartão amarelo']);
    expect(candidates(pack('a casa de banho'), [])).toEqual(['a casa de banho', 'o casa de banho']);
  });

  it('a plural noun gets the opposite plural article and its own singular article', () => {
    const malas = item({ id: 'as-malas', pt: 'as malas', gender: 'f' });
    expect(candidates(malas, [])).toEqual(['as malas', 'os malas', 'a malas']);
  });

  it('indefinite articles swap um <-> uma', () => {
    const mesa = item({ id: 'uma-mesa', pt: 'uma mesa', gender: 'f' });
    expect(candidates(mesa, [])).toEqual(['uma mesa', 'um mesa']);
  });

  it('a bare noun with known gender is scored as displayed (article added)', () => {
    const bare = item({ id: 'comboio', pt: 'comboio', gender: 'm' });
    expect(candidates(bare, [])).toEqual(['o comboio', 'a comboio']);
  });

  it('a noun with unknown gender has no article to swap -> [target]', () => {
    const bare = item({ id: 'xyz', pt: 'xyz', gender: null });
    expect(candidates(bare, [])).toEqual(['xyz']);
  });

  it('an mf noun is scored as its bare word (o/a would be read aloud) -> [word]', () => {
    const mf = item({ id: 'colega', pt: 'colega', gender: 'mf' });
    expect(candidates(mf, [])).toEqual(['colega']);
  });
});

describe('candidates: verbs', () => {
  const verb = (pt: string) => item({ id: pt, pt, pos: 'verb', gender: null });

  it('jogar: present-tense persons (eu, ele, nós, eles), in that order', () => {
    expect(candidates(verb('jogar'), FORMS.jogar)).toEqual(['jogar', 'jogo', 'joga', 'jogamos', 'jogam']);
  });

  it('an irregular verb uses its real forms (pedir -> peço)', () => {
    expect(candidates(verb('pedir'), FORMS.pedir)).toEqual(['pedir', 'peço', 'pede', 'pedimos', 'pedem']);
  });

  it('a conjugated target: same tense, other persons first, then the infinitive', () => {
    expect(candidates(verb('jogo'), FORMS.jogar)).toEqual(['jogo', 'joga', 'jogamos', 'jogam', 'jogar']);
    expect(candidates(verb('jogou'), FORMS.jogar)).toEqual(['jogou', 'joguei', 'jogámos', 'jogaram', 'jogar']);
  });

  it('skips pre-AO90, Brazilian, obsolete and negative-imperative forms', () => {
    const forms = [
      { form: 'jogar', tags: '["impersonal", "infinitive"]' },
      { form: 'jogo', tags: '["first-person", "indicative", "present", "singular", "pre-AO90"]' },
      { form: 'joga', tags: '["indicative", "present", "singular", "third-person", "Brazil"]' },
      { form: 'jogamos', tags: '["first-person", "indicative", "plural", "present", "obsolete"]' },
      { form: 'não jogam', tags: '["indicative", "plural", "present", "third-person", "negative"]' },
      { form: 'jogam', tags: '["indicative", "plural", "present", "third-person"]' },
    ];
    expect(candidates(verb('jogar'), forms)).toEqual(['jogar', 'jogam']);
  });

  it('skips forms equal to the target once folded, and dedupes by fold', () => {
    const forms = [
      { form: 'jogar', tags: '["impersonal", "infinitive"]' },
      { form: 'Jogar', tags: '["first-person", "indicative", "present", "singular"]' },
      { form: 'joga', tags: '["indicative", "present", "singular", "third-person"]' },
      { form: 'jogá', tags: '["first-person", "indicative", "plural", "present"]' },
    ];
    expect(candidates(verb('jogar'), forms)).toEqual(['jogar', 'joga']);
  });

  it('throws loudly when a verb has no dictionary forms at all', () => {
    expect(() => candidates(verb('jogar'), [])).toThrow(/no dictionary forms.*jogar/);
  });

  it('throws on tags that are not a JSON array of strings', () => {
    expect(() => candidates(verb('jogar'), [{ form: 'jogo', tags: 'present' }])).toThrow(/tags/);
  });
});

describe('candidates: phrases', () => {
  it('swaps each known-gender noun article, one mistake per variant', () => {
    expect(candidates(pack('a conta, por favor'), [])).toEqual(['a conta, por favor', 'o conta, por favor']);
    expect(candidates(pack('uma mesa para dois, por favor'), [])).toEqual([
      'uma mesa para dois, por favor',
      'um mesa para dois, por favor',
    ]);
  });

  it('swaps the article inside contractions (do <-> da, à <-> ao, às <-> aos)', () => {
    expect(candidates(pack('onde é a paragem do autocarro?'), [])).toEqual([
      'onde é a paragem do autocarro?',
      'onde é o paragem do autocarro?',
      'onde é a paragem da autocarro?',
    ]);
    expect(candidates(pack('estou à espera do autocarro'), [])).toEqual([
      'estou à espera do autocarro',
      'estou à espera da autocarro',
    ]);
    expect(candidates(pack('pode cortar às fatias?'), [])).toEqual(['pode cortar às fatias?', 'pode cortar aos fatias?']);
  });

  it('leaves "a" alone when it is a preposition, not the noun article', () => {
    // "a que horas", "estou a ver": no known noun follows "a".
    expect(candidates(pack('a que horas parte o comboio?'), [])).toEqual([
      'a que horas parte o comboio?',
      'a que horas parte a comboio?',
    ]);
    expect(candidates(pack('estou a ver o jogo'), [])).toEqual(['estou a ver o jogo', 'estou a ver a jogo']);
  });

  it('leaves nouns whose gender is unknown (not a pack noun) alone', () => {
    expect(candidates(pack('queria um café'), [])).toEqual(['queria um café']);
    expect(candidates(pack('qual é o resultado?'), [])).toEqual(['qual é o resultado?']);
  });

  it('keeps a capitalised article capitalised', () => {
    const p = item({ id: 'p', pt: 'A conta, por favor', kind: 'phrase', pos: 'other', gender: null });
    expect(candidates(p, [])).toEqual(['A conta, por favor', 'O conta, por favor']);
  });
});

describe('candidates: adjectives and other words', () => {
  it('have no generated mistakes (a gender/number form is not wrong for an English gloss) -> [target]', () => {
    expect(candidates(pack('magro'), [])).toEqual(['magro']);
    expect(candidates(pack('atrasado'), [])).toEqual(['atrasado']);
  });
});

describe('candidates for every real pack item', () => {
  it.each(ITEMS.map((i) => [i.pt, i] as const))('%s: target first, no duplicates, at most 6', (_pt, i) => {
    const out = candidates(i, formsFor(i));
    expect(out[0]).toBe(displayPt(i));
    expect(out.length).toBeLessThanOrEqual(MAX_CANDIDATES);
    expect(new Set(out.map(fold)).size).toBe(out.length);
    expect(out.every((c) => c.trim() !== '')).toBe(true);
  });

  it('caps at 6', () => {
    expect(MAX_CANDIDATES).toBe(6);
  });

  it('every noun variant differs from the target only in its article', () => {
    for (const i of ITEMS.filter((x) => x.kind === 'word' && x.pos === 'noun')) {
      const [target, ...variants] = candidates(i, []);
      const rest = target.slice(target.indexOf(' '));
      expect(variants.length).toBeGreaterThan(0);
      for (const v of variants) {
        expect(v.slice(v.indexOf(' '))).toBe(rest);
        expect(v.split(' ')[0]).toMatch(/^(o|a|os|as|um|uma)$/);
        expect(v.split(' ')[0]).not.toBe(target.split(' ')[0]);
      }
    }
  });

  it('every pack verb gets 4 real variants from its forms', () => {
    for (const i of ITEMS.filter((x) => x.pos === 'verb')) {
      const out = candidates(i, FORMS[i.pt]);
      expect(out).toHaveLength(5);
      const real = new Set(FORMS[i.pt].map((f) => f.form));
      expect(out.every((c) => real.has(c))).toBe(true);
    }
  });
});
