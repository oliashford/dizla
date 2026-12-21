import { OPEN_MARGIN, SPEAK_MARGIN } from '../../config';
import { heardNothing, openCheck, withTranscript } from '../open';
import { verdict } from '../verdict';

// Device numbers from the Pixel, 21 Dec (Ruling 46).
const TALHO = ['o talho', 'a talho'];
const CONTA = ['a conta', 'o conta'];

describe('heardNothing', () => {
  it('empty, blank or punctuation-only transcripts are nothing', () => {
    expect(heardNothing('')).toBe(true);
    expect(heardNothing('   ')).toBe(true);
    expect(heardNothing(' . ')).toBe(true);
    expect(heardNothing('a')).toBe(false);
  });
});

describe('withTranscript', () => {
  it('adds the transcript as the last entry', () => {
    expect(withTranscript(TALHO, 'skibbedy bibbedy bibbedy')).toEqual([...TALHO, 'skibbedy bibbedy bibbedy']);
  });

  it('does not add a transcript that folds equal to a candidate (case, accents, punctuation)', () => {
    expect(withTranscript(CONTA, 'A conta.')).toEqual(CONTA);
    expect(withTranscript(CONTA, 'O CONTA')).toEqual(CONTA);
    expect(withTranscript(['o pão'], 'O pao!')).toEqual(['o pão']);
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

describe('openCheck', () => {
  it('silence: an empty transcript is unsure (empty), whatever the closed scores say', () => {
    expect(openCheck('', [-28.07, -27.8], null, OPEN_MARGIN)).toEqual({ kind: 'empty' });
  });

  it('nonsense whose transcript fits far better than any candidate is other', () => {
    // "skibbedy bibbedy bibbedy" for o talho: the closed set alone called it correct.
    expect(verdict([-33.4, -36.5], SPEAK_MARGIN, TALHO).kind).toBe('correct');
    const r = openCheck('skibbedy bibbedy bibbedy', [-33.4, -36.5], -9.4, OPEN_MARGIN);
    expect(r.kind).toBe('other');
    expect(r.kind === 'other' && r.openGap).toBeCloseTo(24, 5);
  });

  it('a clear take whose transcript is the target adds nothing: closed, verdict as before', () => {
    const texts = withTranscript(CONTA, 'A conta');
    expect(texts).toEqual(CONTA);
    expect(openCheck('A conta', [-16, -24], null, OPEN_MARGIN)).toEqual({ kind: 'closed', openGap: null });
    expect(verdict([-16, -24], SPEAK_MARGIN, CONTA).kind).toBe('correct');
  });

  it('a transcript a little off the target (an ASR slip) stays closed', () => {
    expect(openCheck('a contra', [-18.5, -26], -17, OPEN_MARGIN)).toEqual({ kind: 'closed', openGap: 1.5 });
    expect(openCheck('a contra', [-18.5, -26], -30, OPEN_MARGIN)).toEqual({ kind: 'closed', openGap: -11.5 });
  });

  it('a gap exactly at the margin stays closed', () => {
    expect(openCheck('x', [-10, -20], -10 + OPEN_MARGIN, OPEN_MARGIN)).toEqual({ kind: 'closed', openGap: OPEN_MARGIN });
  });

  it('throws on bad input', () => {
    expect(() => openCheck('x', [], -1, 4)).toThrow(/no candidate scores/);
    expect(() => openCheck('x', [NaN], -1, 4)).toThrow(/not a finite number/);
    expect(() => openCheck('x', [-1], -Infinity, 4)).toThrow(/not a finite number/);
    expect(() => openCheck('x', [-1], -1, 0)).toThrow(/margin/);
  });
});

it('OPEN_MARGIN is 4 (provisional, Ruling 46)', () => {
  expect(OPEN_MARGIN).toBe(4);
});
