/**
 * The open competitor (Ruling 46). Closed-set scoring always picks one of the candidates, even
 * for silence or nonsense. So the take's free transcript (Hearing.transcribe) is scored with
 * them: if the learner's audio fits what was actually transcribed much better than any
 * candidate, they said something else.
 */

/** Text for comparing transcripts with candidates: folded (accents, case) and punctuation-free. */
function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** True when the transcript has no words at all (silence, a breath, only punctuation). */
export function heardNothing(transcript: string): boolean {
  return plain(transcript) === '';
}

/**
 * What to score in one Hearing.score call: the candidates, then the transcript as the last
 * entry, unless the transcript is (once folded, punctuation aside) one of the candidates.
 * Call only when !heardNothing(transcript).
 */
export function withTranscript(candidates: string[], transcript: string): string[] {
  if (heardNothing(transcript)) throw new Error('withTranscript: the transcript is empty (check heardNothing first)');
  const t = plain(transcript);
  return candidates.some((c) => plain(c) === t) ? [...candidates] : [...candidates, transcript];
}

export type OpenResult =
  /** Nothing was transcribed: unsure, without scoring. */
  | { kind: 'empty' }
  /** The transcript beat the best candidate by more than the margin: the learner said something else. */
  | { kind: 'other'; openGap: number }
  /** Run verdict() on the candidate scores. openGap is null when the transcript was a candidate. */
  | { kind: 'closed'; openGap: number | null };

/**
 * openGap = score(transcript) − score(best candidate). Over `margin` -> other.
 * `transcriptScore` is null when withTranscript didn't add the transcript.
 * Throws on no candidate scores, a non-finite score, or a margin that isn't a positive number
 * (bugs upstream, never a call).
 */
export function openCheck(transcript: string, candidateScores: number[], transcriptScore: number | null, margin: number): OpenResult {
  if (heardNothing(transcript)) return { kind: 'empty' };
  if (candidateScores.length === 0) throw new Error('openCheck: no candidate scores');
  candidateScores.forEach((s, i) => {
    if (!Number.isFinite(s)) throw new Error(`openCheck: candidate score ${i} is not a finite number: ${s}`);
  });
  if (!Number.isFinite(margin) || margin <= 0) throw new Error(`openCheck: margin must be a positive number, got ${margin}`);
  if (transcriptScore === null) return { kind: 'closed', openGap: null };
  if (!Number.isFinite(transcriptScore)) throw new Error(`openCheck: the transcript's score is not a finite number: ${transcriptScore}`);
  const openGap = transcriptScore - Math.max(...candidateScores);
  return openGap > margin ? { kind: 'other', openGap } : { kind: 'closed', openGap };
}
