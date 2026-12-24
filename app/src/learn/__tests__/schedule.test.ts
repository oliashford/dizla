import { DAY_MS, grade, gradeHelped } from '../schedule';

const now = 1_800_000_000_000;

describe('grade', () => {
  it('correct from no state: level 1, due in 1 day', () => {
    expect(grade(undefined, true, now)).toEqual({ level: 1, due: now + 1 * DAY_MS });
  });
  it('correct from level 1: level 2, due in 3 days', () => {
    expect(grade({ level: 1, due: 0 }, true, now)).toEqual({ level: 2, due: now + 3 * DAY_MS });
  });
  it('correct from level 2: level 3, due in 7 days', () => {
    expect(grade({ level: 2, due: 0 }, true, now)).toEqual({ level: 3, due: now + 7 * DAY_MS });
  });
  it('correct from level 3: level 4, due in 30 days', () => {
    expect(grade({ level: 3, due: 0 }, true, now)).toEqual({ level: 4, due: now + 30 * DAY_MS });
  });
  it('correct at level 4 stays at 4, due in 30 days', () => {
    expect(grade({ level: 4, due: 0 }, true, now)).toEqual({ level: 4, due: now + 30 * DAY_MS });
  });
  it('wrong: level 0, due in 1 day, and drops the old lastWrong (the caller sets it)', () => {
    expect(grade({ level: 3, due: 0, lastWrong: 'old' }, false, now)).toEqual({ level: 0, due: now + DAY_MS });
  });
  it('cap 2 holds at 2', () => {
    expect(grade({ level: 2, due: 0 }, true, now, 2)).toEqual({ level: 2, due: now + 3 * DAY_MS });
    expect(grade({ level: 1, due: 0 }, true, now, 2)).toEqual({ level: 2, due: now + 3 * DAY_MS });
  });
  it('a cap never lowers a level already above it', () => {
    expect(grade({ level: 3, due: 0 }, true, now, 2)).toEqual({ level: 3, due: now + 7 * DAY_MS });
  });
  it('Ruling 35: correct before due keeps the level and the due date', () => {
    expect(grade({ level: 2, due: now + 5 }, true, now)).toEqual({ level: 2, due: now + 5 });
    expect(grade({ level: 0, due: now + DAY_MS }, true, now)).toEqual({ level: 0, due: now + DAY_MS });
    expect(grade({ level: 1, due: now + 5 }, true, now, 2)).toEqual({ level: 1, due: now + 5 });
  });
  it('Ruling 35: correct exactly at due advances', () => {
    expect(grade({ level: 2, due: now }, true, now)).toEqual({ level: 3, due: now + 7 * DAY_MS });
  });
  it('Ruling 35: wrong before due still resets', () => {
    expect(grade({ level: 3, due: now + 5 * DAY_MS }, false, now)).toEqual({ level: 0, due: now + DAY_MS });
  });
});

describe('grade: Speak early advance (Ruling 50, an exception to Ruling 35 for Speak only)', () => {
  const early = { earlyUpTo: 2 as const };
  it('correct before due at level 0–2 advances as if due', () => {
    expect(grade({ level: 0, due: now + DAY_MS }, true, now, 4, early)).toEqual({ level: 1, due: now + DAY_MS });
    expect(grade({ level: 1, due: now + 5 }, true, now, 4, early)).toEqual({ level: 2, due: now + 3 * DAY_MS });
    expect(grade({ level: 2, due: now + 5 }, true, now, 4, early)).toEqual({ level: 3, due: now + 7 * DAY_MS });
  });
  it('above the limit, before due still keeps level and due date', () => {
    expect(grade({ level: 3, due: now + 5 }, true, now, 4, early)).toEqual({ level: 3, due: now + 5 });
  });
  it('wrong still resets; without the option nothing changes', () => {
    expect(grade({ level: 2, due: now + 5 }, false, now, 4, early)).toEqual({ level: 0, due: now + DAY_MS });
    expect(grade({ level: 1, due: now + 5 }, true, now)).toEqual({ level: 1, due: now + 5 });
  });
});

describe('gradeHelped (Ruling 43)', () => {
  const NOW = 1_000_000;
  it('keeps the level and sets due to tomorrow, even before the skill is due', () => {
    expect(gradeHelped({ level: 3, due: NOW + 10 * DAY_MS }, NOW)).toEqual({ level: 3, due: NOW + DAY_MS });
    expect(gradeHelped({ level: 2, due: NOW - DAY_MS }, NOW)).toEqual({ level: 2, due: NOW + DAY_MS });
  });
  it('a new skill stays at 0', () => {
    expect(gradeHelped(undefined, NOW)).toEqual({ level: 0, due: NOW + DAY_MS });
  });
  it('drops the last mistake, as a right answer does', () => {
    expect(gradeHelped({ level: 1, due: NOW, lastWrong: 'train' }, NOW)).toEqual({ level: 1, due: NOW + DAY_MS });
  });
});
