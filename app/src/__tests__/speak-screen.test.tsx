import { act, fireEvent, renderRouter, screen, testRouter, waitFor, within } from 'expo-router/testing-library';
import { AppState, Linking } from 'react-native';

import RootLayout from '../../app/_layout';
import Home from '../../app/index';
import Activities from '../../app/activities/index';
import Topics from '../../app/topics/index';
import TopicPage from '../../app/topics/[id]';
import Library from '../../app/library/index';
import Word from '../../app/word/[id]';
import Listen from '../../app/exercise/listen';
import Speak from '../../app/exercise/speak';
import Vocab from '../../app/exercise/vocab';
import Backup from '../../app/backup';
import { ITEMS } from '../content/packs';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { openDictionary } from '../db/dictionary';
import { getKv, getMine, getStates, initLearner, KV_ROUND, openLearner, saveGrade } from '../db/learner';
import { neighbours } from '../learn/candidates';
import { displayEn, displayPt } from '../learn/display';
import { plain, squash } from '../learn/open';
import { DAY_MS, gradeHelped } from '../learn/schedule';
import NOUN_GENDERS from '../learn/__fixtures__/noun-genders.json';
import VERB_FORMS from '../learn/__fixtures__/verb-forms.json';
import { startRound } from '../state/round';
import { TOO_SHORT } from '../hearing/take';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';
import type { ModelStatus } from '../../modules/voice-lab/src/HearingModule';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn(), importDatabaseFromAssetAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
/**
 * Frames ship in Task 5: one is added to the shipped items here so the screens can be checked
 * never to deal it (Review Focus 2). It is last in Shops and services, so topic rounds never reach it.
 */
jest.mock('../content/packs', () => {
  const actual = jest.requireActual('../content/packs');
  const [frame] = actual.itemsFromPacks([
    { id: 'shops-services', name: 'x', group: 'scenario', level: 'A1', items: [{ pt: 'Queria ___, se faz favor.', en: "I'd like ___, please.", kind: 'frame' }] },
  ]);
  return { ...actual, ITEMS: [...actual.ITEMS, frame] };
});
const FRAME_ID = 'queria-se-faz-favor';
const FRAME_TEXT = '"Queria ___, se faz favor." is a frame to fill in: it is practised in sentences, not on its own.';
jest.mock('../db/dictionaryVersion', () => ({ DICT_FILE: 'dictionary-0123456789ab.db', DICT_SHA256: '0123456789ab', DICT_BYTES: 1 }), {
  virtual: true,
});
jest.mock('../db/dictionary', () => ({ ...jest.requireActual('../db/dictionary'), openDictionary: jest.fn() }));

/** The app cache as a set of file uris: a take exists from startFileRecordingAsync until deleted. */
const mockFiles = new Set<string>();
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(dir: { uri: string } | string, name?: string) {
      const base = typeof dir === 'string' ? dir : dir.uri;
      this.uri = name === undefined ? base : `${base}/${name}`;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    delete() {
      if (!mockFiles.has(this.uri)) throw new Error(`no file at ${this.uri}`);
      mockFiles.delete(this.uri);
    }
  }
  return { File, Directory: jest.fn(), Paths: { cache: { uri: 'file:///cache' } } };
});

/** The mic: a take lasts `duration` seconds; files appear where startFileRecordingAsync is told. */
const mockMic = { duration: 1.2, uri: null as string | null };
const mockStream = {
  isStreaming: false,
  start: jest.fn(async () => {
    mockStream.isStreaming = true;
  }),
  stop: jest.fn(() => {
    mockStream.isStreaming = false;
  }),
  startFileRecordingAsync: jest.fn(async ({ uri }: { uri: string }) => {
    mockFiles.add(uri);
    mockMic.uri = uri;
    return { uri };
  }),
  stopFileRecordingAsync: jest.fn(async () => ({
    uri: mockMic.uri as string,
    duration: mockMic.duration,
    size: 1000,
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16' as const,
  })),
};
const GRANTED = { granted: true, canAskAgain: true, status: 'granted', expires: 'never' };
const DENIED = { granted: false, canAskAgain: false, status: 'denied', expires: 'never' };
jest.mock('expo-audio', () => ({
  useAudioStream: jest.fn(() => ({ stream: mockStream, isStreaming: false })),
  requestRecordingPermissionsAsync: jest.fn(),
  getRecordingPermissionsAsync: jest.fn(),
  setAudioModeAsync: jest.fn(async () => {}),
}));

/** The hearing model: status, and what score() answers for the next take. */
const mockHearing = {
  status: { dir: '/m', missing: [], ready: true, loaded: true, totalBytes: 671_724_799 } as ModelStatus,
  next: [] as number[] | Error,
  /**
   * What transcribe() hears. 'A conta.' folds to a conta's target, so it isn't scored as an
   * extra entry on that card; on other cards it is, and scores transcriptScore.
   */
  transcript: 'A conta.' as string | Error,
  /** The transcript's score, when it is scored as an extra last entry. */
  transcriptScore: -99,
  /** Whether the take's file existed when it was scored. */
  scoredExisting: [] as boolean[],
};
const mockHearingModule = {
  modelStatus: jest.fn(async () => ({ ...mockHearing.status })),
  downloadModel: jest.fn(async () => {}),
  load: jest.fn(async () => {
    mockHearing.status = { ...mockHearing.status, loaded: true };
    return { loadMs: 1, rssMb: 1, peakRssMb: 1 };
  }),
  transcribe: jest.fn(async (_uri: string) => {
    const t = mockHearing.transcript;
    if (t instanceof Error) throw t;
    return { text: t, decodeMs: 1, audioSec: 1, rssMb: 1, peakRssMb: 1 };
  }),
  score: jest.fn(async (uri: string, texts: string[]) => {
    mockHearing.scoredExisting.push(mockFiles.has(uri));
    if (mockHearing.next instanceof Error) throw mockHearing.next;
    // An extra last entry is the transcript (Ruling 46). `next` scores the generated candidates;
    // pack neighbours after them (Ruling 48) fit badly unless `next` covers them too.
    const t = mockHearing.transcript;
    const last = texts[texts.length - 1];
    const isTranscript = typeof t === 'string' && last === plain(t) && !texts.slice(0, -1).some((x) => squash(x) === squash(t));
    const nCands = texts.length - (isTranscript ? 1 : 0);
    if (mockHearing.next.length > nCands) throw new Error(`test: ${mockHearing.next.length} scores for ${texts.join(' | ')}`);
    const cands = [...mockHearing.next, ...Array<number>(nCands - mockHearing.next.length).fill(-200)];
    const scores = isTranscript ? [...cands, mockHearing.transcriptScore] : cands;
    return { scores, encodeMs: 1, scoreMs: 1, audioSec: 1, rssMb: 1, peakRssMb: 1 };
  }),
  addListener: jest.fn(() => ({ remove: () => {} })),
};
jest.mock('../../modules/voice-lab/src/HearingModule', () => ({ hearing: () => mockHearingModule }));

