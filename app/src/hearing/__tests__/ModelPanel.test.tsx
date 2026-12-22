import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { DownloadProgress, ModelStatus } from '../../../modules/voice-lab/src/HearingModule';
import { ModelPanel } from '../ModelPanel';

const TOTAL = 671_724_799; // the five pinned model files, as HearingModule.kt sums them

/** A controllable Hearing module: tests resolve/reject downloads and loads by hand. */
const mockHearing = {
  status: { dir: '/m', missing: [] as string[], ready: false, loaded: false, totalBytes: TOTAL } as ModelStatus,
  listeners: [] as ((e: DownloadProgress) => void)[],
  download: null as null | { resolve: () => void; reject: (e: unknown) => void },
  load: null as null | { resolve: () => void; reject: (e: unknown) => void },
  emit(e: DownloadProgress) {
    for (const l of this.listeners) l(e);
  },
};

const coded = (code: string, message: string) => Object.assign(new Error(message), { code });

const mockModule = {
  modelStatus: jest.fn(async () => ({ ...mockHearing.status })),
  downloadModel: jest.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        mockHearing.download = { resolve, reject };
      }),
  ),
  load: jest.fn(
    (_threads: number) =>
      new Promise<{ loadMs: number; rssMb: number; peakRssMb: number }>((resolve, reject) => {
        mockHearing.load = { resolve: () => resolve({ loadMs: 1200, rssMb: 900, peakRssMb: 1100 }), reject };
      }),
  ),
  addListener: jest.fn((_event: string, fn: (e: DownloadProgress) => void) => {
    mockHearing.listeners.push(fn);
    return { remove: () => (mockHearing.listeners = mockHearing.listeners.filter((x) => x !== fn)) };
  }),
};

jest.mock('../../../modules/voice-lab/src/HearingModule', () => ({ hearing: () => mockModule }));

const missingAll = () => ({ dir: '/m', missing: ['tokens.txt', 'encoder.int8.onnx'], ready: false, loaded: false, totalBytes: TOTAL });

beforeEach(() => {
  jest.clearAllMocks();
  mockHearing.status = missingAll();
  mockHearing.listeners = [];
  mockHearing.download = null;
  mockHearing.load = null;
});

