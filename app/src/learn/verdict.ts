import { SINGLE_FLOOR } from '../config';

export type Verdict = { kind: 'correct' | 'mistake' | 'unsure'; heard: string | null };

/** Words in a candidate for the single-candidate floor: punctuation-only tokens don't count. */
function wordCount(text: string): number {
  return Math.max(1, text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length);
}

/**
 * Speak's call on one take, from `Hearing.score` (log P(candidate | audio), one per candidate,
 * in the same order as `candidates`; index 0 is the target).
 * - Several candidates: the best must beat the runner-up by at least `margin` AND score above
 *   SINGLE_FLOOR per word of itself (Ruling 40: a mumble that is merely "less bad" for one
 *   candidate is not heard). Best = target -> correct; best = a variant -> mistake, `heard` =
 *   that variant. Otherwise (ties included) unsure.
 * - One candidate: never a mistake. Correct only if its score is above SINGLE_FLOOR per word,
 *   else unsure.
 * `heard` is the candidate heard (null when unsure).
 * Throws on no scores, a non-finite score (NaN, and also -Infinity, which a log-prob could in
 * principle be: the screen must catch this and show it, never record a grade), scores not lining up with candidates, or a margin
 * that isn't a positive number: those are bugs upstream, never a verdict.
 */
export function verdict(scores: number[], margin: number, candidates: string[]): Verdict {
  if (scores.length === 0) throw new Error('verdict: no scores');
  if (scores.length !== candidates.length) {
    throw new Error(`verdict: ${scores.length} scores for ${candidates.length} candidates`);
  }
  scores.forEach((s, i) => {
    if (!Number.isFinite(s)) throw new Error(`verdict: score ${i} (${JSON.stringify(candidates[i])}) is not a finite number: ${s}`);
  });
  if (!Number.isFinite(margin) || margin <= 0) throw new Error(`verdict: margin must be a positive number, got ${margin}`);

  const aboveFloor = (i: number) => scores[i] > SINGLE_FLOOR * wordCount(candidates[i]);

  if (scores.length === 1) {
    return aboveFloor(0) ? { kind: 'correct', heard: candidates[0] } : { kind: 'unsure', heard: null };
  }

  const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s);
  const [best, second] = order;
  if (best.s - second.s < margin || !aboveFloor(best.i)) return { kind: 'unsure', heard: null };
  return { kind: best.i === 0 ? 'correct' : 'mistake', heard: candidates[best.i] };
}