/** The TTS engine as a fake: speech finishes as soon as it starts. */
const mockListeners: { event: string; fn: (e: object) => void }[] = [];
jest.mock('../../modules/voice-lab/src/VoiceLabModule', () => ({
  __esModule: true,
  default: {
    configureAudio: jest.fn(async () => {}),
    getVoiceDetails: jest.fn(async () => []),
    speakSsml: jest.fn(async (id: string) => {
      setTimeout(() => mockListeners.filter((l) => l.event === 'onDone').forEach((l) => l.fn({ id, interrupted: false })), 0);
    }),
    stop: jest.fn(async () => {}),
    openInstallVoiceData: jest.fn(async () => {}),
    addListener: jest.fn((event: string, fn: (e: object) => void) => {
      const entry = { event, fn };
      mockListeners.push(entry);
      return { remove: () => mockListeners.splice(mockListeners.indexOf(entry), 1) };
    }),
  },
}));

const routes = {
  _layout: RootLayout,
  index: Home,
  'activities/index': Activities,
  'topics/index': Topics,
  'topics/[id]': TopicPage,
  'library/index': Library,
  'word/[id]': Word,
  'exercise/listen': Listen,
  'exercise/speak': Speak,
  'exercise/vocab': Vocab,
  backup: Backup,
};

const PT_VOICE = { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false };

const SHOPS = ITEMS.filter((i) => i.topicIds.includes('shops-services'));
const TEN = SHOPS.slice(0, 10);
const byId = (id: string) => {
  const item = ITEMS.find((i) => i.id === id);
  if (item === undefined) throw new Error(`no pack item ${id}`);
  return item;
};
const CONTA = byId('a-conta');
const EMENTA = byId('a-ementa');
const PEDIR = byId('pedir');

const HOLD = 'Hold to speak';

/** The dictionary: the build.py schema with the packs' real noun genders and verb forms. */
function dictionary() {
  const d = nodeDb();
  d.raw.exec(`
    CREATE TABLE lemma (id INTEGER PRIMARY KEY, word TEXT NOT NULL, pos TEXT NOT NULL, gender TEXT, senses TEXT NOT NULL,
      search_en TEXT NOT NULL, search_pt TEXT NOT NULL);
    CREATE TABLE form (form TEXT NOT NULL, lemma_id INTEGER NOT NULL, tags TEXT NOT NULL);`);
  const lemma = d.raw.prepare("INSERT INTO lemma (word, pos, gender, senses, search_en, search_pt) VALUES (?, ?, ?, '[]', '', '')");
  const form = d.raw.prepare('INSERT INTO form (form, lemma_id, tags) VALUES (?, ?, ?)');
  for (const [word, gender] of Object.entries(NOUN_GENDERS as Record<string, string>)) lemma.run(word, 'noun', gender);
  for (const [word, forms] of Object.entries(VERB_FORMS as Record<string, { form: string; tags: string }[]>)) {
    const id = Number(lemma.run(word, 'verb', null).lastInsertRowid);
    for (const f of forms) form.run(f.form, id, f.tags);
  }
  return d;
}

let db: ReturnType<typeof nodeDb>;
let log: jest.SpyInstance;

