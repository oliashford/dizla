import { ROUND_SIZE, SINGLE_FLOOR, SPEAK_MARGIN } from '../config';

describe('config', () => {
  it('Speak needs a log-prob margin of 1.0 to call a take', () => {
    expect(SPEAK_MARGIN).toBe(1.0);
  });

  it('a take must score above -30 per word to be called (provisional, Ruling 45)', () => {
    expect(SINGLE_FLOOR).toBe(-30);
  });

  it('a round is up to 10 cards', () => {
    expect(ROUND_SIZE).toBe(10);
  });
});
