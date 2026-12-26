import { DROPPED_MARGIN, SENTENCE_FLOOR_PER_TOKEN, SENTENCE_MARGIN, SENTENCE_OPEN_DISSIMILAR, SENTENCE_OPEN_MARGIN, WEAK_WORD } from '../config';
import { heardNothing, plain, squash, wordDissimilarity } from './open';
import { words, type SlotCandidate } from './sentenceCandidates';

/** Sentence Speak's call on one take. `slot` is the index in words(target) of the word got wrong. */
export type SentenceCall = { kind: 'correct' } | { kind: 'mistake'; heard: string; slot: number } | { kind: 'unsure' } | { kind: 'other' };

/**
 * Sentence Speak's call on a scored take (the sentence form of verdict() + callTake()).
 * `scores` and `tokens` (from ScoreResult): index 0 is the target, then `cands` in order.
 * `transcriptScore` is the free transcript's own score, or null when it wasn't scored.
 * - heardNothing(transcript) -> unsure (scores not needed).
 * - Best and runner-up over target + cands. The best must score above
 *   SENTENCE_FLOOR_PER_TOKEN × its own token count, and beat the runner-up by SENTENCE_MARGIN, or
 *   by DROPPED_MARGIN when it is a `dropped` version (which can be fine pt-PT). Target -> correct;
 *   a candidate -> mistake naming its text and slot. Anything short -> unsure. With no candidates
 *   the target needs only the floor.
 * - Open check (transcriptScore not null): other when transcriptScore − best > SENTENCE_OPEN_MARGIN
 *   AND wordDissimilarity(transcript, closest of target and cands) ≥ SENTENCE_OPEN_DISSIMILAR.
 * - Guards, both to unsure: a transcript squash-equal to the target is never a mistake; one
 *   squash-equal to a candidate is never correct. Neither applies when the candidate itself
 *   squashes equal to the target (accents fold away: "Têm" / "Tem"), as the transcript can't
 *   tell them apart.
 * Throws, naming it, on an empty target, scores / tokens / candidates not lining up, a non-finite
 * score, or a token count that isn't a positive integer: bugs upstream, never a call.
 */
export function callSentence(
  target: string,
  cands: SlotCandidate[],
  scores: number[],
  tokens: number[],
  transcript: string,
  transcriptScore: number | null,
): SentenceCall {
  if (plain(target) === '') throw new Error(`callSentence: the target is empty: ${JSON.stringify(target)}`);
  if (heardNothing(transcript)) return { kind: 'unsure' };
  const n = 1 + cands.length;
  if (scores.length !== n || tokens.length !== n) {
    throw new Error(`callSentence: ${scores.length} scores and ${tokens.length} tokens for ${n} candidates (the target + ${cands.length})`);
  }
  const texts = [target, ...cands.map((c) => c.text)];
  scores.forEach((s, i) => {
    if (!Number.isFinite(s)) throw new Error(`callSentence: score ${i} (${JSON.stringify(texts[i])}) is not a finite number: ${s}`);
  });
  tokens.forEach((t, i) => {
    if (!Number.isInteger(t) || t <= 0) throw new Error(`callSentence: token count ${i} (${JSON.stringify(texts[i])}) is not a positive integer: ${t}`);
  });
  if (transcriptScore !== null && !Number.isFinite(transcriptScore)) {
    throw new Error(`callSentence: the transcript's score is not a finite number: ${transcriptScore}`);
  }

  let best = 0;
  for (let i = 1; i < n; i++) if (scores[i] > scores[best]) best = i;

  if (transcriptScore !== null && transcriptScore - scores[best] > SENTENCE_OPEN_MARGIN) {
    const closest = Math.min(...texts.map((t) => wordDissimilarity(transcript, t)));
    if (closest >= SENTENCE_OPEN_DISSIMILAR) return { kind: 'other' };
  }

  const runnerUp = n === 1 ? -Infinity : Math.max(...scores.filter((_, i) => i !== best));
  const margin = best > 0 && cands[best - 1].kind === 'dropped' ? DROPPED_MARGIN : SENTENCE_MARGIN;
  if (scores[best] - runnerUp < margin || !(scores[best] > SENTENCE_FLOOR_PER_TOKEN * tokens[best])) return { kind: 'unsure' };

  // The transcript can't tell apart texts that squash equal ("Têm" / "Tem"): the guards abstain then.
  const t = squash(transcript);
  const st = squash(target);
  if (best > 0) {
    const c = cands[best - 1];
    if (t === st && squash(c.text) !== st) return { kind: 'unsure' };
    return { kind: 'mistake', heard: c.text, slot: c.slot };
  }
  if (cands.some((c) => squash(c.text) === t && t !== st)) return { kind: 'unsure' };
  return { kind: 'correct' };
}

/** Indexes into `targetWords` (native, as given) of the words scoring under WEAK_WORD. */
export function weakWords(targetWords: { text: string; score: number }[]): number[] {
  return targetWords.flatMap((w, i) => (w.score < WEAK_WORD ? [i] : []));
}

/**
 * Weak words as indexes into words(target), for the screen's highlight. The native words can hold
 * empty strings or "<unk>" (stray spaces, unknown symbols), so they are mapped by folded text
 * (plain()) in order, skipping native words that are "<unk>" or have no letters or digits, and
 * target words with none either. If the counts or texts then don't line up, [] — never a guess.
 */
export function alignWeakWords(target: string, targetWords: { text: string; score: number }[]): number[] {
  const native = targetWords.filter((w) => w.text !== '<unk>' && plain(w.text) !== '');
  const ours = words(target)
    .map((w, i) => ({ text: plain(w), i }))
    .filter((w) => w.text !== '');
  if (native.length !== ours.length) return [];
  if (native.some((w, k) => plain(w.text) !== ours[k].text)) return [];
  return native.flatMap((w, k) => (w.score < WEAK_WORD ? [ours[k].i] : []));
}