beforeEach(async () => {
  mockListeners.length = 0;
  mockFiles.clear();
  mockMic.duration = 1.2;
  mockMic.uri = null;
  mockStream.isStreaming = false;
  mockHearing.status = { dir: '/m', missing: [], ready: true, loaded: true, totalBytes: 671_724_799 };
  mockHearing.next = [];
  mockHearing.transcript = 'A conta.';
  mockHearing.transcriptScore = -99;
  mockHearing.scoredExisting = [];
  db = nodeDb();
  await initLearner(db);
  jest.clearAllMocks();
  (openLearner as jest.Mock).mockResolvedValue(db);
  (openDictionary as jest.Mock).mockResolvedValue(dictionary());
  (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([PT_VOICE]);
  (requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
  (getRecordingPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  log.mockRestore();
});

const card = () => within(screen.getByTestId('speak-card'));

async function savedRound() {
  const json = await getKv(db, KV_ROUND);
  return json === null ? null : JSON.parse(json);
}

/** renderRouter runs on Jest's fake timers, so time (performance.now) moves only when advanced. */
async function tick(ms = 1000) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function tap(text: string) {
  await tick();
  await act(async () => fireEvent.press(await screen.findByText(text)));
}

async function pressIn() {
  await act(async () => fireEvent(screen.getByLabelText(HOLD), 'pressIn'));
}

async function pressOut() {
  await act(async () => fireEvent(screen.getByLabelText(HOLD), 'pressOut'));
}

/**
 * One take: hold, speak (score() will answer `scores`, transcribe() `said` if given), release,
 * and let it be scored. A transcript should agree with the scores: one equal to the target is
 * never a mistake, one equal to another candidate or pack word never correct (Ruling 48).
 */
async function take(scores: number[] | Error, seconds = 1.2, said?: string) {
  const before = mockHearing.transcript;
  mockHearing.next = scores;
  if (said !== undefined) mockHearing.transcript = said;
  mockMic.duration = seconds;
  try {
    await tick();
    await pressIn();
    await pressOut();
    await tick(0);
  } finally {
    mockHearing.transcript = before;
  }
}

const attempts = () => db.raw.prepare('SELECT item_id, skill, correct, heard FROM attempt ORDER BY id').all();
const attemptCount = () => (db.raw.prepare('SELECT COUNT(*) AS n FROM attempt').get() as { n: number }).n;

/** Saves a Speak round over `ids` and opens it with Continue. */
async function resumeWith(ids: string[]) {
  await startRound(db, { activity: 'speak', topicId: 'shops-services', itemIds: ids, startedAt: 1000 });
  await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services&resume=1' });
}

const spoke = (text: string) => expect(VoiceLab.speakSsml).toHaveBeenCalledWith(expect.any(String), `<speak>${text}</speak>`, 'pt-voice', 1.0);

// a conta: generated candidates ['a conta', 'o conta'], then its pack neighbours (Ruling 48).
const CONTA_CANDIDATES = ['a conta', 'o conta', ...neighbours(CONTA)];
/** `next` scores as score() answers them: neighbours past `next` fit badly (see mockHearingModule). */
const padded = (next: number[], cands: string[]) => [...next, ...Array<number>(cands.length - next.length).fill(-200)];
const RIGHT = [-0.5, -9];
const WRONG = [-9, -0.5];
const UNCLEAR = [-2.0, -2.4];

describe('Speak card', () => {
  it('deals 10 topic cards on say and shows the English, with a hold button, never the Portuguese', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    expect(await savedRound()).toEqual({ activity: 'speak', topicId: 'shops-services', itemIds: TEN.map((i) => i.id), startedAt: expect.any(Number) });
    expect(card().getByText(displayEn(TEN[0]))).toBeTruthy();
    expect(card().queryByText(displayPt(TEN[0]))).toBeNull();
    expect(screen.getByLabelText(HOLD)).toBeTruthy();
    expect(requestRecordingPermissionsAsync).toHaveBeenCalled();
    await tick();
    expect(await getMine(db)).toEqual(new Set([TEN[0].id]));
  });

  it('a correct take says so, saves say correct with what was heard when shown, and deletes the recording', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    expect(mockHearingModule.score).toHaveBeenCalledWith(expect.stringMatching(/^file:\/\/\/cache\//), CONTA_CANDIDATES);
    expect(mockHearing.scoredExisting).toEqual([true]);
    expect(await card().findByText('Right')).toBeTruthy();
    expect(card().getByText(displayPt(CONTA))).toBeTruthy();
    expect(mockFiles.size).toBe(0);
    await waitFor(() => expect(attemptCount()).toBe(1));

    await tap('Next');
    expect(await screen.findByText('Done: 1 of 1 said right')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 1, heard: 'a conta' }]);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ say: { level: 1, due: expect.any(Number) } });
  });

  it('records 16 kHz mono int16 WAV into the cache, as the spike does', async () => {
    const { useAudioStream } = jest.requireMock('expo-audio');
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    expect(useAudioStream).toHaveBeenCalledWith({ sampleRate: 16000, channels: 1, encoding: 'int16' });
    await take(RIGHT);
    expect(mockStream.start).toHaveBeenCalledTimes(1);
    expect(mockStream.startFileRecordingAsync).toHaveBeenCalledWith({ uri: expect.stringMatching(/^file:\/\/\/cache\/.+\.wav$/), format: 'wav' });
    expect(mockStream.stopFileRecordingAsync).toHaveBeenCalledTimes(1);
    expect(mockStream.isStreaming).toBe(false);
  });

  it('a correct take raises say above 2 (uncapped, unlike Vocab)', async () => {
    await saveGrade(db, CONTA.id, 'say', { level: 2, due: 5000 }, { at: 1, correct: true });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    await tap('Next');
    await screen.findByText('Done: 1 of 1 said right');
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual({ level: 3, due: expect.any(Number) });
  });

  it('Ruling 50: a correct take before due at say level <= 2 advances (Speak verifies)', async () => {
    await saveGrade(db, CONTA.id, 'say', { level: 2, due: Date.now() + 2 * DAY_MS }, { at: 1, correct: true });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    await tap('Next');
    await screen.findByText('Done: 1 of 1 said right');
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual({ level: 3, due: expect.any(Number) });
  });

  it('Ruling 50: a topic round with nothing due or new deals the words at say level <= 2', async () => {
    const later = Date.now() + 2 * DAY_MS;
    const rows = SHOPS.map((i, n) => ({ i, n, level: (n === 0 ? 3 : n % 3 === 0 ? 1 : 2) as 1 | 2 | 3 }));
    for (const { i, n, level } of rows) await saveGrade(db, i.id, 'say', { level, due: later + n }, { at: 1, correct: true });
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    const want = rows
      .filter((r) => r.level <= 2)
      .sort((a, b) => a.level - b.level || a.n - b.n)
      .slice(0, 10)
      .map((r) => r.i.id);
    expect(await screen.findByText(/^Shops and services · card 1 of /)).toBeTruthy();
    expect((await savedRound()).itemIds).toEqual(want);
  });

  it('a correct take before the card is due keeps its level and due date above say level 2 (Ruling 35)', async () => {
    const due = Date.now() + 2 * DAY_MS;
    await saveGrade(db, CONTA.id, 'say', { level: 3, due }, { at: 1, correct: true });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    await tap('Next');
    await screen.findByText('Done: 1 of 1 said right');
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual({ level: 3, due });
  });

  it('"Right" is saved at once (final review M2): a kill before Next keeps it, and Next saves no second row', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await take(RIGHT);
    expect(await card().findByText('Right')).toBeTruthy();
    await waitFor(() => expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 1, heard: 'a conta' }]));
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual({ level: 1, due: expect.any(Number) });
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    expect(attemptCount()).toBe(1);
    screen.unmount();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 1, heard: 'a conta' }]);
  });

  it('"Right" then leaving: resume skips the card', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await take(RIGHT);
    await card().findByText('Right');
    await testRouter.navigate('/activities');
    await testRouter.navigate('/exercise/speak?topic=shops-services&resume=1');
    expect(await screen.findByText('Shops and services · card 2 of 2')).toBeTruthy();
    expect(attemptCount()).toBe(1);
  });

  it('a first mistake says try again and records nothing; the second shows and plays the answer, then grades wrong with what was heard', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText('Not quite, try again')).toBeTruthy();
    expect(card().queryByText(displayPt(CONTA))).toBeNull();
    expect(card().queryByText('Next')).toBeNull();
    expect(attemptCount()).toBe(0);
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();

    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText(displayPt(CONTA))).toBeTruthy();
    expect(card().getByText('You said "o conta"')).toBeTruthy();
    await waitFor(() => spoke('a conta'));
    // Saved as soon as the answer is shown (Ruling 44); Next only moves on.
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, heard: 'o conta' }]);
    expect(screen.queryByLabelText(HOLD)).toBeNull();

    await tap('Next');
    await screen.findByText('Done: 0 of 1 said right');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, heard: 'o conta' }]);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ say: { level: 0, due: expect.any(Number), lastWrong: 'o conta' } });
    expect(mockFiles.size).toBe(0);

    await testRouter.navigate('/word/a-conta');
    expect(await screen.findByText('you said "o conta"')).toBeTruthy();
  });

  it('a mistake then a correct take grades correct, once', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(WRONG, 1.2, 'O conta.');
    await card().findByText('Not quite, try again');
    await take(RIGHT);
    expect(await card().findByText('Right')).toBeTruthy();
    await tap('Next');
    await screen.findByText('Done: 1 of 1 said right');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 1, heard: 'a conta' }]);
  });

  it('an unclear take says so, records nothing, and is not a miss', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(UNCLEAR);
    expect(await card().findByText("Didn't catch that clearly, try again")).toBeTruthy();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);

    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText('Not quite, try again')).toBeTruthy();
    expect(card().queryByText(displayPt(CONTA))).toBeNull();
    await take(UNCLEAR);
    expect(await card().findByText("Didn't catch that clearly, try again")).toBeTruthy();
    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText('You said "o conta"')).toBeTruthy();
  });

  it('a take that is too short says hold while you speak, is not scored, records nothing, and is deleted', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT, 0.2);
    expect(await card().findByText(TOO_SHORT)).toBeTruthy();
    expect(mockHearingModule.score).not.toHaveBeenCalled();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);
    expect(mockStream.stopFileRecordingAsync).toHaveBeenCalledTimes(1);
  });

  it('a non-finite score is shown as an error and records nothing', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take([NaN, -1]);
    expect(await card().findByText(/^Couldn't score your take: verdict: score 0 \("a conta"\) is not a finite number: NaN/)).toBeTruthy();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);
    // Not a miss: the next mistake is still the first.
    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText('Not quite, try again')).toBeTruthy();
  });

  it('a failed score() is shown as an error, records nothing, and deletes the recording', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(new Error('model not loaded'));
    expect(await card().findByText(/^Couldn't score your take: model not loaded/)).toBeTruthy();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);
  });

  it('a recording that fails to start is shown, records nothing, and leaves no file', async () => {
    mockStream.startFileRecordingAsync.mockImplementationOnce(async ({ uri }: { uri: string }) => {
      mockFiles.add(uri);
      throw new Error('mic busy');
    });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    expect(await card().findByText(/^Couldn't record: mic busy/)).toBeTruthy();
    expect(mockHearingModule.score).not.toHaveBeenCalled();
    expect(mockStream.isStreaming).toBe(false);
    expect(mockFiles.size).toBe(0);
    // Holding again works.
    await take(RIGHT);
    expect(await card().findByText('Right')).toBeTruthy();
  });

  it('scores a verb against other forms of the same lemma', async () => {
    await resumeWith([PEDIR.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    mockHearingModule.score.mockImplementationOnce(async (_uri: string, cands: string[]) => {
      expect(cands[0]).toBe('pedir');
      expect(cands.length).toBeGreaterThan(1);
      return { scores: cands.map((_, i) => (i === 0 ? -0.5 : -9)), encodeMs: 1, scoreMs: 1, audioSec: 1, rssMb: 1, peakRssMb: 1 };
    });
    await take(RIGHT, 1.2, 'pedir');
    expect(await card().findByText('Right')).toBeTruthy();
    expect(mockHearingModule.score.mock.calls[0][1]).toContain('peço');
  });

  it('logs scores and margin for tuning, without the recording path', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    await card().findByText('Right');
    const calls = log.mock.calls.filter((c) => c[0] === '[dizla] speak');
    expect(calls).toEqual([
      ['[dizla] speak', expect.objectContaining({ item: CONTA.id, candidates: CONTA_CANDIDATES, scores: padded(RIGHT, CONTA_CANDIDATES), margin: 8.5, verdict: 'correct' })],
    ]);
    expect(JSON.stringify(calls)).not.toContain('file://');
  });
});

describe('Hold to record', () => {
  it('cannot start twice', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    mockHearing.next = RIGHT;
    await tick();
    await pressIn();
    await pressIn();
    expect(mockStream.start).toHaveBeenCalledTimes(1);
    await pressOut();
    await tick(0);
    expect(await card().findByText('Right')).toBeTruthy();
    expect(mockHearingModule.score).toHaveBeenCalledTimes(1);
  });

  it('ignores a hold that lands right after the card appeared (tap guard)', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await pressIn();
    expect(mockStream.start).not.toHaveBeenCalled();
  });

  it('a release before recording has started still ends and scores the take', async () => {
    let release: () => void = () => {};
    mockStream.start.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            mockStream.isStreaming = true;
            resolve();
          };
        }),
    );
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    mockHearing.next = RIGHT;
    await tick();
    await pressIn();
    await pressOut();
    expect(mockStream.stopFileRecordingAsync).not.toHaveBeenCalled();
    await act(async () => release());
    expect(await card().findByText('Right')).toBeTruthy();
    expect(mockFiles.size).toBe(0);
  });

  it('leaving the screen while recording stops it, deletes the recording, and scores nothing', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tick();
    await pressIn();
    expect(mockStream.isStreaming).toBe(true);
    expect(mockFiles.size).toBe(1);
    await testRouter.navigate('/activities');
    expect(mockStream.stop).toHaveBeenCalled();
    expect(mockStream.isStreaming).toBe(false);
    expect(mockFiles.size).toBe(0);
    expect(mockHearingModule.score).not.toHaveBeenCalled();
    expect(attemptCount()).toBe(0);
  });
});