describe('<ModelPanel>', () => {
  it('not downloaded: explains, gives the honest size and recommends Wi-Fi', async () => {
    const onReady = jest.fn();
    await render(<ModelPanel onReady={onReady} />);
    expect(await screen.findByText('Speak needs the speech model. It is downloaded once and stays on this phone.')).toBeTruthy();
    expect(screen.getByText('Download (672 MB)')).toBeTruthy();
    expect(screen.getByText('It is large: use Wi-Fi if you can.')).toBeTruthy();
    expect(screen.queryByText('Load')).toBeNull();
    expect(onReady).not.toHaveBeenCalled();
  });

  it('downloading: shows progress in MB and a progress bar; no cancel (the module has none)', async () => {
    await render(<ModelPanel onReady={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByText('Download (672 MB)')));
    expect(mockModule.downloadModel).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Downloading…')).toBeTruthy();
    expect(screen.queryByText('Download (672 MB)')).toBeNull();

    await act(async () => mockHearing.emit({ file: 'encoder.int8.onnx', bytes: 336_000_000, total: TOTAL }));
    expect(screen.getByText('336 of 672 MB')).toBeTruthy();
    expect(screen.getByRole('progressbar').props.accessibilityValue).toEqual({ min: 0, max: 100, now: 50 });
    expect(screen.getByText('Keep dizla open until it finishes. If it stops, tap Download again: finished files are kept.')).toBeTruthy();
    expect(screen.queryByText(/cancel/i)).toBeNull();
  });

  it('a checksum mismatch is shown in red with what to do, and Download is offered again', async () => {
    await render(<ModelPanel onReady={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByText('Download (672 MB)')));
    await act(async () => mockHearing.download!.reject(coded('ChecksumMismatch', 'encoder.int8.onnx: SHA-256 expected 26, got 00')));
    const err = screen.getByText(
      'The download was damaged (encoder.int8.onnx: SHA-256 expected 26, got 00). The damaged file was deleted. Tap Download to try again.',
    );
    expect(err).toHaveStyle({ color: '#b00020' });
    expect(screen.getByText('Download (672 MB)')).toBeTruthy();
  });

  it('a network failure says to check the connection', async () => {
    await render(<ModelPanel onReady={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByText('Download (672 MB)')));
    await act(async () => mockHearing.download!.reject(coded('DownloadFailed', 'encoder.int8.onnx: HTTP 503')));
    expect(
      screen.getByText(
        "The download failed (encoder.int8.onnx: HTTP 503). Check you're online, then tap Download again: finished files are kept.",
      ),
    ).toHaveStyle({ color: '#b00020' });
  });

  it('a download already running (Busy) keeps showing its progress instead of failing', async () => {
    mockModule.downloadModel.mockImplementationOnce(async () => {
      throw coded('Busy', 'A download is already running');
    });
    await render(<ModelPanel onReady={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByText('Download (672 MB)')));
    expect(screen.getByText('Downloading…')).toBeTruthy();
    await act(async () => mockHearing.emit({ file: 'encoder.int8.onnx', bytes: 100_000_000, total: TOTAL }));
    expect(screen.getByText('100 of 672 MB')).toBeTruthy();
    // The other download's "done" event brings the panel to loading the model.
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    await act(async () => mockHearing.emit({ file: 'done', bytes: TOTAL, total: TOTAL }));
    expect(await screen.findByText('Loading the speech model…')).toBeTruthy();
    expect(mockModule.load).toHaveBeenCalledTimes(1);
  });

  it('Busy: offers Check again, which re-reads the status (ready -> loads)', async () => {
    mockModule.downloadModel.mockImplementationOnce(async () => {
      throw coded('Busy', 'A download is already running');
    });
    await render(<ModelPanel onReady={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByText('Download (672 MB)')));
    expect(screen.getByText('A download is already running.')).toBeTruthy();
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    const calls = mockModule.modelStatus.mock.calls.length;
    await act(async () => fireEvent.press(screen.getByText('Check again')));
    expect(mockModule.modelStatus.mock.calls.length).toBe(calls + 1);
    expect(screen.getByText('Loading the speech model…')).toBeTruthy();
    expect(screen.queryByText('Downloading…')).toBeNull();
  });

  it('Busy: Check again with the model still missing offers Download again, not an endless wait', async () => {
    mockModule.downloadModel.mockImplementationOnce(async () => {
      throw coded('Busy', 'A download is already running');
    });
    await render(<ModelPanel onReady={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByText('Download (672 MB)')));
    await act(async () => fireEvent.press(screen.getByText('Check again')));
    expect(screen.getByText('Download (672 MB)')).toBeTruthy();
    // A progress event means a download is in fact running: back to showing it.
    await act(async () => mockHearing.emit({ file: 'encoder.int8.onnx', bytes: 50_000_000, total: TOTAL }));
    expect(screen.getByText('Downloading…')).toBeTruthy();
    expect(screen.getByText('50 of 672 MB')).toBeTruthy();
  });

  describe('no progress for 30 s', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('says so and offers Check again; any progress event resets the clock', async () => {
      await render(<ModelPanel onReady={jest.fn()} />);
      await act(async () => {});
      await act(async () => fireEvent.press(screen.getByText('Download (672 MB)')));
      const stalled = 'No progress for a while — Check again';

      await act(async () => jest.advanceTimersByTime(29_000));
      expect(screen.queryByText(stalled)).toBeNull();
      await act(async () => mockHearing.emit({ file: 'encoder.int8.onnx', bytes: 10_000_000, total: TOTAL }));
      await act(async () => jest.advanceTimersByTime(29_000));
      expect(screen.queryByText(stalled)).toBeNull();

      await act(async () => jest.advanceTimersByTime(1_000));
      expect(screen.getByText(stalled)).toBeTruthy();
      expect(screen.getByText('Downloading…')).toBeTruthy();

      await act(async () => mockHearing.emit({ file: 'encoder.int8.onnx', bytes: 20_000_000, total: TOTAL }));
      expect(screen.queryByText(stalled)).toBeNull();

      await act(async () => jest.advanceTimersByTime(30_000));
      mockHearing.status = { ...missingAll(), missing: [], ready: true };
      await act(async () => fireEvent.press(screen.getByText('Check again')));
      expect(screen.getByText('Loading the speech model…')).toBeTruthy();
    });
  });

  it('downloaded but not loaded: loads by itself, saying so; a successful download leads there too', async () => {
    await render(<ModelPanel onReady={jest.fn()} />);
    await act(async () => fireEvent.press(await screen.findByText('Download (672 MB)')));
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    await act(async () => mockHearing.download!.resolve());
    expect(await screen.findByText('Loading the speech model…')).toBeTruthy();
    expect(mockModule.load).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Load')).toBeNull();
    expect(screen.queryByText(/^Download/)).toBeNull();
  });

  it('files ready on open: loads by itself, with no button to tap', async () => {
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    await render(<ModelPanel onReady={jest.fn()} />);
    expect(await screen.findByText('Loading the speech model…')).toBeTruthy();
    expect(mockModule.load).toHaveBeenCalledWith(4);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a load failure is shown in red with Try again, and is not retried by itself', async () => {
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    await render(<ModelPanel onReady={jest.fn()} />);
    await screen.findByText('Loading the speech model…');
    await act(async () => mockHearing.load!.reject(coded('LoadFailed', 'OrtException: out of memory')));
    expect(
      screen.getByText("Couldn't load the speech model (OrtException: out of memory). Close other apps and tap Try again. If it keeps happening, tell Oli."),
    ).toHaveStyle({ color: '#b00020' });
    expect(mockModule.load).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.press(screen.getByText('Try again')));
    expect(mockModule.load).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Loading the speech model…')).toBeTruthy();
  });

  it('ModelMissing on load: the files went missing, so offer Download again', async () => {
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    await render(<ModelPanel onReady={jest.fn()} />);
    await screen.findByText('Loading the speech model…');
    mockHearing.status = missingAll();
    await act(async () => mockHearing.load!.reject(coded('ModelMissing', 'Missing, incomplete or unverified: [encoder.int8.onnx]')));
    expect(
      screen.getByText('Some model files are missing or damaged (Missing, incomplete or unverified: [encoder.int8.onnx]). Tap Download to fetch them again.'),
    ).toHaveStyle({ color: '#b00020' });
    expect(await screen.findByText('Download (672 MB)')).toBeTruthy();
    expect(mockModule.load).toHaveBeenCalledTimes(1);
    // Downloaded again: loads by itself again.
    await act(async () => fireEvent.press(screen.getByText('Download (672 MB)')));
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    await act(async () => mockHearing.download!.resolve());
    expect(await screen.findByText('Loading the speech model…')).toBeTruthy();
    expect(mockModule.load).toHaveBeenCalledTimes(2);
  });

  it('ready: the automatic load succeeds -> onReady once', async () => {
    mockHearing.status = { ...missingAll(), missing: [], ready: true };
    const onReady = jest.fn();
    await render(<ModelPanel onReady={onReady} />);
    await screen.findByText('Loading the speech model…');
    mockHearing.status = { ...missingAll(), missing: [], ready: true, loaded: true };
    await act(async () => mockHearing.load!.resolve());
    expect(mockModule.load).toHaveBeenCalledWith(4);
    expect(await screen.findByText('Speech model ready.')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(mockModule.load).toHaveBeenCalledTimes(1);
  });

  it('already downloaded and loaded on open -> onReady straight away', async () => {
    mockHearing.status = { ...missingAll(), missing: [], ready: true, loaded: true };
    const onReady = jest.fn();
    await render(<ModelPanel onReady={onReady} />);
    expect(await screen.findByText('Speech model ready.')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(mockModule.downloadModel).not.toHaveBeenCalled();
    expect(mockModule.load).not.toHaveBeenCalled();
  });

  it("a status check failure is shown in red with Try again", async () => {
    mockModule.modelStatus.mockImplementationOnce(async () => {
      throw new Error('Cannot find native module Hearing');
    });
    await render(<ModelPanel onReady={jest.fn()} />);
    expect(
      await screen.findByText("Couldn't check the speech model (Cannot find native module Hearing). Tap Try again. If it keeps happening, tell Oli."),
    ).toHaveStyle({ color: '#b00020' });
    await act(async () => fireEvent.press(screen.getByText('Try again')));
    expect(await screen.findByText('Download (672 MB)')).toBeTruthy();
  });
});
