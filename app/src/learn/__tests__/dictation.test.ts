import { dictationHint, markDictation } from '../dictation';

const statuses = (r: ReturnType<typeof markDictation>) => r.words.map((w) => `${w.said}:${w.status}`);

describe('markDictation (Review Focus 3)', () => {
  it('missing accents, capitals and punctuation are a typo, still right: "nao tenho tempo"', () => {
    const r = markDictation('Não tenho tempo.', 'nao tenho tempo');
    expect(r.ok).toBe(true);
    expect(r.words).toEqual([
      { said: 'Não', typed: 'nao', status: 'typo' },
      { said: 'tenho', typed: 'tenho', status: 'right' },
      { said: 'tempo', typed: 'tempo', status: 'right' },
    ]);
  });

  it('capitals and punctuation alone are right, not a typo', () => {
    const r = markDictation('Não tenho tempo.', 'NÃO, tenho tempo!');
    expect(r.ok).toBe(true);
    expect(statuses(r)).toEqual(['Não:right', 'tenho:right', 'tempo:right']);
  });

  it('a dropped word is missing: "tenho tempo"', () => {
    const r = markDictation('Não tenho tempo.', 'tenho tempo');
    expect(r.ok).toBe(false);
    expect(r.words[0]).toEqual({ said: 'Não', typed: null, status: 'missing' });
    expect(statuses(r).slice(1)).toEqual(['tenho:right', 'tempo:right']);
  });

  it('one letter off in a 5+ letter word is a typo: "Não tenho tempos"', () => {
    const r = markDictation('Não tenho tempo.', 'Não tenho tempos');
    expect(r.ok).toBe(true);
    expect(r.words[2]).toEqual({ said: 'tempo', typed: 'tempos', status: 'typo' });
  });

  it('a swapped pair of letters is one edit (Damerau): "tneho"', () => {
    expect(markDictation('Não tenho tempo.', 'não tneho tempo').words[1].status).toBe('typo');
  });

  it('a different real word is wrong: "Não temos tempo"', () => {
    const r = markDictation('Não tenho tempo.', 'Não temos tempo');
    expect(r.ok).toBe(false);
    expect(r.words[1]).toEqual({ said: 'tenho', typed: 'temos', status: 'wrong' });
  });

  it('a different real word one letter off is still wrong, never a typo ("tenha" for "tenho")', () => {
    // "tenha" is a word dizla teaches nowhere, so it is passed as known here.
    const r = markDictation('Não tenho tempo.', 'Não tenha tempo', new Set(['tenha']));
    expect(r.words[1].status).toBe('wrong');
  });

  it('short words get no letter of slack: "e" for "o" is wrong', () => {
    expect(markDictation('O peixe é fresco?', 'e peixe é fresco').words[0].status).toBe('wrong');
  });

  it('an extra typed word makes it not ok, though every word said is there, and is listed where it was typed', () => {
    const r = markDictation('Não tenho tempo.', 'Não tenho muito tempo');
    expect(statuses(r)).toEqual(['Não:right', 'tenho:right', 'tempo:right']);
    expect(r.ok).toBe(false);
    expect(r.extra).toEqual([{ typed: 'muito', before: 2 }]);
  });

  it('an extra word at the end comes before words.length', () => {
    const r = markDictation('Não tenho tempo.', 'Não tenho tempo hoje');
    expect(r.ok).toBe(false);
    expect(r.extra).toEqual([{ typed: 'hoje', before: 3 }]);
  });

  it('no extra words: extra is empty', () => {
    expect(markDictation('Não tenho tempo.', 'nao tenho tempo').extra).toEqual([]);
  });

  it('empty input: every word missing', () => {
    const r = markDictation('Não tenho tempo.', '   ');
    expect(r.ok).toBe(false);
    expect(r.words.every((w) => w.status === 'missing')).toBe(true);
  });

  it('keeps hyphenated words whole: "dar-me"', () => {
    const r = markDictation('Pode dar-me a conta?', 'pode dar-me a conta');
    expect(r.ok).toBe(true);
    expect(r.words.map((w) => w.said)).toEqual(['Pode', 'dar-me', 'a', 'conta']);
  });
});

describe('dictationHint', () => {
  it('shows the words got, and the first letter of each word wrong or missing', () => {
    expect(dictationHint(markDictation('Não tenho tempo.', 'Não temos'))).toBe('Não t… t…');
  });

  it('extras only: names them, and never shows the sentence', () => {
    const hint = dictationHint(markDictation('Não tenho tempo.', 'Não tenho muito tempo'));
    expect(hint).toBe('Not in the sentence: muito');
    expect(hint).not.toContain('tenho');
  });

  it('several extras, comma-separated, after the letters of a wrong word', () => {
    expect(dictationHint(markDictation('Não tenho tempo.', 'Não temos muito tempo hoje'))).toBe('Não t… tempo · Not in the sentence: muito, hoje');
  });
});