describe("I don't know (Ruling 53)", () => {
  const rows = () => db.raw.prepare('SELECT item_id, skill, at, correct, heard, helped FROM attempt ORDER BY id').all() as {
    item_id: string;
    skill: string;
    at: number;
    correct: number;
    heard: string | null;
    helped: number;
  }[];

  it('shows the Portuguese without playing it, keeps Hold to speak, offers ▶︎ Hear it, and saves one wrong row at once', async () => {
    await saveGrade(db, CONTA.id, 'say', { level: 0, due: 1, lastWrong: 'o conta' }, { at: 1, correct: false, heard: 'o conta' });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    expect(await card().findByText(displayPt(CONTA))).toBeTruthy();
    expect(card().getByText(displayEn(CONTA))).toBeTruthy();
    expect(card().getByText('Try saying it, or tap ▶︎ to hear it')).toBeTruthy();
    expect(card().getByText('▶︎ Hear it')).toBeTruthy();
    expect(card().queryByText("I don't know")).toBeNull();
    expect(card().queryByText(/^You said/)).toBeNull();
    const hold = screen.getByLabelText(HOLD);
    expect(hold.props.accessibilityState).toMatchObject({ disabled: false });
    await tick();
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();
    // Saved as soon as the answer is shown (Ruling 44): wrong, nothing heard, no last mistake.
    await waitFor(() => expect(attemptCount()).toBe(2));
    expect(attempts()[1]).toEqual({ item_id: CONTA.id, skill: 'say', correct: 0, heard: null });
    expect((await getStates(db)).get(CONTA.id)).toEqual({ say: { level: 0, due: expect.any(Number) } });

    // Next only moves on.
    await tap('Next');
    expect(await screen.findByText('Done: 0 of 1 said right')).toBeTruthy();
    expect(attemptCount()).toBe(2);
    expect(mockHearingModule.score).not.toHaveBeenCalled();
  });

  it('▶︎ Hear it plays the answer on request; Hold to speak is off while it plays, so the mic never hears the phone', async () => {
    let finishSpeech: () => void = () => {};
    (VoiceLab.speakSsml as jest.Mock).mockImplementationOnce(async (id: string) => {
      finishSpeech = () => mockListeners.filter((l) => l.event === 'onDone').forEach((l) => l.fn({ id, interrupted: false }));
    });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await tap('▶︎ Hear it');
    await waitFor(() => spoke('a conta'));
    expect(screen.getByLabelText(HOLD).props.accessibilityState).toMatchObject({ disabled: true });
    await tick();
    await pressIn();
    expect(mockStream.start).not.toHaveBeenCalled();
    await act(async () => finishSpeech());
    await waitFor(() => expect(screen.getByLabelText(HOLD).props.accessibilityState).toMatchObject({ disabled: false }));
    await take(RIGHT);
    expect(await card().findByText('Right, with the prompt')).toBeTruthy();
  });

  it('▶︎ Hear it is off while a take runs, so a second finger cannot play the answer into the mic', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await tick();
    await pressIn();
    expect(mockStream.isStreaming).toBe(true);
    expect(screen.getByLabelText('Hear it').props.accessibilityState).toMatchObject({ disabled: true });
    await tap('▶︎ Hear it');
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();
    mockHearing.next = RIGHT;
    await pressOut();
    await card().findByText('Right, with the prompt');
    expect(screen.getByLabelText('Hear it').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('a failed update after the reveal is shown; one tap of Next saves it and moves on', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await waitFor(() => expect(attemptCount()).toBe(1));
    (openLearner as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    await take(RIGHT);
    expect(await card().findByText(/^Couldn't change your answer: .*disk full/)).toBeTruthy();
    expect(rows()[0]).toMatchObject({ helped: 0 });
    await tap('Next');
    expect(await screen.findByText('Done: 0 of 1 said right · 1 with the prompt')).toBeTruthy();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ correct: 0, helped: 1, heard: 'a conta' });
  });

  it('then a correct take updates that same row to helped, with the state gradeHelped from before the card', async () => {
    const pre = { level: 2 as const, due: 5000 };
    await saveGrade(db, CONTA.id, 'say', pre, { at: 1, correct: true });
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await waitFor(() => expect(attemptCount()).toBe(2));
    await take(RIGHT);
    expect(await card().findByText('Right, with the prompt')).toBeTruthy();
    expect(mockFiles.size).toBe(0);
    await waitFor(() => expect(rows()[1]).toMatchObject({ correct: 0, helped: 1, heard: 'a conta' }));
    expect(attemptCount()).toBe(2);
    const at = rows()[1].at;
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual(gradeHelped(pre, at));
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual({ level: 2, due: at + DAY_MS });

    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    await take(RIGHT, 1.2, 'A ementa.');
    await tap('Next');
    expect(await screen.findByText('Done: 1 of 2 said right · 1 with the prompt')).toBeTruthy();
    expect(attemptCount()).toBe(3);
  });

  it('a new word helped keeps level 0', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await take(RIGHT);
    await card().findByText('Right, with the prompt');
    await waitFor(() => expect(rows()[0]).toMatchObject({ helped: 1 }));
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual(gradeHelped(undefined, rows()[0].at));
  });

  it('then a mistake keeps the row wrong with what was heard, and the learner can try again; a later correct take makes it helped', async () => {
    const pre = { level: 1 as const, due: 5000 };
    await saveGrade(db, CONTA.id, 'say', pre, { at: 1, correct: true });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await waitFor(() => expect(attemptCount()).toBe(2));

    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText('Not quite — listen and try again')).toBeTruthy();
    expect(mockFiles.size).toBe(0);
    await waitFor(() => expect(rows()[1]).toMatchObject({ correct: 0, helped: 0, heard: 'o conta' }));
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual({ level: 0, due: expect.any(Number), lastWrong: 'o conta' });
    // Not the second-miss ending: still on the card, still able to speak.
    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText('Not quite — listen and try again')).toBeTruthy();
    expect(screen.getByLabelText(HOLD)).toBeTruthy();
    expect(attemptCount()).toBe(2);

    await take(RIGHT);
    expect(await card().findByText('Right, with the prompt')).toBeTruthy();
    await waitFor(() => expect(rows()[1]).toMatchObject({ correct: 0, helped: 1, heard: 'a conta' }));
    expect(attemptCount()).toBe(2);
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual(gradeHelped(pre, rows()[1].at));
    expect(mockFiles.size).toBe(0);

    await tap('Next');
    expect(await screen.findByText('Done: 0 of 1 said right · 1 with the prompt')).toBeTruthy();
  });

  it('"Right, with the prompt" finishes the card (Ruling 53b): Hold to speak goes, ▶︎ and Next stay, and it stays helped', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await take(RIGHT);
    await card().findByText('Right, with the prompt');
    await waitFor(() => expect(rows()[0]).toMatchObject({ correct: 0, helped: 1, heard: 'a conta' }));
    expect(screen.queryByLabelText(HOLD)).toBeNull();
    expect(card().getByText('▶︎ Hear it')).toBeTruthy();
    expect(card().getByText('Next')).toBeTruthy();
    await tap('▶︎ Hear it');
    await waitFor(() => spoke('a conta'));
    expect(screen.queryByLabelText(HOLD)).toBeNull();
    expect(mockStream.start).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ correct: 0, helped: 1 });
    await tap('Next');
    expect(await screen.findByText('Done: 0 of 1 said right · 1 with the prompt')).toBeTruthy();
  });

  it('unsure, something else or too short after the reveal: the usual message, nothing changes, the file is deleted', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await waitFor(() => expect(attemptCount()).toBe(1));
    const before = rows();
    const state = (await getStates(db)).get(CONTA.id);

    await take(UNCLEAR);
    expect(await card().findByText("Didn't catch that clearly, try again")).toBeTruthy();
    expect(mockFiles.size).toBe(0);
    await take(RIGHT, 0.1);
    expect(await card().findByText(TOO_SHORT)).toBeTruthy();
    expect(mockFiles.size).toBe(0);
    mockHearing.transcriptScore = -9.4;
    await take([-36.5, -33.4], 1.2, 'skibbedy bibbedy bibbedy');
    expect(await card().findByText("That didn't sound like it, try again")).toBeTruthy();
    expect(mockFiles.size).toBe(0);
    expect(rows()).toEqual(before);
    expect((await getStates(db)).get(CONTA.id)).toEqual(state);
  });

  it('leaving after the reveal keeps the wrong row, and resume skips the card', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await tap("I don't know");
    await card().findByText(displayPt(TEN[0]));
    await testRouter.navigate('/activities');
    expect(attempts()).toEqual([{ item_id: TEN[0].id, skill: 'say', correct: 0, heard: null }]);
    await testRouter.navigate('/exercise/speak?topic=shops-services&resume=1');
    expect(await screen.findByText('Shops and services · card 2 of 10')).toBeTruthy();
    expect(attemptCount()).toBe(1);
  });

  it('works after a first miss, and is tap-guarded', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await act(async () => fireEvent.press(screen.getByText("I don't know")));
    expect(card().queryByText(displayPt(CONTA))).toBeNull();
    await take(WRONG, 1.2, 'O conta.');
    await card().findByText('Not quite, try again');
    await tap("I don't know");
    expect(await card().findByText(displayPt(CONTA))).toBeTruthy();
    // The earlier miss doesn't make the next mistake end the card.
    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText('Not quite — listen and try again')).toBeTruthy();
    await tap('Next');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, heard: 'o conta' }]);
  });

  it('does nothing while recording', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tick();
    await pressIn();
    expect(mockStream.isStreaming).toBe(true);
    await tap("I don't know");
    expect(card().queryByText(displayPt(CONTA))).toBeNull();
    mockHearing.next = RIGHT;
    await pressOut();
    expect(await card().findByText('Right')).toBeTruthy();
  });

  it('without a pt-PT voice shows the answer as text with the No pt-PT voice note, and speaking stays available', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([]);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    expect(await card().findByText(displayPt(CONTA))).toBeTruthy();
    expect(card().getByText('No pt-PT voice installed')).toBeTruthy();
    expect(card().queryByText('▶︎ Hear it')).toBeNull();
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();
    await take(RIGHT);
    expect(await card().findByText('Right, with the prompt')).toBeTruthy();
  });

  it('the word entry says "Last time: needed the prompt" when the latest say attempt was helped', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await card().findByText(displayPt(CONTA));
    await take(RIGHT);
    await card().findByText('Right, with the prompt');
    await tap('Next');
    await screen.findByText('Done: 0 of 1 said right · 1 with the prompt');
    await testRouter.navigate('/word/a-conta');
    expect(await screen.findByText('Last time: needed the prompt')).toBeTruthy();
    expect(screen.queryByText('Last time: needed to see it written')).toBeNull();
  });

  it('the word entry has no prompt note when the latest say attempt was not helped', async () => {
    await saveGrade(db, CONTA.id, 'say', { level: 0, due: 1 }, { at: 1, correct: false, heard: 'a conta', helped: true });
    await saveGrade(db, CONTA.id, 'say', { level: 1, due: 1 }, { at: 2, correct: true });
    await renderRouter(routes, { initialUrl: '/word/a-conta' });
    expect((await screen.findAllByLabelText(/^level \d of/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Last time: needed the prompt')).toBeNull();
  });
});

describe('One attempt per card', () => {
  it('a round with misses, unclear and short takes saves exactly one attempt row per card', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await take(UNCLEAR);
    await take(RIGHT, 0.1);
    await take(WRONG, 1.2, 'O conta.');
    await take(WRONG, 1.2, 'O conta.');
    await card().findByText('You said "o conta"');
    expect(attemptCount()).toBe(1);
    // A tap landing as Next appears (the second half of a double tap) is ignored.
    await act(async () => fireEvent.press(screen.getByText('Next')));
    expect(screen.getByText('Shops and services · card 1 of 2')).toBeTruthy();
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    // a ementa: candidates ['a ementa', 'o ementa'].
    await take(RIGHT, 1.2, 'A ementa.');
    await tap('Next');
    await screen.findByText('Done: 1 of 2 said right');
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'say', correct: 0, heard: 'o conta' },
      { item_id: EMENTA.id, skill: 'say', correct: 1, heard: 'a ementa' },
    ]);
    expect(mockFiles.size).toBe(0);
  });
});

