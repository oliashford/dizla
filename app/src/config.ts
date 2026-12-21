/**
 * Speak strictness (hidden setting). A take is called correct or a mistake only when
 * the best candidate's log P(candidate | audio) beats the runner-up by at least this much;
 * below it, Speak says "Didn't catch that clearly, try again" and records nothing.
 */
export const SPEAK_MARGIN = 1.0;

/** A round is up to this many cards. */
export const ROUND_SIZE = 10;
