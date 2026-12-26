/** Shortest take Speak will score: anything shorter is a tap, not speech. */
export const MIN_TAKE_MS = 400;

/** What Speak shows for a take under MIN_TAKE_MS (nothing is scored or recorded). */
export const TOO_SHORT = 'Too short, hold while you speak';

/**
 * True when a recording is too short to score. A negative or non-finite duration is a bug in
 * the recorder plumbing, so it throws rather than guessing.
 */
export function takeTooShort(durationMs: number): boolean {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new Error(`takeTooShort: duration must be a finite number of ms >= 0, got ${durationMs}`);
  }
  return durationMs < MIN_TAKE_MS;
}

/** What Speak and Say show for an unclear take (nothing heard, or no clear winner): nothing is saved. */
export const UNSURE_NOTE = "Didn't catch that clearly, try again";

/** What Speak and Say show when the take sounded like something else entirely: nothing is saved. */
export const OTHER_NOTE = "That didn't sound like it, try again";
