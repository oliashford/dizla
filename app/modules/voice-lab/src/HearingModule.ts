import { NativeModule, requireNativeModule } from 'expo';

// Offline Parakeet v3 (int8 ONNX via onnxruntime): transcription + candidate scoring. Android only (dizla-99w, dizla-9rk).
export type ModelStatus = { dir: string; missing: string[]; ready: boolean; loaded: boolean; totalBytes: number };
export type LoadResult = { loadMs: number; rssMb: number; peakRssMb: number };
export type TranscribeResult = { text: string; decodeMs: number; audioSec: number; rssMb: number; peakRssMb: number };
/** One word of the target's best (Viterbi) alignment: its token emission + duration log-probs summed. */
export type WordScore = { text: string; score: number };
export type ScoreResult = {
  /** log P(candidate | audio), same order as the candidates. */
  scores: number[];
  /** BPE token count per candidate, same order. */
  tokens: number[];
  /** Per-word scores of candidates[0] (a word starts at a piece beginning with ▁). */
  targetWords: WordScore[];
  encodeMs: number;
  scoreMs: number;
  audioSec: number;
  rssMb: number;
  peakRssMb: number;
};
export type ParityResult = {
  frames: number;
  featSum: number;
  featAbsSum: number;
  featHead: number[];
  tokens: number[][];
  /** logProb via the joint_lp.onnx graph, per text. */
  fast: number[];
  /** logProb via the old Kotlin normaliser, per text. */
  exact: number[];
  /** Per-word scores of texts[0]. */
  targetWords: WordScore[];
};
export type DownloadProgress = { file: string; bytes: number; total: number };

type HearingEvents = { onDownloadProgress: (e: DownloadProgress) => void };

declare class HearingModule extends NativeModule<HearingEvents> {
  modelStatus(): Promise<ModelStatus>;
  downloadModel(): Promise<void>;
  load(numThreads: number): Promise<LoadResult>;
  transcribe(fileUri: string): Promise<TranscribeResult>;
  /** log P(candidate | audio) for each candidate, from one encoder pass. Check the result with checkScoreResult. */
  score(fileUri: string, candidates: string[]): Promise<ScoreResult>;
  parity(fileUri: string, texts: string[]): Promise<ParityResult>;
}

let cached: HearingModule | null = null;

/** Resolved on first use, so the iOS build (which has no Hearing module yet) still starts. */
export function hearing(): HearingModule {
  cached ??= requireNativeModule<HearingModule>('Hearing');
  return cached;
}

const isFiniteNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * Checks what score() returned for `n` candidates, so a native change that drops or reshapes a
 * field fails here, naming the field, instead of producing a wrong verdict.
 */
export function checkScoreResult(r: unknown, n: number): ScoreResult {
  if (typeof r !== 'object' || r === null) throw new Error(`ScoreResult: expected an object, got ${r === null ? 'null' : typeof r}`);
  const o = r as Record<string, unknown>;
  const { scores, tokens, targetWords } = o;
  if (!Array.isArray(scores) || scores.length !== n) {
    throw new Error(`ScoreResult: scores should be ${n} numbers, got ${Array.isArray(scores) ? scores.length : typeof scores}`);
  }
  scores.forEach((s, i) => {
    if (!isFiniteNumber(s)) throw new Error(`ScoreResult: score ${i} is not a finite number (${String(s)})`);
  });
  if (!Array.isArray(tokens) || tokens.length !== n) {
    throw new Error(`ScoreResult: tokens should be ${n} counts, got ${Array.isArray(tokens) ? tokens.length : typeof tokens}`);
  }
  tokens.forEach((t, i) => {
    if (!Number.isInteger(t) || (t as number) < 1) throw new Error(`ScoreResult: tokens[${i}] is not a positive integer (${String(t)})`);
  });
  if (!Array.isArray(targetWords) || targetWords.length === 0) {
    throw new Error(`ScoreResult: targetWords should be a non-empty array, got ${Array.isArray(targetWords) ? 'an empty one' : typeof targetWords}`);
  }
  targetWords.forEach((w: unknown, i) => {
    const ok = typeof w === 'object' && w !== null && typeof (w as WordScore).text === 'string' && isFiniteNumber((w as WordScore).score);
    if (!ok) throw new Error(`ScoreResult: targetWords[${i}] should be { text: string; score: finite number }, got ${JSON.stringify(w)}`);
  });
  for (const k of ['encodeMs', 'scoreMs', 'audioSec', 'rssMb', 'peakRssMb'] as const) {
    if (typeof o[k] !== 'number' || Number.isNaN(o[k])) throw new Error(`ScoreResult: ${k} should be a number, got ${String(o[k])}`);
  }
  return r as ScoreResult;
}
