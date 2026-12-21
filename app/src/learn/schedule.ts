import type { Level, SkillState } from './types';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Days until the next review after reaching level 1, 2, 3, 4. */
export const INTERVAL_DAYS = [1, 3, 7, 30] as const;

/**
 * The next state of one skill after an answer.
 * - Correct: level + 1, capped at 4 or `cap` (a cap never lowers a level already above it:
 *   self-graded Vocab caps `say` at 2 but must not undo what Speak verified);
 *   due = now + [1, 3, 7, 30][level - 1] days.
 * - Correct before the skill is due (Ruling 35): nothing changes, level and due date are kept,
 *   so practising early (the same evening, a Mixed fill) can't inflate the level.
 * - Wrong: level 0, due = now + 1 day, whenever it happens.
 * - `opts.earlyUpTo` (Speak only, Ruling 50): a correct answer at a level ≤ this advances even
 *   before due. Speak's check outranks Vocab's self-grade, which may have set the level and due
 *   date; it is an explicit exception to Ruling 35, never a default.
 * `lastWrong` is never carried over; the caller sets it on a wrong answer.
 */
export function grade(
  state: SkillState | undefined,
  correct: boolean,
  now: number,
  cap: Level = 4,
  opts: { earlyUpTo?: Level } = {},
): SkillState {
  if (!correct) return { level: 0, due: now + DAY_MS };
  const early = opts.earlyUpTo !== undefined && state !== undefined && state.level <= opts.earlyUpTo;
  if (state !== undefined && now < state.due && !early) return { level: state.level, due: state.due };
  const current = state?.level ?? 0;
  const level = Math.max(current, Math.min(current + 1, cap, 4)) as Level;
  if (level === 0) {
    // Only reachable with cap 0: nothing to schedule beyond tomorrow.
    return { level: 0, due: now + DAY_MS };
  }
  return { level, due: now + INTERVAL_DAYS[level - 1] * DAY_MS };
}

/**
 * The next state after a "helped" answer (Ruling 43: right, but only with the word shown): neither
 * a failure nor a full success. The level is kept (0 for a new skill) and the skill is due again
 * tomorrow, whenever it happens: helped never advances, so Ruling 35 has nothing to protect.
 * No `lastWrong`, as after a right answer.
 */
export function gradeHelped(state: SkillState | undefined, now: number): SkillState {
  return { level: state?.level ?? 0, due: now + DAY_MS };
}