describe('Continue (resume)', () => {
  it('continues at the next unanswered card and counts earlier answers at the end', async () => {
    const ids = TEN.slice(0, 3).map((i) => i.id);
    await startRound(db, { activity: 'speak', topicId: 'shops-services', itemIds: ids, startedAt: 1000 });
    await saveGrade(db, ids[0], 'say', { level: 1, due: 1 }, { at: 1001, correct: true });
    // Practice in another skill does not answer a Speak card.
    await saveGrade(db, ids[1], 'understand', { level: 1, due: 1 }, { at: 1002, correct: true });
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services&resume=1' });
    expect(await screen.findByText('Shops and services · card 2 of 3')).toBeTruthy();
    expect(card().getByText(displayEn(TEN[1]))).toBeTruthy();
  });

  it('says so when the saved round is not a Speak round', async () => {
    await startRound(db, { activity: 'listen', topicId: 'shops-services', itemIds: [CONTA.id], startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services&resume=1' });
    expect(await screen.findByText('There is no saved Speak round to continue.')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'listen' });
  });
});

describe('Practise this word (?item=)', () => {
  it('plays a one-card round for that word', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?item=a-conta' });
    expect(await screen.findByText('Shops and services · card 1 of 1')).toBeTruthy();
    expect(card().getByText(displayEn(CONTA))).toBeTruthy();
    expect(await savedRound()).toEqual({ activity: 'speak', topicId: 'shops-services', itemIds: [CONTA.id], startedAt: expect.any(Number) });
    await take(RIGHT);
    await tap('Next');
    expect(await screen.findByText('Done: 1 of 1 said right')).toBeTruthy();
    expect(screen.getByText('Back to the word')).toBeTruthy();
  });

  it('says so for an unknown word', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?item=no-such-word' });
    expect(await screen.findByText('No word with id "no-such-word" in this version of dizla.')).toBeTruthy();
  });

  it('a frame deals no card: it says why and saves no round (Review Focus 2)', async () => {
    expect(ITEMS.some((i) => i.id === FRAME_ID && i.type === 'frame')).toBe(true);
    await renderRouter(routes, { initialUrl: `/exercise/speak?item=${FRAME_ID}` });
    expect(await screen.findByText(FRAME_TEXT)).toBeTruthy();
    expect(await savedRound()).toBeNull();
  });
});

