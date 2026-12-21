import { MIN_TAKE_MS, TOO_SHORT, takeTooShort } from '../take';

describe('takeTooShort', () => {
  it('a take under 0.4 s is too short', () => {
    expect(MIN_TAKE_MS).toBe(400);
    expect(takeTooShort(0)).toBe(true);
    expect(takeTooShort(399)).toBe(true);
  });

  it('0.4 s and longer is long enough', () => {
    expect(takeTooShort(400)).toBe(false);
    expect(takeTooShort(2500)).toBe(false);
  });

  it('says what to do', () => {
    expect(TOO_SHORT).toBe('Too short, hold while you speak');
  });

  it('a negative or non-finite duration is a bug: throws', () => {
    expect(() => takeTooShort(-1)).toThrow(/duration/);
    expect(() => takeTooShort(NaN)).toThrow(/duration/);
    expect(() => takeTooShort(Infinity)).toThrow(/duration/);
  });
});
