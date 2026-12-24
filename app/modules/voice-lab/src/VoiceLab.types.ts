export type VoiceDetail = {
  id: string;
  name: string;
  language: string;
  /** iOS: 1 default, 2 enhanced, 3 premium. Android: Voice.QUALITY_* (100–500). */
  quality: number;
  latency?: number;
  networkRequired: boolean;
  notInstalled: boolean;
  engine?: string;
};

export type WordEvent = {
  id: string;
  charIndex: number;
  charLength: number;
  /** Android only: audio frame where the word starts. */
  frame: number | null;
};

export type DoneEvent = { id: string; interrupted: boolean };
export type ErrorEvent = { id: string; code: number };

export type VoiceLabEvents = {
  onWord: (event: WordEvent) => void;
  onDone: (event: DoneEvent) => void;
  onError: (event: ErrorEvent) => void;
};
