import { DROPPED_MARGIN, SENTENCE_FLOOR_PER_TOKEN, SENTENCE_MARGIN, SENTENCE_OPEN_DISSIMILAR, SENTENCE_OPEN_MARGIN, WEAK_WORD } from '../../config';
import { wordDissimilarity } from '../open';
import type { SlotCandidate } from '../sentenceCandidates';
import { alignWeakWords, callSentence, weakWords } from '../sentenceVerdict';

const TARGET = 'Tem a ementa em inglês?';
const SAME: SlotCandidate = { text: 'Tem o ementa em inglês?', slot: 1, kind: 'article' };
const DROPPED: SlotCandidate = { text: 'Tem ementa em inglês?', slot: 1, kind: 'dropped' };
const VERB: SlotCandidate = { text: 'Têm a ementa em inglês?', slot: 0, kind: 'verb' };
const CANDS = [SAME, DROPPED, VERB];
const TOKENS = [8, 8, 7, 8];

describe('config', () => {
  it('has the provisional sentence thresholds', () => {
    expect(SENTENCE_FLOOR_PER_TOKEN).toBe(-3);
    expect(SENTENCE_MARGIN).toBe(1.0);
    expect(DROPPED_MARGIN).toBe(6);
    expect(SENTENCE_OPEN_MARGIN).toBe(4);
    expect(SENTENCE_OPEN_DISSIMILAR).toBe(0.5);
    expect(WEAK_WORD).toBe(-5);
  });
});

describe('wordDissimilarity', () => {
  it('is 0 for the same words, ignoring case, accents and punctuation', () => {
    expect(wordDissimilarity('Tem a ementa em inglês?', 'tem a ementa em ingles')).toBe(0);
  });
  it('is one wrong word in 8 = 0.125', () => {
    expect(wordDissimilarity('eu fui ao mercado ontem com a mãe', 'eu fui ao mercado ontem com o mãe')).toBe(0.125);
  });
  it('counts a dropped word against the longer count', () => {
    expect(wordDissimilarity('Tem a ementa em inglês?', 'Tem ementa em inglês?')).toBe(0.2);
  });
  it('is 1 for nothing in common', () => {
    expect(wordDissimilarity('skibbedy bibbedy', 'o talho')).toBe(1);
  });
  it('is 0 for two empty texts', () => {
    expect(wordDissimilarity('', '?')).toBe(0);
  });
});

