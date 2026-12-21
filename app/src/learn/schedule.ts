import type { Level, SkillState } from './types';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Days until the next review after reaching level 1, 2, 3, 4. */
export const INTERVAL_DAYS = [1, 3, 7, 30] as const;

/**
 * The next state of one skill after an answer.
 * - Correct: level + 1, capped at 4 or `cap` (a cap never lowers a level already above it:
 *   self-graded Vocab caps `say` at 2 but must not undo what Speak verified);
 *   due = now + [1, 3, 7, 30][level - 1] days.
 * - Wrong: level 0, due = now + 1 day.
 * `lastWrong` is never carried over; the caller sets it on a wrong answer.
 */
export function grade(state: SkillState | undefined, correct: boolean, now: number, cap: Level = 4): SkillState {
  if (!correct) return { level: 0, due: now + DAY_MS };
  const current = state?.level ?? 0;
  const level = Math.max(current, Math.min(current + 1, cap, 4)) as Level;
  if (level === 0) {
    // Only reachable with cap 0: nothing to schedule beyond tomorrow.
    return { level: 0, due: now + DAY_MS };
  }
  return { level, due: now + INTERVAL_DAYS[level - 1] * DAY_MS };
}
