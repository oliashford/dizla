/**
 * The open competitor (Rulings 46–47). Closed-set scoring always picks one of the candidates,
 * even for silence or nonsense. So the take's free transcript (Hearing.transcribe) is scored with
 * them. The learner said something else only if the audio fits the transcript much better than
 * any candidate AND the transcript looks nothing like any candidate: a transcript sits near the
 * model's own best, so accented genuine takes also show big gaps ("Io ești tu afaza o janta
 * agora" for "eu estou a fazer o jantar agora"), and only the similarity test tells them apart.
 */

/** Folded (accents, case), punctuation turned into single spaces, trimmed. What is scored and compared. */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** plain() without spaces: "Atalho" and "a talho" are the same take. */
export function squash(text: string): string {
  return plain(text).replace(/ /g, '');
}

/** Edit distance (insert, delete, substitute; by code point). */
export function levenshtein(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length];
}

/**
 * How unlike the closest candidate the transcript is: levenshtein(squash(t), squash(c)) /
 * max(lengths), minimised over the candidates. 0 = the same; 1 = nothing in common.
 */
export function dissimilarity(transcript: string, candidates: string[]): number {
  const t = squash(transcript);
  let best = 1;
  for (const c of candidates) {
    const s = squash(c);
    const len = Math.max([...t].length, [...s].length);
    best = Math.min(best, len === 0 ? 0 : levenshtein(t, s) / len);
  }
  return best;
}

/**
 * How unlike two texts are by words: word-level edit distance (each word compared as squash())
 * / the longer word count. Words are plain()'s, so punctuation-only pieces don't count. 0 = the
 * same words; 1 = nothing in common; two texts with no words are 0.
 */
export function wordDissimilarity(a: string, b: string): number {
  const split = (t: string) => {
    const p = plain(t);
    return p === '' ? [] : p.split(' ').map(squash);
  };
  const x = split(a);
  const y = split(b);
  const len = Math.max(x.length, y.length);
  if (len === 0) return 0;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length] / len;
}

/** True when the transcript has no words at all (silence, a breath, only punctuation). */
export function heardNothing(transcript: string): boolean {
  return plain(transcript) === '';
}

/**
 * What to score in one Hearing.score call: the candidates, then the transcript (as plain(), so
 * Parakeet's capitals and punctuation don't count against the candidates) as the last entry —
 * unless it squashes equal to a candidate, which then decides it through verdict().
 * Call only when !heardNothing(transcript).
 */
export function withTranscript(candidates: string[], transcript: string): string[] {
  if (heardNothing(transcript)) throw new Error('withTranscript: the transcript is empty (check heardNothing first)');
  const t = squash(transcript);
  return candidates.some((c) => squash(c) === t) ? [...candidates] : [...candidates, plain(transcript)];
}

export type OpenResult =
  /** Nothing was transcribed: unsure, without scoring. */
  | { kind: 'empty' }
  /** A far better fit, unlike every candidate: the learner said something else. */
  | { kind: 'other'; openGap: number; dissimilarity: number }
  /** Run verdict() on the candidate scores. openGap is null when the transcript was a candidate. */
  | { kind: 'closed'; openGap: number | null; dissimilarity: number };

/**
 * openGap = score(transcript) − score(best candidate). "other" needs openGap > `margin` AND
 * dissimilarity(transcript, candidates) > `dissimilar`; anything else is closed.
 * `transcriptScore` is null when withTranscript didn't add the transcript.
 * Throws on scores not lining up with candidates, a non-finite score, or bad thresholds
 * (bugs upstream, never a call).
 */
export function openCheck(
  transcript: string,
  candidates: string[],
  candidateScores: number[],
  transcriptScore: number | null,
  margin: number,
  dissimilar: number,
): OpenResult {
  if (heardNothing(transcript)) return { kind: 'empty' };
  if (candidateScores.length === 0) throw new Error('openCheck: no candidate scores');
  if (candidateScores.length !== candidates.length) {
    throw new Error(`openCheck: ${candidateScores.length} scores don't line up with ${candidates.length} candidates`);
  }
  candidateScores.forEach((s, i) => {
    if (!Number.isFinite(s)) throw new Error(`openCheck: candidate score ${i} is not a finite number: ${s}`);
  });
  if (!Number.isFinite(margin) || margin <= 0) throw new Error(`openCheck: margin must be a positive number, got ${margin}`);
  if (!Number.isFinite(dissimilar) || dissimilar < 0 || dissimilar >= 1) {
    throw new Error(`openCheck: dissimilar must be in [0, 1), got ${dissimilar}`);
  }
  const d = dissimilarity(transcript, candidates);
  if (transcriptScore === null) return { kind: 'closed', openGap: null, dissimilarity: d };
  if (!Number.isFinite(transcriptScore)) throw new Error(`openCheck: the transcript's score is not a finite number: ${transcriptScore}`);
  const openGap = transcriptScore - Math.max(...candidateScores);
  return openGap > margin && d > dissimilar ? { kind: 'other', openGap, dissimilarity: d } : { kind: 'closed', openGap, dissimilarity: d };
}
