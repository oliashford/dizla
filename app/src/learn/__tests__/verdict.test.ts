import { SINGLE_FLOOR, SPEAK_MARGIN } from '../../config';
import { verdict } from '../verdict';

const PAIR = ['a conta', 'o conta'];

describe('verdict (brief cases)', () => {
  it('verdict([-0.5, -9], 1) -> correct', () => {
    expect(verdict([-0.5, -9], 1, PAIR)).toEqual({ kind: 'correct', heard: 'a conta' });
  });

  it('verdict([-9, -0.5], 1) -> mistake, heard = candidate 1', () => {
    expect(verdict([-9, -0.5], 1, PAIR)).toEqual({ kind: 'mistake', heard: 'o conta' });
  });

  it('verdict([-2.0, -2.4], 1) -> unsure', () => {
    expect(verdict([-2.0, -2.4], 1, PAIR)).toEqual({ kind: 'unsure', heard: null });
  });

  describe('a single candidate never returns mistake', () => {
    it('correct only if score > SINGLE_FLOOR per word', () => {
      const phrase = 'quem ganhou?'; // 2 words -> floor -10
      expect(verdict([-9.9], SPEAK_MARGIN, [phrase])).toEqual({ kind: 'correct', heard: phrase });
      expect(verdict([-10], SPEAK_MARGIN, [phrase])).toEqual({ kind: 'unsure', heard: null });
      expect(verdict([-40], SPEAK_MARGIN, [phrase])).toEqual({ kind: 'unsure', heard: null });
    });

    it('one word: floor is SINGLE_FLOOR', () => {
      expect(verdict([SINGLE_FLOOR + 0.01], SPEAK_MARGIN, ['magro']).kind).toBe('correct');
      expect(verdict([SINGLE_FLOOR - 0.01], SPEAK_MARGIN, ['magro']).kind).toBe('unsure');
    });

    it('punctuation does not count as a word', () => {
      expect(verdict([-5.5], SPEAK_MARGIN, ['faz favor!']).kind).toBe('correct');
      expect(verdict([-5.5], SPEAK_MARGIN, ['faz , favor !']).kind).toBe('correct');
    });
  });
});

describe('verdict edge cases', () => {
  it('empty scores throws', () => {
    expect(() => verdict([], 1, [])).toThrow(/no scores/);
  });

  it('NaN throws', () => {
    expect(() => verdict([NaN, -1], 1, PAIR)).toThrow(/not a finite number/);
    expect(() => verdict([-1, NaN], 1, PAIR)).toThrow(/not a finite number/);
    expect(() => verdict([NaN], 1, ['a'])).toThrow(/not a finite number/);
  });

  it('infinite scores throw', () => {
    expect(() => verdict([-Infinity, -1], 1, PAIR)).toThrow(/not a finite number/);
  });

  it('scores and candidates must line up', () => {
    expect(() => verdict([-1, -2, -3], 1, PAIR)).toThrow(/3 scores for 2 candidates/);
  });

  it('margin must be a positive number', () => {
    expect(() => verdict([-1, -9], 0, PAIR)).toThrow(/margin/);
    expect(() => verdict([-1, -9], NaN, PAIR)).toThrow(/margin/);
  });

  it('ties go to unsure', () => {
    expect(verdict([-3, -3], 1, PAIR)).toEqual({ kind: 'unsure', heard: null });
    expect(verdict([-9, -3, -3], 1, ['a', 'b', 'c'])).toEqual({ kind: 'unsure', heard: null });
    // Best target tied with a variant, both far ahead of the rest.
    expect(verdict([-1, -20, -1], 1, ['a', 'b', 'c'])).toEqual({ kind: 'unsure', heard: null });
  });

  it('a margin exactly equal to the setting counts', () => {
    expect(verdict([-1, -2], 1, PAIR)).toEqual({ kind: 'correct', heard: 'a conta' });
    expect(verdict([-2, -1], 1, PAIR)).toEqual({ kind: 'mistake', heard: 'o conta' });
  });

  it('uses the runner-up, not the target, for a variant win', () => {
    expect(verdict([-9, -1, -1.5], 1, ['a', 'b', 'c'])).toEqual({ kind: 'unsure', heard: null });
    expect(verdict([-9, -5, -1], 1, ['a', 'b', 'c'])).toEqual({ kind: 'mistake', heard: 'c' });
  });

  it('the floor applies with several candidates too (Ruling 40): margin >= 1 but winner below floor -> unsure', () => {
    // 'a conta' is 2 words -> floor -10.
    expect(verdict([-10.5, -20], 1, PAIR)).toEqual({ kind: 'unsure', heard: null });
    expect(verdict([-20, -10.5], 1, PAIR)).toEqual({ kind: 'unsure', heard: null });
    expect(verdict([-10, -20], 1, PAIR)).toEqual({ kind: 'unsure', heard: null });
    expect(verdict([-9.9, -20], 1, PAIR)).toEqual({ kind: 'correct', heard: 'a conta' });
    expect(verdict([-20, -9.9], 1, PAIR)).toEqual({ kind: 'mistake', heard: 'o conta' });
  });

  it('the floor is per word of the winner, not the target', () => {
    // Winner 'b c d' has 3 words -> floor -15.
    expect(verdict([-30, -14, -30], 1, ['a', 'b c d', 'e'])).toEqual({ kind: 'mistake', heard: 'b c d' });
    expect(verdict([-30, -16, -30], 1, ['a', 'b c d', 'e'])).toEqual({ kind: 'unsure', heard: null });
  });
});
