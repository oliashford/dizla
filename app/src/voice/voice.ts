import type { VoiceDetail } from '../../modules/voice-lab/src/VoiceLab.types';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';

/** Speech rate passed to the engine (1.0 = the voice's normal speed). */
export const SPEECH_RATE = 1.0;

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

/**
 * Speaks `text` with the best pt-PT voice. Resolves when the engine is done (or the speech was
 * cut off by a newer one); rejects with NoVoiceError when there is no voice, and with the
 * engine's error code when speaking fails.
 */
export async function say(text: string): Promise<void> {
  const voiceId = await bestPtVoice();
  if (voiceId === null) throw new NoVoiceError();
  await configureAudioOnce();
  const id = `say-${Date.now()}-${nextId++}`;
  await new Promise<void>((resolve, reject) => {
    const subs = [
      VoiceLab.addListener('onDone', (e) => {
        if (e.id !== id) return;
        subs.forEach((s) => s.remove());
        resolve();
      }),
      VoiceLab.addListener('onError', (e) => {
        if (e.id !== id) return;
        subs.forEach((s) => s.remove());
        reject(new Error(`Speech failed (engine error code ${e.code})`));
      }),
    ];
    VoiceLab.speakSsml(id, toSsml(text), voiceId, SPEECH_RATE).catch((e: unknown) => {
      subs.forEach((s) => s.remove());
      reject(e);
    });
  });
}

/** Opens the engine's voice-data install screen. */
export function openInstallVoice(): Promise<void> {
  return VoiceLab.openInstallVoiceData();
}