describe('Microphone permission', () => {
  it('denied: says why, offers Open settings, deals nothing, and checks again on coming back', async () => {
    (requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue(DENIED);
    (getRecordingPermissionsAsync as jest.Mock).mockResolvedValue(DENIED);
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await startRound(db, { activity: 'listen', topicId: 'neighbours', itemIds: [CONTA.id], startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    expect(await screen.findByText(/^Speak needs the microphone/)).toBeTruthy();
    expect(screen.queryByTestId('speak-card')).toBeNull();
    expect(await savedRound()).toMatchObject({ activity: 'listen' });
    expect(await getMine(db)).toEqual(new Set());

    await act(async () => fireEvent.press(screen.getByText('Open settings')));
    expect(settings).toHaveBeenCalledTimes(1);

    (getRecordingPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
    await testRouter.navigate('/activities');
    await testRouter.navigate('/exercise/speak?topic=shops-services');
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    settings.mockRestore();
  });

  it('a failure to open the settings is shown', async () => {
    (requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue(DENIED);
    (getRecordingPermissionsAsync as jest.Mock).mockResolvedValue(DENIED);
    const settings = jest.spyOn(Linking, 'openSettings').mockRejectedValue(new Error('no settings app'));
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    await act(async () => fireEvent.press(await screen.findByText('Open settings')));
    expect(await screen.findByText("Couldn't open the settings: no settings app")).toBeTruthy();
    settings.mockRestore();
  });

  it('a failure to check permission is shown loudly, with Try again', async () => {
    (requestRecordingPermissionsAsync as jest.Mock).mockRejectedValue(new Error('activity gone'));
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    expect(await screen.findByText("Couldn't check the microphone permission: activity gone")).toBeTruthy();
    expect(screen.queryByTestId('speak-card')).toBeNull();
    (requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
    await act(async () => fireEvent.press(screen.getByText('Try again')));
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
  });
});

describe('Hearing model', () => {
  it('not loaded: shows the model panel loading it by itself and deals nothing until loaded; then the round starts', async () => {
    mockHearing.status = { ...mockHearing.status, loaded: false };
    let finishLoad: () => void = () => {};
    mockHearingModule.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishLoad = () => {
            mockHearing.status = { ...mockHearing.status, loaded: true };
            resolve({ loadMs: 1, rssMb: 1, peakRssMb: 1 });
          };
        }),
    );
    await startRound(db, { activity: 'listen', topicId: 'neighbours', itemIds: [CONTA.id], startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    expect(await screen.findByText('Loading the speech model…')).toBeTruthy();
    expect(screen.queryByTestId('speak-card')).toBeNull();
    expect(await savedRound()).toMatchObject({ activity: 'listen' });

    await act(async () => finishLoad());
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'speak' });
  });

  it('not downloaded: shows the download panel', async () => {
    mockHearing.status = { ...mockHearing.status, ready: false, loaded: false, missing: ['encoder.int8.onnx'] };
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    expect(await screen.findByText('Speak needs the speech model. It is downloaded once and stays on this phone.')).toBeTruthy();
    expect(screen.queryByTestId('speak-card')).toBeNull();
  });
});

describe('No pt-PT voice', () => {
  it('still lets you practise; the second miss shows the answer as text with the No pt-PT voice note', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([]);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(WRONG, 1.2, 'O conta.');
    await card().findByText('Not quite, try again');
    await take(WRONG, 1.2, 'O conta.');
    expect(await card().findByText(displayPt(CONTA))).toBeTruthy();
    expect(card().getByText('No pt-PT voice installed')).toBeTruthy();
    expect(card().queryByText('▶︎ Hear it')).toBeNull();
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();
    await tap('Next');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, heard: 'o conta' }]);
  });
});

