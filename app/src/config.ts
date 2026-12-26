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

/**
 * Sentence Speak floor, log P per BPE token: a sentence take is called at all (correct or a
 * mistake) only if the winning version scores above this many times its own token count
 * (ScoreResult.tokens). Per token, not per word: sentence versions differ in length.
 * PROVISIONAL: from docs/superpowers/research/2026-12-25-speech-tech-sentences.md §1; tune from
 * the '[dizla] speak-sentence' log (scores, tokens).
 */
export const SENTENCE_FLOOR_PER_TOKEN = -3;

/**
 * Sentence Speak margin, log P: the winning version (the target, or a same-length wrong version)
 * must beat the runner-up by at least this much; below it the take is "not sure".
 * PROVISIONAL: from docs/superpowers/research/2026-12-25-speech-tech-sentences.md §1; tune from
 * the '[dizla] speak-sentence' log (margins).
 */
export const SENTENCE_MARGIN = 1.0;

/**
 * Margin a dropped-word version needs to be called a mistake. Larger than SENTENCE_MARGIN: a
 * shorter version scores better for free, and can itself be fine pt-PT ("Tem ementa em inglês?"
 * for "Tem a ementa em inglês?").
 * PROVISIONAL: from docs/superpowers/research/2026-12-25-speech-tech-sentences.md §1; tune from
 * the '[dizla] speak-sentence' log (margins).
 */
export const DROPPED_MARGIN = 6;

/**
 * Sentence open-competitor margin, log P (as OPEN_MARGIN for words): "other" needs the free
 * transcript to beat the best version by more than this.
 * PROVISIONAL: from docs/superpowers/research/2026-12-25-speech-tech-sentences.md §1; tune from
 * the '[dizla] speak-sentence' log (openGap) with SENTENCE_OPEN_DISSIMILAR.
 */
export const SENTENCE_OPEN_MARGIN = 4;

/**
 * Sentence open-competitor similarity (as OPEN_DISSIMILAR, but by words, 0–1): "other" also needs
 * the transcript to be at least this word-unlike the closest version (wordDissimilarity), so one
 * wrong word in a long sentence is never "something else".
 * PROVISIONAL: from docs/superpowers/research/2026-12-25-speech-tech-sentences.md §1; tune from
 * the '[dizla] speak-sentence' log with SENTENCE_OPEN_MARGIN.
 */
export const SENTENCE_OPEN_DISSIMILAR = 0.5;

/**
 * A target word whose alignment score (ScoreResult.targetWords) is under this, log P, is shown as
 * weak on a sentence take.
 * PROVISIONAL: from docs/superpowers/research/2026-12-25-speech-tech-sentences.md §1; tune from
 * the '[dizla] speak-sentence' log (targetWords).
 */
export const WEAK_WORD = -5;
