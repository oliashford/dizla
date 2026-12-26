import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';

import { HearIt } from '../HearIt';
import VoiceLab from '../../../modules/voice-lab/src/VoiceLabModule';

/** The engine as a fake: speech ends only when finish() is called. */
const mockListeners: { event: string; fn: (e: object) => void }[] = [];
jest.mock('../../../modules/voice-lab/src/VoiceLabModule', () => ({
  __esModule: true,
  default: {
    configureAudio: jest.fn(async () => {}),
    getVoiceDetails: jest.fn(async () => [
      { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false },
    ]),
    speakSsml: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    openInstallVoiceData: jest.fn(async () => {}),
    addListener: jest.fn((event: string, fn: (e: object) => void) => {
      const entry = { event, fn };
      mockListeners.push(entry);
      return { remove: () => mockListeners.splice(mockListeners.indexOf(entry), 1) };
    }),
  },
}));

async function finish(interrupted = false) {
  const id = (VoiceLab.speakSsml as jest.Mock).mock.calls.at(-1)[0];
  await act(async () => mockListeners.filter((l) => l.event === 'onDone').forEach((l) => l.fn({ id, interrupted })));
}

async function flush() {
  await act(async () => {
    jest.advanceTimersByTime(10);
  });
}

beforeEach(() => {
  mockListeners.length = 0;
  jest.clearAllMocks();
});

describe('HearIt', () => {
  it('onSpeakingChange says when speech starts and ends, also on a failure', async () => {
    const changes: boolean[] = [];
    await renderRouter({ index: () => <HearIt text="a conta" autoPlay onSpeakingChange={(s) => changes.push(s)} /> });
    await flush();
    expect(changes).toEqual([true]);
    await finish();
    expect(changes).toEqual([true, false]);

    (VoiceLab.speakSsml as jest.Mock).mockRejectedValueOnce(new Error('engine busy'));
    await act(async () => fireEvent.press(screen.getByText('▶︎ Hear it')));
    await flush();
    expect(changes.slice(-2)).toEqual([true, false]);
    expect(screen.getByText("Couldn't play it: engine busy")).toBeTruthy();
  });

  it('an error thrown by onPlayed is not shown as a speech failure: it is logged as the screen bug it is', async () => {
    const onPlayed = jest.fn(() => {
      throw new Error('screen bug');
    });
    const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await renderRouter({ index: () => <HearIt text="a conta" autoPlay onPlayed={onPlayed} /> });
      await flush();
      await finish();
      await flush();
      expect(onPlayed).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledWith("[dizla] HearIt's onPlayed failed: screen bug");
      expect(logged).toHaveBeenCalledTimes(1);
    } finally {
      logged.mockRestore();
    }
    expect(screen.queryByText(/Couldn't play it/)).toBeNull();
    expect(screen.getByLabelText('Hear it').props.accessibilityState).toMatchObject({ disabled: false, busy: false });
  });

  it('disabled: ▶︎ is off and plays nothing', async () => {
    await renderRouter({ index: () => <HearIt text="a conta" disabled /> });
    expect(screen.getByLabelText('Hear it').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => fireEvent.press(screen.getByText('▶︎ Hear it')));
    await flush();
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();
  });

  it('rate: speaks at that rate, labelled "Hear it slowly"', async () => {
    await renderRouter({ index: () => <HearIt text="a conta" rate={0.7} /> });
    await act(async () => fireEvent.press(screen.getByLabelText('Hear it slowly')));
    await flush();
    expect(VoiceLab.speakSsml).toHaveBeenCalledWith(expect.any(String), '<speak>a conta</speak>', 'pt-voice', 0.7);
    expect(screen.getByText('▶︎ Slowly')).toBeTruthy();
  });
});
