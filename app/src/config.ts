/**
 * Speak strictness (hidden setting). A take is called correct or a mistake only when
 * the best candidate's log P(candidate | audio) beats the runner-up by at least this much;
 * below it, Speak says "Didn't catch that clearly, try again" and records nothing.
 */
export const SPEAK_MARGIN = 1.0;

/**
 * Speak floor, log P per word: a take is called at all (correct or mistake) only if the winning
 * candidate's log P(candidate | audio) is above this much per word of that candidate; otherwise
 * it is "not sure" and nothing is recorded. It is the whole test when there is a single
 * candidate (no runner-up), and with several it stops a mumble that is merely "less bad" for one
 * candidate from being called (Ruling 40).
 */
export const SINGLE_FLOOR = -5;

/** A round is up to this many cards. */
export const ROUND_SIZE = 10;
