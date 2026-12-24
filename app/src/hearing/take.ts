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
