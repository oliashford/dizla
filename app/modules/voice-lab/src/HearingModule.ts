import { NativeModule, requireNativeModule } from 'expo';

// Offline Parakeet v3 (int8 ONNX via onnxruntime): transcription + candidate scoring. Android only (dizla-99w, dizla-9rk).
export type ModelStatus = { dir: string; missing: string[]; ready: boolean; loaded: boolean; totalBytes: number };
export type LoadResult = { loadMs: number; rssMb: number; peakRssMb: number };
export type TranscribeResult = { text: string; decodeMs: number; audioSec: number; rssMb: number; peakRssMb: number };
export type ScoreResult = { scores: number[]; encodeMs: number; scoreMs: number; audioSec: number; rssMb: number; peakRssMb: number };
export type ParityResult = { frames: number; featSum: number; featAbsSum: number; featHead: number[]; tokens: number[][] };
export type DownloadProgress = { file: string; bytes: number; total: number };

type HearingEvents = { onDownloadProgress: (e: DownloadProgress) => void };

declare class HearingModule extends NativeModule<HearingEvents> {
  modelStatus(): Promise<ModelStatus>;
  downloadModel(): Promise<void>;
  load(numThreads: number): Promise<LoadResult>;
  transcribe(fileUri: string): Promise<TranscribeResult>;
  /** log P(candidate | audio) for each candidate, from one encoder pass. */
  score(fileUri: string, candidates: string[]): Promise<ScoreResult>;
  parity(fileUri: string, texts: string[]): Promise<ParityResult>;
}

let cached: HearingModule | null = null;

/** Resolved on first use, so the iOS build (which has no Hearing module yet) still starts. */
export function hearing(): HearingModule {
  cached ??= requireNativeModule<HearingModule>('Hearing');
  return cached;
}
