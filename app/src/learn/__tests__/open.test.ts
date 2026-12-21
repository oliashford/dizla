import { OPEN_DISSIMILAR, OPEN_MARGIN, SPEAK_MARGIN } from '../../config';
import { dissimilarity, heardNothing, levenshtein, openCheck, plain, squash, withTranscript } from '../open';
import { verdict } from '../verdict';

const TALHO = ['o talho', 'a talho'];
const CONTA = ['a conta', 'o conta'];
const JANTAR = ['eu estou a fazer o jantar agora'];

/** openCheck with the config's margins. */
const check = (t: string, cands: string[], scores: number[], tScore: number | null) =>
  openCheck(t, cands, scores, tScore, OPEN_MARGIN, OPEN_DISSIMILAR);

describe('plain, squash, levenshtein', () => {
  it('plain folds accents and case and drops punctuation', () => {
    expect(plain('O Pão, por favor!')).toBe('o pao por favor');
    expect(plain('Io ești tu')).toBe('io esti tu');
  });

  it('squash also drops spaces', () => {
    expect(squash('A talho.')).toBe('atalho');
    expect(squash('Atalho')).toBe('atalho');
  });

  it('levenshtein counts edits', () => {
    expect(levenshtein('', '')).toBe(0);
    expect(levenshtein('abc', '')).toBe(3);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });
});

describe('heardNothing', () => {
  it('empty, blank or punctuation-only transcripts are nothing', () => {
    expect(heardNothing('')).toBe(true);
    expect(heardNothing('   ')).toBe(true);
    expect(heardNothing(' . ')).toBe(true);
    expect(heardNothing('a')).toBe(false);
  });
});

describe('withTranscript', () => {
  it('adds the normalised transcript as the last entry (no capitals or punctuation to penalise)', () => {
    expect(withTranscript(TALHO, 'Skibbedy, bibbedy bibbedy!')).toEqual([...TALHO, 'skibbedy bibbedy bibbedy']);
  });

  it('"O talho." is the target: nothing added', () => {
    expect(withTranscript(TALHO, 'O talho.')).toEqual(TALHO);
    expect(withTranscript(['o pão'], 'O pao!')).toEqual(['o pão']);
  });

  it('"Atalho" equals the variant "a talho" with spaces ignored: nothing added, verdict decides', () => {
    expect(withTranscript(TALHO, 'Atalho')).toEqual(TALHO);
    expect(verdict([-30, -12], SPEAK_MARGIN, TALHO)).toEqual({ kind: 'mistake', heard: 'a talho' });
  });

  it('throws on an empty transcript', () => {
    expect(() => withTranscript(CONTA, '')).toThrow(/empty/);
  });

  it('does not change the candidates passed in', () => {
    const cands = [...CONTA];
    withTranscript(cands, 'xyz');
    expect(cands).toEqual(CONTA);
  });
});

describe('dissimilarity', () => {
  it('edit distance over the longer length, to the closest candidate, spaces and punctuation ignored', () => {
    expect(dissimilarity('Atalho', TALHO)).toBe(0);
    expect(dissimilarity('a contra', CONTA)).toBeCloseTo(1 / 7, 5);
    expect(dissimilarity('Io ești tu afaza o janta agora', JANTAR)).toBeLessThan(OPEN_DISSIMILAR);
    expect(dissimilarity('skibbedy bibbedy bibbedy', TALHO)).toBeGreaterThan(OPEN_DISSIMILAR);
  });
});

describe('openCheck', () => {
  it('silence: an empty transcript is empty (unsure), whatever the closed scores say', () => {
    // Device numbers, Pixel 21 Dec: silence scored [-28.07, -27.80].
    expect(check('', TALHO, [-28.07, -27.8], null)).toEqual({ kind: 'empty' });
  });

  it('nonsense: far better fit AND unlike every candidate -> other', () => {
    // Device numbers for the closed set ([-33.4, -36.5]: alone, it calls this correct). The
    // transcript's -9.4 is illustrative, not measured.
    expect(verdict([-33.4, -36.5], SPEAK_MARGIN, TALHO).kind).toBe('correct');
    const r = check('skibbedy bibbedy bibbedy', TALHO, [-33.4, -36.5], -9.4);
    expect(r.kind).toBe('other');
  });

  it('accented but genuine speech: a big gap, yet close to the target -> closed (Ruling 47)', () => {
    // The spike's transcript of a learner saying the target; a gap of 20 is in the 11–33 range seen.
    const r = check('Io ești tu afaza o janta agora', JANTAR, [-60], -40);
    expect(r.kind).toBe('closed');
    expect(r.kind === 'closed' && r.openGap).toBe(20);
  });

  it('unlike every candidate but no better a fit -> closed', () => {
    expect(check('skibbedy bibbedy bibbedy', TALHO, [-12, -30], -10).kind).toBe('closed');
  });

  it('a clear take whose transcript is the target adds nothing: closed, verdict as before', () => {
    expect(withTranscript(CONTA, 'A conta')).toEqual(CONTA);
    expect(check('A conta', CONTA, [-16, -24], null)).toEqual({ kind: 'closed', openGap: null, dissimilarity: 0 });
  });

  it('a gap exactly at the margin stays closed', () => {
    expect(check('zzzzzzzz', CONTA, [-10, -20], -10 + OPEN_MARGIN).kind).toBe('closed');
  });

  it('reports openGap and dissimilarity', () => {
    const r = check('a contra', CONTA, [-18.5, -26], -17);
    expect(r).toEqual({ kind: 'closed', openGap: 1.5, dissimilarity: expect.closeTo(1 / 7, 5) });
  });

  it('throws on bad input', () => {
    expect(() => openCheck('x', ['a'], [], -1, 4, 0.5)).toThrow(/no candidate scores/);
    expect(() => openCheck('x', ['a'], [NaN], -1, 4, 0.5)).toThrow(/not a finite number/);
    expect(() => openCheck('x', ['a'], [-1], -Infinity, 4, 0.5)).toThrow(/not a finite number/);
    expect(() => openCheck('x', ['a'], [-1], -1, 0, 0.5)).toThrow(/margin/);
    expect(() => openCheck('x', ['a'], [-1], -1, 4, 1.5)).toThrow(/dissimilar/);
    expect(() => openCheck('x', ['a', 'b'], [-1], -1, 4, 0.5)).toThrow(/line up/);
  });
});

it('OPEN_MARGIN is 4 and OPEN_DISSIMILAR 0.5 (provisional, Rulings 46–47)', () => {
  expect(OPEN_MARGIN).toBe(4);
  expect(OPEN_DISSIMILAR).toBe(0.5);
});
