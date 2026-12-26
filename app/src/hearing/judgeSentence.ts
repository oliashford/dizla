import { checkScoreResult, hearing } from '../../modules/voice-lab/src/HearingModule';
import { heardNothing, withTranscript } from '../learn/open';
import { collapseVariants } from '../learn/sayTake';
import type { SlotCandidate } from '../learn/sentenceCandidates';
import { alignWeakWords, callSentence, type SentenceCall } from '../learn/sentenceVerdict';

/**
 * What a sentence take came to: the call; for a correct one, `said` (the target, or the accepted
 * variant that won) and `weak` (indexes into words(target) of words that didn't come through
 * clearly; [] when a variant won, since the per-word scores are the target's); for a mistake, the
 * kind of the winning candidate.
 */
export type SentenceJudgement =
  | { kind: 'correct'; said: string; weak: number[] }
  | { kind: 'mistake'; heard: string; slot: number; dropped: boolean }
  | { kind: 'unsure' }
  | { kind: 'other' };

/**
 * Judges the take at `uri` against `target` (Task 9): transcribe it; nothing transcribed -> unsure,
 * unscored. Else score the target, its accepted `variants` (ruling P12), the `cands` and the
 * transcript (unless it squashes to one of them) in one Hearing.score call, fold the variants into
 * the target (collapseVariants) and make the call with callSentence. Logs '[dizla] speak-sentence'
 * with the numbers in dev builds (never audio). The caller owns and deletes the file.
 */
export async function judgeSentence(uri: string, target: string, variants: string[], cands: SlotCandidate[], context: Record<string, unknown> = {}): Promise<SentenceJudgement> {
  const { text: transcript } = await hearing().transcribe(uri);
  const info: Record<string, unknown> = { ...context, target, variants, candidates: cands.map((c) => c.text), transcript };
  let judged: SentenceJudgement | null = null;
  try {
    if (heardNothing(transcript)) {
      judged = { kind: 'unsure' };
      return judged;
    }
    const base = [target, ...variants, ...cands.map((c) => c.text)];
    const texts = withTranscript(base, transcript);
    const r = checkScoreResult(await hearing().score(uri, texts), texts.length);
    const transcriptScore = texts.length > base.length ? r.scores[base.length] : null;
    const folded = collapseVariants(r.scores.slice(0, base.length), r.tokens.slice(0, base.length), variants.length);
    const sorted = [...folded.scores].sort((a, b) => b - a);
    Object.assign(info, {
      scores: r.scores.slice(0, base.length),
      tokens: r.tokens.slice(0, base.length),
      margin: sorted.length > 1 ? sorted[0] - sorted[1] : null,
      transcriptScore,
      fromVariant: folded.fromVariant,
      targetWords: r.targetWords,
      scoreMs: r.scoreMs,
      encodeMs: r.encodeMs,
    });
    const call: SentenceCall = callSentence(target, cands, folded.scores, folded.tokens, transcript, transcriptScore);
    let out: SentenceJudgement;
    if (call.kind === 'correct') {
      const said = folded.fromVariant === null ? target : variants[folded.fromVariant - 1];
      out = { kind: 'correct', said, weak: folded.fromVariant === null ? alignWeakWords(target, r.targetWords) : [] };
    } else if (call.kind === 'mistake') {
      const cand = cands.find((c) => c.text === call.heard);
      out = { kind: 'mistake', heard: call.heard, slot: call.slot, dropped: cand?.kind === 'dropped' };
    } else out = { kind: call.kind };
    judged = out;
    return out;
  } finally {
    if (__DEV__) {
      const j = judged as SentenceJudgement | null;
      console.log('[dizla] speak-sentence', {
        ...info,
        verdict: j?.kind ?? 'error',
        heard: j?.kind === 'mistake' ? j.heard : j?.kind === 'correct' ? j.said : null,
        slot: j?.kind === 'mistake' ? j.slot : null,
        weak: j?.kind === 'correct' ? j.weak : null,
      });
    }
  }
}
