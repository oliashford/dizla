import type { VoiceDetail } from '../../modules/voice-lab/src/VoiceLab.types';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';

/** Speech rate passed to the engine (1.0 = the voice's normal speed). */
export const SPEECH_RATE = 1.0;
/** The slow ▶︎ on sentences (provisional: tune on the phone). */
export const SLOW_RATE = 0.7;

/** No installed, offline pt-PT voice. The UI offers "Install voice" (VoiceLab.openInstallVoiceData). */
export class NoVoiceError extends Error {
  constructor() {
    super('No pt-PT voice installed');
    this.name = 'NoVoiceError';
  }
}

/** pt-PT / pt_PT only; 'pt' alone or 'pt-BR' never (as in spikes/voice-test). */
function isPortugal(language: string): boolean {
  return /^pt[-_]PT/i.test(language);
}

/**
 * The voice to speak with: installed, offline, pt-PT, highest quality (ties: by name, so the pick
 * is stable). Null when there is none. Never a network or Brazilian voice, and no fallback to one.
 */
export function pickPtVoice(voices: VoiceDetail[]): string | null {
  const usable = voices
    .filter((v) => isPortugal(v.language) && !v.networkRequired && !v.notInstalled)
    .sort((a, b) => b.quality - a.quality || a.name.localeCompare(b.name));
  return usable[0]?.id ?? null;
}

/** Asks the engine for its voices each time, so a voice installed meanwhile is found. */
export async function bestPtVoice(): Promise<string | null> {
  return pickPtVoice(await VoiceLab.getVoiceDetails());
}

/** The text as SSML for VoiceLab.speakSsml, with XML specials escaped. */
export function toSsml(text: string): string {
  return `<speak>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</speak>`;
}

let audioReady: Promise<void> | null = null;

/** VoiceLab.configureAudio once (iOS audio session; a no-op on Android). A failure is not cached. */
function configureAudioOnce(): Promise<void> {
  if (audioReady === null) {
    audioReady = VoiceLab.configureAudio().catch((e: unknown) => {
      audioReady = null;
      throw e;
    });
  }
  return audioReady;
}

let nextId = 0;

/** How long say() waits for the engine to finish before failing loudly: 8 s + 150 ms per character. */
export function speechTimeoutMs(text: string): number {
  return 8000 + 150 * text.length;
}

export const SPEECH_TIMEOUT_MESSAGE = "Speech didn't finish (engine gave no response)";

/**
 * Speaks `text` with the best pt-PT voice. Resolves when the engine is done, with `interrupted`
 * true when the speech was cut off (stopSpeech, or a newer one) rather than played to the end; rejects with NoVoiceError when there is no voice, with the engine's
 * error code when speaking fails, and after speechTimeoutMs(text) with no done/error event
 * (it then stops the engine). Never hangs. `rate`: the engine's speech rate (default SPEECH_RATE).
 */
export async function say(text: string, rate: number = SPEECH_RATE): Promise<{ interrupted: boolean }> {
  const voiceId = await bestPtVoice();
  if (voiceId === null) throw new NoVoiceError();
  await configureAudioOnce();
  const id = `say-${Date.now()}-${nextId++}`;
  return new Promise<{ interrupted: boolean }>((resolve, reject) => {
    let settled = false;
    const finish = (err?: unknown, interrupted = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subs.forEach((s) => s.remove());
      if (err === undefined) resolve({ interrupted });
      else reject(err);
    };
    const subs = [
      VoiceLab.addListener('onDone', (e) => {
        if (e.id === id) finish(undefined, e.interrupted === true);
      }),
      VoiceLab.addListener('onError', (e) => {
        if (e.id === id) finish(new Error(`Speech failed (engine error code ${e.code})`));
      }),
    ];
    const timer = setTimeout(() => {
      finish(new Error(SPEECH_TIMEOUT_MESSAGE));
      VoiceLab.stop().catch((e: unknown) =>
        console.warn(`[dizla] stopping speech after a timeout failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }, speechTimeoutMs(text));
    VoiceLab.speakSsml(id, toSsml(text), voiceId, rate).catch((e: unknown) => finish(e));
  });
}

/** Stops any speech in progress (a say() in flight then resolves via its interrupted onDone). */
export function stopSpeech(): Promise<void> {
  return VoiceLab.stop();
}

/** Opens the engine's voice-data install screen. */
export function openInstallVoice(): Promise<void> {
  return VoiceLab.openInstallVoiceData();
}