describe('callSentence', () => {
  it('target best by >= the margin and above the per-token floor -> correct', () => {
    expect(callSentence(TARGET, CANDS, [-10, -11, -20, -20], TOKENS, 'tem a ementa em inglês', null)).toEqual({ kind: 'correct' });
  });

  it('target best by less than the margin -> unsure', () => {
    expect(callSentence(TARGET, CANDS, [-10, -10.9, -20, -20], TOKENS, 'tem a ementa em inglês', null)).toEqual({ kind: 'unsure' });
  });

  it('a same-length candidate best by >= the margin -> mistake with its text and slot', () => {
    expect(callSentence(TARGET, CANDS, [-11, -10, -20, -20], TOKENS, 'tem o ementa em inglês', null)).toEqual({
      kind: 'mistake',
      heard: SAME.text,
      slot: 1,
    });
  });

  it('a verb candidate best -> mistake naming its slot', () => {
    expect(callSentence(TARGET, CANDS, [-12, -20, -20, -10], TOKENS, 'x', null)).toEqual({ kind: 'mistake', heard: VERB.text, slot: 0 });
  });

  it('a dropped candidate best by 5.9 -> unsure; by 6.1 -> mistake', () => {
    expect(callSentence(TARGET, CANDS, [-15.9, -30, -10, -30], TOKENS, 'x', null)).toEqual({ kind: 'unsure' });
    expect(callSentence(TARGET, CANDS, [-16.1, -30, -10, -30], TOKENS, 'x', null)).toEqual({
      kind: 'mistake',
      heard: DROPPED.text,
      slot: 1,
    });
  });

  it('best above the margin but under the per-token floor -> unsure', () => {
    // floor for the target: -3 × 8 = -24
    expect(callSentence(TARGET, CANDS, [-25, -40, -40, -40], TOKENS, 'x', null)).toEqual({ kind: 'unsure' });
    expect(callSentence(TARGET, CANDS, [-23.9, -40, -40, -40], TOKENS, 'x', null)).toEqual({ kind: 'correct' });
  });

  it("uses the winning candidate's own token count for the floor", () => {
    // dropped has 7 tokens: floor -21
    expect(callSentence(TARGET, CANDS, [-40, -40, -21.5, -40], TOKENS, 'x', null)).toEqual({ kind: 'unsure' });
    expect(callSentence(TARGET, CANDS, [-40, -40, -20.5, -40], TOKENS, 'x', null)).toEqual({ kind: 'mistake', heard: DROPPED.text, slot: 1 });
  });

  it('works with no candidates: the target alone needs only the floor', () => {
    expect(callSentence(TARGET, [], [-10], [8], 'x', null)).toEqual({ kind: 'correct' });
    expect(callSentence(TARGET, [], [-30], [8], 'x', null)).toEqual({ kind: 'unsure' });
  });

  it('transcript beats the best by more than 4 and is word-dissimilar >= 0.5 -> other', () => {
    expect(callSentence(TARGET, CANDS, [-10, -20, -20, -20], TOKENS, 'skibbedy bibbedy bop', -5)).toEqual({ kind: 'other' });
  });

  it('transcript gap of exactly 4 -> not other', () => {
    expect(callSentence(TARGET, CANDS, [-10, -20, -20, -20], TOKENS, 'skibbedy bibbedy bop', -6)).toEqual({ kind: 'correct' });
  });

  it('one wrong word in 8 is never other, however big the gap', () => {
    const target = 'eu fui ao mercado ontem com a mãe';
    expect(callSentence(target, [], [-10], [12], 'eu fui ao mercado ontem com o mãe', 50)).toEqual({ kind: 'correct' });
  });

  it('the open check takes the closest of target and candidates', () => {
    // the transcript equals the dropped candidate word for word: dissimilarity 0 -> not other
    expect(callSentence(TARGET, CANDS, [-10, -20, -20, -20], TOKENS, 'tem ementa em ingles', 50)).toEqual({ kind: 'unsure' });
  });

  it('a transcript squash-equal to the target with a mistake verdict -> unsure', () => {
    expect(callSentence(TARGET, CANDS, [-11, -10, -20, -20], TOKENS, 'Tem a ementa em inglês', null)).toEqual({ kind: 'unsure' });
  });

  it('a transcript squash-equal to a candidate with a correct verdict -> unsure', () => {
    expect(callSentence(TARGET, CANDS, [-10, -11, -20, -20], TOKENS, 'tem o ementa em ingles', null)).toEqual({ kind: 'unsure' });
  });

  it('the guards abstain for a candidate that squashes equal to the target (Têm/Tem): the transcript cannot tell them apart', () => {
    expect(callSentence(TARGET, CANDS, [-10, -11, -20, -20], TOKENS, 'Tem a ementa em inglês', null)).toEqual({ kind: 'correct' });
    expect(callSentence(TARGET, CANDS, [-12, -20, -20, -10], TOKENS, 'Tem a ementa em inglês', null)).toEqual({
      kind: 'mistake',
      heard: VERB.text,
      slot: 0,
    });
  });

  it('heardNothing -> unsure, without needing scores', () => {
    expect(callSentence(TARGET, CANDS, [], [], '', null)).toEqual({ kind: 'unsure' });
    expect(callSentence(TARGET, CANDS, [], [], ' . ', null)).toEqual({ kind: 'unsure' });
  });

  it('throws on NaN, naming it', () => {
    expect(() => callSentence(TARGET, CANDS, [-10, NaN, -20, -20], TOKENS, 'x', null)).toThrow(/score 1.*NaN/);
  });

  it('throws on a non-finite transcript score', () => {
    expect(() => callSentence(TARGET, CANDS, [-10, -11, -20, -20], TOKENS, 'x', Infinity)).toThrow(/transcript/);
  });

  it('throws on a length mismatch, naming it', () => {
    expect(() => callSentence(TARGET, CANDS, [-10, -11, -20], TOKENS, 'x', null)).toThrow(/3 scores and 4 tokens for 4 candidates/);
    expect(() => callSentence(TARGET, CANDS, [-10, -11, -20, -20], [8, 8, 7], 'x', null)).toThrow(/tokens/);
  });

  it('throws on a token count that is not a positive integer', () => {
    expect(() => callSentence(TARGET, CANDS, [-10, -11, -20, -20], [8, 0, 7, 8], 'x', null)).toThrow(/token count 1/);
    expect(() => callSentence(TARGET, CANDS, [-10, -11, -20, -20], [8, 8, 7.5, 8], 'x', null)).toThrow(/token count 2/);
  });

  it('throws on an empty target', () => {
    expect(() => callSentence('  ', [], [-10], [8], 'x', null)).toThrow(/target/);
  });
});

describe('weakWords', () => {
  it('returns the indexes scoring under WEAK_WORD', () => {
    expect(
      weakWords([
        { text: 'Eu', score: -1 },
        { text: 'fui', score: -9.3 },
      ]),
    ).toEqual([1]);
  });
  it('keeps native indexes even across empty and <unk> words', () => {
    expect(
      weakWords([
        { text: '', score: -9 },
        { text: '<unk>', score: -1 },
        { text: 'fui', score: -6 },
      ]),
    ).toEqual([0, 2]);
  });
});

describe('alignWeakWords', () => {
  it('maps weak native words onto words(target) by folded text', () => {
    expect(
      alignWeakWords('Tem a ementa em inglês?', [
        { text: 'Tem', score: -1 },
        { text: 'a', score: -7 },
        { text: 'ementa', score: -2 },
        { text: 'em', score: -1 },
        { text: 'inglês?', score: -8 },
      ]),
    ).toEqual([1, 4]);
  });

  it('skips empty and <unk> native words', () => {
    expect(
      alignWeakWords('Eu  fui ao café.', [
        { text: 'Eu', score: -1 },
        { text: '', score: -20 },
        { text: 'fui', score: -9 },
        { text: '<unk>', score: -20 },
        { text: 'ao', score: -1 },
        { text: 'cafe', score: -6 },
      ]),
    ).toEqual([1, 3]);
  });

  it('returns [] when the texts do not line up', () => {
    expect(
      alignWeakWords('Eu fui ao café.', [
        { text: 'Eu', score: -1 },
        { text: 'fui', score: -9 },
        { text: 'ao', score: -1 },
        { text: 'bar', score: -9 },
      ]),
    ).toEqual([]);
  });

  it('returns [] when the counts do not line up', () => {
    expect(
      alignWeakWords('Eu fui ao café.', [
        { text: 'Eu', score: -1 },
        { text: 'fui', score: -9 },
      ]),
    ).toEqual([]);
  });

  it('returns [] when nothing is weak', () => {
    expect(alignWeakWords('Eu fui', [{ text: 'Eu', score: -1 }, { text: 'fui', score: -2 }])).toEqual([]);
  });
});
