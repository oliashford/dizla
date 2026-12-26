import { checkScoreResult, type ScoreResult } from '../../modules/voice-lab/src/HearingModule';

function good(): ScoreResult {
  return {
    scores: [-1.5, -9.25],
    tokens: [4, 5],
    targetWords: [
      { text: 'O', score: -0.5 },
      { text: 'problema', score: -1 },
    ],
    encodeMs: 120,
    scoreMs: 40,
    audioSec: 2.1,
    rssMb: 900,
    peakRssMb: 950,
  };
}

describe('checkScoreResult', () => {
  it('passes a good result through', () => {
    const r = good();
    expect(checkScoreResult(r, 2)).toBe(r);
  });

  it('throws on tokens of the wrong length', () => {
    expect(() => checkScoreResult({ ...good(), tokens: [4] }, 2)).toThrow(/tokens/);
  });

  it('throws on a missing targetWords', () => {
    const { targetWords: _, ...rest } = good();
    expect(() => checkScoreResult(rest, 2)).toThrow(/targetWords/);
  });

  it('throws on a non-finite score, naming it', () => {
    expect(() => checkScoreResult({ ...good(), scores: [-1, NaN] }, 2)).toThrow(/score 1/);
  });

  it('throws on scores of the wrong length', () => {
    expect(() => checkScoreResult({ ...good(), scores: [-1] }, 2)).toThrow(/scores/);
  });

  it('throws on a bad targetWords entry', () => {
    expect(() => checkScoreResult({ ...good(), targetWords: [{ text: 'O', score: Infinity }] }, 2)).toThrow(/targetWords\[0\]/);
    expect(() => checkScoreResult({ ...good(), targetWords: [] }, 2)).toThrow(/targetWords/);
  });

  it('throws on a non-integer token count', () => {
    expect(() => checkScoreResult({ ...good(), tokens: [4, 1.5] }, 2)).toThrow(/tokens\[1\]/);
  });

  it('throws on a missing timing field', () => {
    const { scoreMs: _, ...rest } = good();
    expect(() => checkScoreResult(rest, 2)).toThrow(/scoreMs/);
  });

  it('throws on something that is not an object', () => {
    expect(() => checkScoreResult(null, 2)).toThrow(/ScoreResult/);
  });
});
