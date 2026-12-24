import { NativeModule, requireNativeModule } from 'expo';

import type { VoiceDetail, VoiceLabEvents } from './VoiceLab.types';

declare class VoiceLabModule extends NativeModule<VoiceLabEvents> {
  configureAudio(): Promise<void>;
  getVoiceDetails(): Promise<VoiceDetail[]>;
  speakSsml(id: string, ssml: string, voiceId: string | null, rate: number): Promise<void>;
  stop(): Promise<void>;
  openInstallVoiceData(): Promise<void>;
}

export default requireNativeModule<VoiceLabModule>('VoiceLab');
