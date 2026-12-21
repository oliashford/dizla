import { OPEN_DISSIMILAR, OPEN_MARGIN, SPEAK_MARGIN } from '../config';
import { openCheck, squash, type OpenResult } from './open';
import { verdict, type Verdict } from './verdict';

/** A take's call: verdict's, or 'other' when the open competitor says it was something else (Ruling 46). */
export type Call = Verdict | { kind: 'other'; heard: null };

/**
 * Speak's call on a scored take (Rulings 46–48). `candidates` from candidates() (target first);
 * `scores` one per candidate; `transcriptScore` the transcript's own score, or null when
 * withTranscript didn't add it. The open check may overrule verdict() with 'other'. Then two
 * guards against the scores and the transcript disagreeing (Ruling 48), both to unsure:
 * - a transcript squash-equal to the target is never a mistake;
 * - a transcript squash-equal to any other candidate (a variant or a neighbour), or to any of
 *   `wrong` (wrongAnswers: the other pack items not meaning the same), is never correct: a word
 *   the closed set doesn't hold would otherwise be scored as if the target had been said.
 * Throws as verdict() and openCheck() do on bad input. Call only when !heardNothing(transcript).
 */
export function callTake(
  transcript: string,
  candidates: string[],
  scores: number[],
  transcriptScore: number | null,
  wrong: readonly string[] = [],
): { call: Call; open: OpenResult } {
  // verdict first: it names a bad score (NaN) best; the open check then may overrule it.
  const v = verdict(scores, SPEAK_MARGIN, candidates);
  const open = openCheck(transcript, candidates, scores, transcriptScore, OPEN_MARGIN, OPEN_DISSIMILAR);
  if (open.kind === 'empty') throw new Error('callTake: the transcript is empty (check heardNothing first)');
  if (open.kind === 'other') return { call: { kind: 'other', heard: null }, open };
  const t = squash(transcript);
  const saidTarget = t === squash(candidates[0]);
  const saidOther = [...candidates.slice(1), ...wrong].some((c) => squash(c) === t);
  if ((v.kind === 'mistake' && saidTarget) || (v.kind === 'correct' && saidOther)) return { call: { kind: 'unsure', heard: null }, open };
  return { call: v, open };
}
