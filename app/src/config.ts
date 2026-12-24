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
 * PROVISIONAL (Ruling 45): measured on the Pixel on 21 Dec 2026, clear 2-word takes scored
 * -8…-24 per word (-16…-48 a phrase) while the target still won by 1.3–8.8, so the old -5 made
 * every clear take "unsure". Silence and mumble scores are still to be measured; retune then.
 */
export const SINGLE_FLOOR = -30;

/** A round is up to this many cards. */
export const ROUND_SIZE = 10;

/**
 * Open-competitor margin (Ruling 46), log P: the free transcript of a take is scored alongside
 * the candidates, and if it beats the best candidate by more than this, the take was something
 * else ("That didn't sound like it, try again"; nothing recorded, not a miss). This is what stops
 * nonsense winning a closed set ("skibbedy bibbedy" scored CORRECT for o talho on the Pixel).
 * PROVISIONAL: calibrate on device from the '[dizla] speak' log (openGap), then tune.
 */
export const OPEN_MARGIN = 4;

/**
 * Open-competitor similarity (Ruling 47): "other" also needs the transcript to be this unlike
 * the closest candidate (edit distance / longer length, spaces and punctuation ignored, 0–1).
 * The gap alone can't separate nonsense from accented genuine speech: a transcript sits near the
 * model's own best, so real takes show gaps of 11–33 too. PROVISIONAL: tune from the
 * '[dizla] speak' log (dissimilarity) with OPEN_MARGIN.
 */
export const OPEN_DISSIMILAR = 0.5;
