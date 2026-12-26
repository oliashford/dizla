import type { VoiceDetail } from '../../../modules/voice-lab/src/VoiceLab.types';
import VoiceLab from '../../../modules/voice-lab/src/VoiceLabModule';
import { bestPtVoice, NoVoiceError, pickPtVoice, say, SLOW_RATE, SPEECH_TIMEOUT_MESSAGE, speechTimeoutMs, toSsml } from '../voice';

type Listener = (e: { id: string; interrupted?: boolean; code?: number }) => void;

const mockListeners: Record<string, Listener[]> = {};

jest.mock('../../../modules/voice-lab/src/VoiceLabModule', () => ({
  __esModule: true,
  default: {
    configureAudio: jest.fn(async () => {}),
    getVoiceDetails: jest.fn(),
    speakSsml: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    openInstallVoiceData: jest.fn(async () => {}),
    addListener: jest.fn((event: string, fn: Listener) => {
      (mockListeners[event] ??= []).push(fn);
      return {
        remove: () => {
          mockListeners[event] = mockListeners[event].filter((l) => l !== fn);
        },
      };
    }),
  },
}));

const lab = VoiceLab as jest.Mocked<typeof VoiceLab>;

function voice(over: Partial<VoiceDetail> & Pick<VoiceDetail, 'id'>): VoiceDetail {
  return { name: over.id, language: 'pt-PT', quality: 300, networkRequired: false, notInstalled: false, ...over };
}

function emit(event: string, payload: Parameters<Listener>[0]) {
  for (const l of [...(mockListeners[event] ?? [])]) l(payload);
}

beforeEach(() => {
  for (const k of Object.keys(mockListeners)) delete mockListeners[k];
  jest.clearAllMocks();
});

describe('pickPtVoice', () => {
  it('picks the highest-quality installed offline pt-PT voice', () => {
    expect(
      pickPtVoice([
        voice({ id: 'low', quality: 300 }),
        voice({ id: 'high', quality: 400 }),
        voice({ id: 'pt_PT-underscore', language: 'pt_PT', quality: 350 }),
      ]),
    ).toBe('high');
  });

  it('never picks a pt-BR, network or not-installed voice', () => {
    expect(
      pickPtVoice([
        voice({ id: 'br', language: 'pt-BR', quality: 500 }),
        voice({ id: 'net', networkRequired: true, quality: 500 }),
        voice({ id: 'missing', notInstalled: true, quality: 500 }),
        voice({ id: 'pt', language: 'pt', quality: 500 }),
        voice({ id: 'ok', quality: 100 }),
      ]),
    ).toBe('ok');
  });

  it('returns null when there is no usable pt-PT voice', () => {
    expect(pickPtVoice([voice({ id: 'br', language: 'pt-BR' }), voice({ id: 'net', networkRequired: true })])).toBeNull();
    expect(pickPtVoice([])).toBeNull();
  });

  it('breaks quality ties by name, so the pick is stable', () => {
    expect(pickPtVoice([voice({ id: 'b' }), voice({ id: 'a' })])).toBe('a');
  });
});

describe('toSsml', () => {
  it('wraps the text and escapes XML specials', () => {
    expect(toSsml('o pão & <vinho>')).toBe('<speak>o pão &amp; &lt;vinho&gt;</speak>');
  });
});

describe('bestPtVoice', () => {
  it('asks the engine for its voices', async () => {
    lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
    await expect(bestPtVoice()).resolves.toBe('pt-voice');
  });
});

