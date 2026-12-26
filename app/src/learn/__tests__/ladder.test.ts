import { ITEMS, sentencesFor, type Sentence } from '../../content/packs';
import type { History } from '../../db/learner';
import { ladderStep, pickSaySentence, pickSentence } from '../ladder';
import { item } from '../__fixtures__/item';

const h = (over: Partial<History>): History => ({ attempts: 0, correct: 0, recallDays: 0, lastSentence: null, ...over });
const state = { level: 1 as const, due: 1 };

describe('ladderStep', () => {
  it('never seen: 0 (Meet)', () => {
    expect(ladderStep(undefined, undefined)).toBe(0);
    expect(ladderStep(undefined, h({}))).toBe(0);
  });

  it('options (1) while fewer than 2 correct, unhelped answers', () => {
    expect(ladderStep(state, undefined)).toBe(1);
    expect(ladderStep(undefined, h({ attempts: 1, correct: 1 }))).toBe(1);
    expect(ladderStep(state, h({ attempts: 3, correct: 1 }))).toBe(1);
  });

  it('two correct: recall (2); two recall days: use (3)', () => {
    expect(ladderStep(state, h({ attempts: 2, correct: 2 }))).toBe(2);
    expect(ladderStep(state, h({ attempts: 2, correct: 2, recallDays: 1 }))).toBe(2);
    expect(ladderStep(state, h({ attempts: 4, correct: 4, recallDays: 2 }))).toBe(3);
  });

  it('a miss after two correct stays 2: options never come back', () => {
    expect(ladderStep({ level: 0, due: 1, lastWrong: 'x' }, h({ attempts: 3, correct: 2 }))).toBe(2);
  });
});

describe('pickSentence (Review Focus 1)', () => {
  const card = item({ id: 'c', pt: 'c' });
  const s = (id: string, teaches: string[], band: 'short' | 'long' = 'short'): Sentence => ({ id, pt: `pt ${id}`, en: `en ${id}`, teaches, topicId: 't', band });

  it('prefers the sentence whose other items are all in Mine (the card item itself excluded)', () => {
    const list = [s('a', ['c', 'x', 'y']), s('b', ['c', 'x']), s('d', ['c', 'm'])];
    expect(pickSentence(card, 1, new Set(['m']), null, list)?.id).toBe('d');
    // Fewest unmet when none is fully known; pack order breaks a tie.
    expect(pickSentence(card, 1, new Set(), null, list)?.id).toBe('b');
  });

  it('avoids last when another exists, but not at the cost of more unmet items', () => {
    const list = [s('a', ['c']), s('b', ['c'])];
    expect(pickSentence(card, 2, new Set(), 'a', list)?.id).toBe('b');
    expect(pickSentence(card, 2, new Set(), 'b', list)?.id).toBe('a');
    expect(pickSentence(card, 2, new Set(), 'a', [s('a', ['c']), s('b', ['c', 'x'])])?.id).toBe('a');
  });

  it('returns last when it is the only one', () => {
    expect(pickSentence(card, 1, new Set(), 'a', [s('a', ['c', 'x'])])?.id).toBe('a');
  });

  it('a card whose sentences all carry unmet items still gets one', () => {
    expect(pickSentence(card, 0, new Set(), null, [s('a', ['c', 'x', 'y']), s('b', ['c', 'z', 'y'])])?.id).toBe('a');
  });

  it('step 3 prefers a long sentence; steps 0–2 short; each falls back across bands', () => {
    const both = [s('short', ['c']), s('long', ['c'], 'long')];
    expect(pickSentence(card, 3, new Set(), null, both)?.id).toBe('long');
    for (const step of [0, 1, 2] as const) expect(pickSentence(card, step, new Set(), null, both)?.id).toBe('short');
    expect(pickSentence(card, 3, new Set(), null, [s('short', ['c'])])?.id).toBe('short');
    expect(pickSentence(card, 1, new Set(), null, [s('long', ['c'], 'long')])?.id).toBe('long');
    // One new item is allowed for the band: long with 1 unmet beats short with 0 at step 3.
    expect(pickSentence(card, 3, new Set(), null, [s('short', ['c']), s('long', ['c', 'x'], 'long')])?.id).toBe('long');
  });

  it('more than one new item outweighs the band (P9): at step 3, long with 2 unmet loses to short with 0', () => {
    expect(pickSentence(card, 3, new Set(), null, [s('long', ['c', 'x', 'y'], 'long'), s('short', ['c'])])?.id).toBe('short');
    // Among sentences with at most one new item, band then unmet decide.
    expect(pickSentence(card, 1, new Set(), null, [s('long', ['c'], 'long'), s('s1', ['c', 'x']), s('s0', ['c'])])?.id).toBe('s0');
  });

  it('returns null for an item with no sentences', () => {
    expect(pickSentence(card, 1, new Set(), null, [])).toBeNull();
  });

  it('defaults to the sentences that teach the item (sentencesFor)', () => {
    expect(pickSentence(item({ id: 'no-such-item', pt: 'x' }), 1, new Set(), null)).toBeNull();
    const taught = ITEMS.find((i) => sentencesFor(i.id).length > 0)!;
    const got = pickSentence(taught, 1, new Set(), null);
    expect(sentencesFor(taught.id).map((x) => x.id)).toContain(got?.id);
  });
});

describe('pickSaySentence (ruling P18)', () => {
  const card = item({ id: 'c', pt: 'c' });
  const s = (id: string, band: 'short' | 'long', teaches: string[], change = false): Sentence => ({
    id, pt: `pt ${id}`, en: `en ${id}`, teaches: ['c', ...teaches], topicId: 't', band,
    ...(change ? { change: { cue: 'for nós', pt: `changed ${id}`, en: `changed en ${id}` } } : {}),
  });

  it('step 3: a short sentence with a change beats a long one without', () => {
    const list = [s('long', 'long', []), s('short-change', 'short', [], true)];
    expect(pickSentence(card, 3, new Set(), null, list)?.id).toBe('long');
    expect(pickSaySentence(card, 3, new Set(), null, list)?.id).toBe('short-change');
  });

  it('change sentences with at most 1 unmet item only, in pickSentence order', () => {
    const list = [s('long', 'long', []), s('two-unmet', 'short', ['x', 'y'], true), s('one-unmet', 'short', ['x'], true), s('met', 'short', ['m'], true)];
    expect(pickSaySentence(card, 3, new Set(['m']), null, list)?.id).toBe('met');
    expect(pickSaySentence(card, 3, new Set(), null, [s('long', 'long', []), s('two-unmet', 'short', ['x', 'y'], true), s('one-unmet', 'short', ['x'], true)])?.id).toBe('one-unmet');
  });

  it('no usable change sentence: pickSentence’s normal step-3 choice', () => {
    const list = [s('short', 'short', []), s('long', 'long', []), s('two-unmet', 'short', ['x', 'y'], true)];
    expect(pickSaySentence(card, 3, new Set(), null, list)?.id).toBe('long');
  });

  it('steps 0–2 are pickSentence’s choice', () => {
    const list = [s('short', 'short', []), s('short-change', 'short', [], true)];
    for (const step of [0, 1, 2] as const) expect(pickSaySentence(card, step, new Set(), null, list)?.id).toBe(pickSentence(card, step, new Set(), null, list)?.id);
  });
});