describe('Errors', () => {
  it('a dictionary that cannot open is shown and records nothing', async () => {
    (openDictionary as jest.Mock).mockRejectedValue(new Error('Could not open the dictionary (dictionary-x.db): gone'));
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    expect(await card().findByText(/^Couldn't score your take: Could not open the dictionary/)).toBeTruthy();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);
  });
});

describe('Open competitor (Ruling 46)', () => {
  it('transcribes first, then scores the normalised transcript with the candidates in one call', async () => {
    mockHearing.transcript = 'A contra!';
    mockHearing.transcriptScore = -20;
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    expect(await card().findByText('Right')).toBeTruthy();
    expect(mockHearingModule.transcribe).toHaveBeenCalledTimes(1);
    expect(mockHearingModule.score).toHaveBeenCalledTimes(1);
    expect(mockHearingModule.score).toHaveBeenCalledWith(expect.any(String), [...CONTA_CANDIDATES, 'a contra']);
    expect(mockHearingModule.transcribe.mock.invocationCallOrder[0]).toBeLessThan(mockHearingModule.score.mock.invocationCallOrder[0]);
    const logged = log.mock.calls.filter((c) => c[0] === '[dizla] speak').map((c) => c[1]);
    expect(logged).toEqual([expect.objectContaining({
        transcript: 'A contra!',
        transcriptScore: -20,
        openGap: -19.5,
        dissimilarity: expect.closeTo(1 / 7, 5),
        scores: padded(RIGHT, CONTA_CANDIDATES),
        verdict: 'correct',
      }),]);
  });

  it('nothing transcribed (silence): unsure, not scored, nothing recorded, file deleted', async () => {
    mockHearing.transcript = '';
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    expect(await card().findByText("Didn't catch that clearly, try again")).toBeTruthy();
    expect(mockHearingModule.score).not.toHaveBeenCalled();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);
  });

  it('a transcript far better than any candidate: "That didn\'t sound like it", nothing recorded, not a miss', async () => {
    // The closed-set scores are the Pixel's (alone, they call this a clear mistake / correct);
    // the transcript's -9.4 is illustrative, not measured.
    mockHearing.transcript = 'skibbedy bibbedy bibbedy';
    mockHearing.transcriptScore = -9.4;
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take([-36.5, -33.4]);
    expect(await card().findByText("That didn't sound like it, try again")).toBeTruthy();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);
    await take([-33.4, -36.5]);
    expect(await card().findByText("That didn't sound like it, try again")).toBeTruthy();
    mockHearing.transcript = 'o conta';
    await take(WRONG);
    // The first real miss.
    expect(await card().findByText('Not quite, try again')).toBeTruthy();
    expect(card().queryByText(displayPt(CONTA))).toBeNull();
  });

  it('a failed transcribe() is shown, records nothing, and deletes the recording', async () => {
    mockHearing.transcript = new Error('decoder crashed');
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(RIGHT);
    expect(await card().findByText(/^Couldn't score your take: decoder crashed/)).toBeTruthy();
    expect(mockHearingModule.score).not.toHaveBeenCalled();
    expect(attemptCount()).toBe(0);
    expect(mockFiles.size).toBe(0);
  });
});

describe('Fix round 1', () => {
  it('the app going to the background mid-take abandons it: stopped, deleted, nothing scored or saved', async () => {
    // Replaced by hand, not spied: jest-expo's AppState.addEventListener is itself a jest.fn,
    // which mockRestore would leave returning undefined for later tests.
    const handlers: ((s: string) => void)[] = [];
    const original = AppState.addEventListener;
    AppState.addEventListener = ((_type: string, fn: (s: string) => void) => {
      handlers.push(fn);
      return { remove: () => handlers.splice(handlers.indexOf(fn), 1) };
    }) as unknown as typeof AppState.addEventListener;
    try {
      await resumeWith([CONTA.id]);
      await screen.findByText('Shops and services · card 1 of 1');
      await tick();
      await pressIn();
      expect(mockFiles.size).toBe(1);
      await act(async () => handlers.forEach((h) => h('background')));
      expect(mockStream.isStreaming).toBe(false);
      expect(mockFiles.size).toBe(0);
      mockHearing.next = RIGHT;
      await pressOut();
      await tick(0);
      expect(mockHearingModule.score).not.toHaveBeenCalled();
      expect(mockStream.stopFileRecordingAsync).not.toHaveBeenCalled();
      expect(attemptCount()).toBe(0);
      expect(card().queryByText('Right')).toBeNull();
      // A new take works.
      await take(RIGHT);
      expect(await card().findByText('Right')).toBeTruthy();
    } finally {
      AppState.addEventListener = original;
    }
  });

  it('deletes a take left in the cache when Speak opens, even when the mic is denied', async () => {
    mockFiles.add('file:///cache/speak-take.wav');
    (requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue(DENIED);
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    await screen.findByText(/^Speak needs the microphone/);
    expect(mockFiles.size).toBe(0);
  });

  it('deletes a leftover take when the model panel is shown', async () => {
    mockFiles.add('file:///cache/speak-take.wav');
    mockHearing.status = { ...mockHearing.status, loaded: false };
    mockHearingModule.load.mockImplementationOnce(() => new Promise(() => {}));
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    await screen.findByText('Loading the speech model…');
    expect(mockFiles.size).toBe(0);
  });

  it('leaving once the answer is shown keeps the miss (Ruling 44), and resume skips that card', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await tap("I don't know");
    await card().findByText(displayPt(TEN[0]));
    await testRouter.navigate('/activities');
    expect(attempts()).toEqual([{ item_id: TEN[0].id, skill: 'say', correct: 0, heard: null }]);
    await testRouter.navigate('/exercise/speak?topic=shops-services&resume=1');
    expect(await screen.findByText('Shops and services · card 2 of 10')).toBeTruthy();
    expect(attemptCount()).toBe(1);
  });

  it('the miss count starts again on the next card', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await take(WRONG, 1.2, 'O conta.');
    await card().findByText('Not quite, try again');
    await take(RIGHT);
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    await take(WRONG, 1.2, 'O ementa.');
    expect(await card().findByText('Not quite, try again')).toBeTruthy();
    expect(card().queryByText(displayPt(EMENTA))).toBeNull();
  });

  it('the miss count starts again on resume', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    // TEN[0] is a ementa: candidates ['a ementa', 'o ementa'].
    await take(WRONG, 1.2, 'O ementa.');
    await card().findByText('Not quite, try again');
    await testRouter.navigate('/activities');
    await testRouter.navigate('/exercise/speak?topic=shops-services&resume=1');
    await screen.findByText('Shops and services · card 1 of 10');
    expect(card().queryByText('Not quite, try again')).toBeNull();
    await take(WRONG, 1.2, 'O ementa.');
    expect(await card().findByText('Not quite, try again')).toBeTruthy();
    expect(card().queryByText(displayPt(TEN[0]))).toBeNull();
    expect(attemptCount()).toBe(0);
  });

  it('leaving while a take is being scored deletes it and grades nothing', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await take(WRONG, 1.2, 'O conta.');
    await card().findByText('Not quite, try again');
    let finishScore: () => void = () => {};
    mockHearingModule.score.mockImplementationOnce(
      (_uri: string, _cands: string[]) =>
        new Promise((resolve) => {
          finishScore = () => resolve({ scores: WRONG, encodeMs: 1, scoreMs: 1, audioSec: 1, rssMb: 1, peakRssMb: 1 });
        }),
    );
    await tick();
    await pressIn();
    await pressOut();
    await tick(0);
    expect(mockHearingModule.score).toHaveBeenCalledTimes(2);
    await testRouter.navigate('/activities');
    await act(async () => finishScore());
    expect(mockFiles.size).toBe(0);
    expect(attemptCount()).toBe(0);
  });
});

