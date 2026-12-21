import { ROUND_SIZE, SPEAK_MARGIN } from '../config';

describe('config', () => {
  it('Speak needs a log-prob margin of 1.0 to call a take', () => {
    expect(SPEAK_MARGIN).toBe(1.0);
  });

  it('a round is up to 10 cards', () => {
    expect(ROUND_SIZE).toBe(10);
  });
});