describe('say', () => {
  it('throws NoVoiceError, and does not speak, when no pt-PT voice is installed', async () => {
    lab.getVoiceDetails.mockResolvedValue([voice({ id: 'br', language: 'pt-BR' })]);
    const p = say('a ementa');
    await expect(p).rejects.toBeInstanceOf(NoVoiceError);
    await expect(p).rejects.toThrow('No pt-PT voice installed');
    expect(lab.speakSsml).not.toHaveBeenCalled();
  });

  it('speaks at a given rate (the slow ▶︎), and at SPEECH_RATE when none is given', async () => {
    lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
    void say('a ementa', SLOW_RATE);
    await new Promise((r) => setTimeout(r, 0));
    expect(lab.speakSsml).toHaveBeenCalledWith(expect.any(String), '<speak>a ementa</speak>', 'pt-voice', SLOW_RATE);
    expect(SLOW_RATE).toBeLessThan(1);
    emit('onDone', { id: lab.speakSsml.mock.calls[0][0], interrupted: false });
  });

  it('speaks with the chosen voice and resolves when the engine is done', async () => {
    lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
    let done = false;
    const p = say('a ementa').then(() => {
      done = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(lab.speakSsml).toHaveBeenCalledWith(expect.any(String), '<speak>a ementa</speak>', 'pt-voice', 1.0);
    const id = lab.speakSsml.mock.calls[0][0];
    emit('onDone', { id: 'someone-else', interrupted: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(done).toBe(false);
    emit('onDone', { id, interrupted: false });
    await p;
    expect(done).toBe(true);
    expect(mockListeners.onDone).toHaveLength(0);
    expect(mockListeners.onError).toHaveLength(0);
  });

  it('says whether the speech played to the end or was cut off', async () => {
    lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
    const whole = say('a ementa');
    await new Promise((r) => setTimeout(r, 0));
    emit('onDone', { id: lab.speakSsml.mock.calls[0][0], interrupted: false });
    await expect(whole).resolves.toEqual({ interrupted: false });
    const cut = say('a conta');
    await new Promise((r) => setTimeout(r, 0));
    emit('onDone', { id: lab.speakSsml.mock.calls[1][0], interrupted: true });
    await expect(cut).resolves.toEqual({ interrupted: true });
  });

  it('rejects with the engine error code', async () => {
    lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
    const p = say('a ementa');
    await new Promise((r) => setTimeout(r, 0));
    emit('onError', { id: lab.speakSsml.mock.calls[0][0], code: -5 });
    await expect(p).rejects.toThrow(/code -5/);
    expect(mockListeners.onError).toHaveLength(0);
  });

  it('rejects when the engine refuses to speak', async () => {
    lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
    lab.speakSsml.mockRejectedValueOnce(new Error('SPEAK_FAILED'));
    await expect(say('a ementa')).rejects.toThrow('SPEAK_FAILED');
    expect(mockListeners.onDone).toHaveLength(0);
  });

  describe('when the engine never reports back', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('allows 8 s plus 150 ms per character', () => {
      expect(speechTimeoutMs('a ementa')).toBe(8000 + 150 * 8);
    });

    it('fails loudly after the timeout, stops the engine and removes its listeners', async () => {
      lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
      let outcome: unknown = 'pending';
      const p = say('a ementa').then(
        () => (outcome = 'resolved'),
        (e: unknown) => (outcome = e),
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(lab.speakSsml).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(speechTimeoutMs('a ementa') - 1);
      expect(outcome).toBe('pending');
      expect(lab.stop).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await p;
      expect(outcome).toEqual(new Error(SPEECH_TIMEOUT_MESSAGE));
      expect(lab.stop).toHaveBeenCalledTimes(1);
      expect(mockListeners.onDone).toHaveLength(0);
      expect(mockListeners.onError).toHaveLength(0);
    });

    it('does not fire the timeout once the engine is done', async () => {
      lab.getVoiceDetails.mockResolvedValue([voice({ id: 'pt-voice' })]);
      const p = say('a ementa');
      await jest.advanceTimersByTimeAsync(0);
      emit('onDone', { id: lab.speakSsml.mock.calls[0][0], interrupted: false });
      await p;
      await jest.advanceTimersByTimeAsync(60_000);
      expect(lab.stop).not.toHaveBeenCalled();
    });
  });
});
