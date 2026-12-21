/**
 * Speak strictness (hidden setting). A take is called correct or a mistake only when
 * the best candidate's log P(candidate | audio) beats the runner-up by at least this much;
 * below it, Speak says "Didn't catch that clearly, try again" and records nothing.
 */
export const SPEAK_MARGIN = 1.0;

/**
 * Speak floor when there is nothing to compare against (a phrase or word with no generated
 * mistake candidates): the take is called correct only if log P(target | audio) is above this
 * much per word of the target; otherwise it is "not sure" and nothing is recorded. With a
 * single candidate there is no runner-up, so a mumble would otherwise always "win".
 */
export const SINGLE_FLOOR = -5;

/** A round is up to this many cards. */
export const ROUND_SIZE = 10;