describe('No surprise rounds (final review M3)', () => {
  it("Back onto a Speak round another activity replaced shows Start a new round; the other activity's saved round survives", async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    // An explicit start of Vocab (as from Activities) replaces the saved round.
    await testRouter.navigate('/exercise/vocab?topic=neighbours&go=1');
    await screen.findByText('Neighbours and social · card 1 of 10');
    const vocab = await savedRound();
    expect(vocab).toMatchObject({ activity: 'vocab', topicId: 'neighbours' });

    await act(async () => testRouter.back());
    expect(await screen.findByText(/no Speak round in progress here/)).toBeTruthy();
    expect(screen.getByText('Start a new round')).toBeTruthy();
    expect(screen.queryByTestId('speak-card')).toBeNull();
    expect(await savedRound()).toEqual(vocab);

    await act(async () => fireEvent.press(screen.getByText('Start a new round')));
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'speak', topicId: 'shops-services' });
  });

  it('Back onto a finished Speak round does not deal; an explicit start with the same params does', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/speak?item=a-conta' });
    await screen.findByText('Shops and services · card 1 of 1');
    await tap("I don't know");
    await tap('Next');
    await screen.findByText('Done: 0 of 1 said right');
    await testRouter.navigate('/exercise/listen?topic=neighbours&go=2');
    await screen.findByText('Neighbours and social · card 1 of 10');
    const listen = await savedRound();

    await act(async () => testRouter.back());
    expect(await screen.findByText(/no Speak round in progress here/)).toBeTruthy();
    expect(await savedRound()).toEqual(listen);

    await testRouter.navigate('/exercise/speak?item=a-conta&go=3');
    expect(await screen.findByText('Shops and services · card 1 of 1')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'speak', itemIds: [CONTA.id] });
  });
});

describe('Leftover take at app start (final review M4)', () => {
  it('is deleted when the app starts, before any exercise opens', async () => {
    mockFiles.add('file:///cache/speak-take.wav');
    await renderRouter(routes, { initialUrl: '/activities' });
    await waitFor(() => expect(mockFiles.size).toBe(0));
  });

  it('a delete that fails is logged loudly, not swallowed', async () => {
    mockFiles.add('file:///cache/speak-take.wav');
    const { File } = jest.requireMock('expo-file-system');
    const del = jest.spyOn(File.prototype, 'delete').mockImplementationOnce(() => {
      throw new Error('read-only cache');
    });
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await renderRouter(routes, { initialUrl: '/activities' });
      await waitFor(() =>
        expect(err).toHaveBeenCalledWith(expect.stringMatching(/^\[dizla\] Couldn't delete your recording at app start: .*read-only cache/)),
      );
    } finally {
      del.mockRestore();
      err.mockRestore();
    }
  });
});
