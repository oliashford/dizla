import { act, fireEvent, renderRouter, screen, testRouter, waitFor, within } from 'expo-router/testing-library';
import { Platform } from 'react-native';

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
import SentenceScreen from '../../app/exercise/sentence';
import Backup from '../../app/backup';
import { ITEMS, sentencesFor, type Sentence } from '../content/packs';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { openDictionary } from '../db/dictionary';
import { getKv, getMine, getStates, initLearner, KV_ROUND, markMet, openLearner, saveGrade } from '../db/learner';
import { OTHER_NOTE, UNSURE_NOTE } from '../hearing/take';
import { pickSentence, type Step } from '../learn/ladder';
import { ptOptions } from '../learn/meaningOptions';
import { squash } from '../learn/open';
import { firstWordHint } from '../learn/sayTake';
import { sentenceCandidates, words, type SlotCandidate } from '../learn/sentenceCandidates';
import type { Item } from '../learn/types';
import VERB_FORMS from '../learn/__fixtures__/verb-forms.json';
import NOUN_GENDERS from '../learn/__fixtures__/noun-genders.json';
import { startRound, type Round } from '../state/round';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';
import type { ModelStatus } from '../../modules/voice-lab/src/HearingModule';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn(), importDatabaseFromAssetAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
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

const mockMic = { duration: 1.5, uri: null as string | null };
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
jest.mock('expo-audio', () => ({
  useAudioStream: jest.fn(() => ({ stream: mockStream, isStreaming: false })),
  requestRecordingPermissionsAsync: jest.fn(),
  getRecordingPermissionsAsync: jest.fn(),
  setAudioModeAsync: jest.fn(async () => {}),
}));

/**
 * The hearing model. transcribe() hears `said`; score() fits the text equal to `said` (squashed)
 * at -2 and every other at -30, one token per word; the target's words score -1, except those at
 * `weak` (-9).
 */
const mockHearing = {
  status: { dir: '/m', missing: [], ready: true, loaded: true, totalBytes: 1 } as ModelStatus,
  said: '',
  weak: [] as number[],
  /** Whether the take's file existed when it was scored. */
  scoredExisting: [] as boolean[],
  scored: [] as string[][],
};
const mockHearingModule = {
  modelStatus: jest.fn(async () => ({ ...mockHearing.status })),
  downloadModel: jest.fn(async () => {}),
  load: jest.fn(async () => ({ loadMs: 1, rssMb: 1, peakRssMb: 1 })),
  transcribe: jest.fn(async () => ({ text: mockHearing.said, decodeMs: 1, audioSec: 1, rssMb: 1, peakRssMb: 1 })),
  score: jest.fn(async (uri: string, texts: string[]) => {
    mockHearing.scoredExisting.push(mockFiles.has(uri));
    mockHearing.scored.push(texts);
    const n = (t: string) => t.split(/\s+/).filter(Boolean).length;
    return {
      scores: texts.map((t) => (squash(t) === squash(mockHearing.said) ? -2 : -30)),
      tokens: texts.map((t) => Math.max(1, n(t))),
      targetWords: texts[0]
        .split(/\s+/)
        .filter(Boolean)
        .map((text, i) => ({ text, score: mockHearing.weak.includes(i) ? -9 : -1 })),
      encodeMs: 1,
      scoreMs: 7,
      audioSec: 1,
      rssMb: 1,
      peakRssMb: 1,
    };
  }),
  addListener: jest.fn(() => ({ remove: () => {} })),
};
const mockHearingCall = jest.fn(() => mockHearingModule);
jest.mock('../../modules/voice-lab/src/HearingModule', () => ({
  ...jest.requireActual('../../modules/voice-lab/src/HearingModule'),
  hearing: () => mockHearingCall(),
}));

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
  'exercise/sentence': SentenceScreen,
  backup: Backup,
};

const PT_VOICE = { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false };

const byId = (id: string) => {
  const item = ITEMS.find((i) => i.id === id);
  if (item === undefined) throw new Error(`no pack item ${id}`);
  return item;
};
const CONTA = byId('a-conta');
const FRAME = byId('queria-se-faz-favor');
const TER = byId('ter');
const ALL = new Set(ITEMS.map((i) => i.id));
const NO_LEX = { verbForms: () => [], adjForms: () => [] };
const JAN = (day: number) => new Date(2026, 0, day, 12).getTime();
const STARTED = new Date(2026, 5, 1).getTime();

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
const realOS = Platform.OS;

beforeEach(async () => {
  Platform.OS = 'android';
  mockListeners.length = 0;
  mockFiles.clear();
  mockMic.duration = 1.5;
  mockMic.uri = null;
  mockStream.isStreaming = false;
  mockHearing.said = '';
  mockHearing.weak = [];
  mockHearing.scoredExisting = [];
  mockHearing.scored = [];
  db = nodeDb();
  await initLearner(db);
  jest.clearAllMocks();
  (openLearner as jest.Mock).mockResolvedValue(db);
  (openDictionary as jest.Mock).mockResolvedValue(dictionary());
  (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([PT_VOICE]);
  const audio = jest.requireMock('expo-audio');
  (audio.requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
  (audio.getRecordingPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  Platform.OS = realOS;
  log.mockRestore();
});

const card = () => within(screen.getByTestId('sentence-card'));

async function tick(ms = 1000) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function tap(text: string) {
  await tick();
  await act(async () => fireEvent.press(await screen.findByText(text)));
}

/** One take on the hold button labelled `label`: the learner says `said`. */
async function say(label: string, said: string) {
  mockHearing.said = said;
  await tick();
  const button = await screen.findByLabelText(label);
  await act(async () => fireEvent(button, 'pressIn'));
  await act(async () => fireEvent(screen.getByLabelText(label), 'pressOut'));
  await tick(0);
  await tick(0);
}

const attempts = () =>
  db.raw.prepare('SELECT item_id, skill, correct, helped, heard, step, sentence_id FROM attempt WHERE at >= ? ORDER BY id').all(STARTED);

/** Saves a Say sentences round over `ids` and opens it with Continue. */
async function resumeWith(ids: string[], topicId = 'shops-services') {
  const round: Round = { activity: 'say-sentences', topicId, itemIds: ids, startedAt: STARTED };
  await startRound(db, round);
  await renderRouter(routes, { initialUrl: `/exercise/sentence?skill=say&topic=${topicId}&resume=1` });
}

/** `n` correct say answers before the round, one per January day, and every item met (so sentences are ranked by band and order). */
async function seedCorrect(id: string, n: number, step: Step = 1) {
  for (let d = 1; d <= n; d++) {
    await saveGrade(db, id, 'say', { level: 1, due: JAN(d) + 1 }, { at: JAN(d), correct: true, step: step === 0 ? 1 : step });
  }
  for (const i of ITEMS) await markMet(db, i.id, JAN(1));
}

/** The first candidate that changes a word (not a dropped one). */
const swapOf = (cands: SlotCandidate[]) => {
  const c = cands.find((x) => x.kind !== 'dropped');
  if (c === undefined) throw new Error('the test needs a swap candidate');
  return c;
};
const slotWord = (c: SlotCandidate) => words(c.text)[c.slot].replace(/[^\p{L}-]/gu, '');

describe('Say sentences: gates', () => {
  it('on iOS shows the not-available message, and nothing is dealt', async () => {
    Platform.OS = 'ios';
    await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=say&topic=shops-services' });
    expect(await screen.findByText('Say sentences needs the speech recogniser, which runs on Android only in this version of dizla.')).toBeTruthy();
    expect(screen.queryByText('Say it after me')).toBeNull();
    expect(mockHearingModule.modelStatus).not.toHaveBeenCalled();
  });
});

describe('Say sentences: a topic with no sentences', () => {
  it('Neighbours shows "No sentences for this topic yet" at once: no mic request, no hearing(), no model check', async () => {
    const audio = jest.requireMock('expo-audio');
    await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=say&topic=neighbours' });
    expect(await screen.findByText('No sentences for this topic yet')).toBeTruthy();
    await tick();
    expect(audio.requestRecordingPermissionsAsync).not.toHaveBeenCalled();
    expect(audio.getRecordingPermissionsAsync).not.toHaveBeenCalled();
    expect(mockHearingCall).not.toHaveBeenCalled();
    expect(mockHearingModule.modelStatus).not.toHaveBeenCalled();
    expect(await getKv(db, KV_ROUND)).toBeNull();
  });
});

describe('Say sentences: Meet', () => {
  it('a new item shows Meet with "Say it after me": the take is scored and shown, never saved', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 0, await getMine(db), null)!;
    expect(await card().findByText('Meet')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    await say('Say it after me', sentence.pt);
    expect(await card().findByText('You said it right')).toBeTruthy();
    expect(mockHearing.scored[0][0]).toBe(sentence.pt);
    expect(mockHearing.scoredExisting).toEqual([true]);
    expect(mockFiles.size).toBe(0);
    expect(attempts()).toEqual([]);
    await tap('Continue');
    expect(await card().findByText('Which is how you say it?')).toBeTruthy();
    expect(attempts()).toEqual([]);
  });
});

describe('Say sentences: step 1 (options)', () => {
  it('English shown, 4 Portuguese options; a right pick saves correct, step 1; "Now say it" scores a take that is not saved', async () => {
    await seedCorrect(CONTA.id, 1);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 1, await getMine(db), null)!;
    expect(await card().findByText(sentence.en)).toBeTruthy();
    const options = ptOptions(sentence, CONTA, 'shops-services');
    expect(options).toHaveLength(4);
    for (const pt of options) expect(card().getByRole('button', { name: pt })).toBeTruthy();

    await tap(sentence.pt);
    expect(card().getByText('Right')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 1, helped: 0, heard: sentence.pt, step: 1, sentence_id: sentence.id }]);

    const wrong = swapOf(sentenceCandidates(sentence, CONTA, NO_LEX));
    await say('Now say it', wrong.text);
    expect(await card().findByText(`You said "${slotWord(wrong)}" here`)).toBeTruthy();
    await say('Now say it', sentence.pt);
    expect(await card().findByText('You said it right')).toBeTruthy();
    expect(attempts()).toHaveLength(1);
    await tap('Next');
    expect(await screen.findByText(/Done: 1 of 1/)).toBeTruthy();
  });

  it('a wrong pick shows the first-word hint and one more try; right then is helped', async () => {
    await seedCorrect(CONTA.id, 1);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 1, await getMine(db), null)!;
    const other = ptOptions(sentence, CONTA, 'shops-services').find((pt) => pt !== sentence.pt)!;
    await card().findByText(sentence.en);
    await tap(other);
    expect(card().getByText(`Not that one. ${firstWordHint(sentence.pt)} One more try.`)).toBeTruthy();
    expect(attempts()).toEqual([]);
    await tap(sentence.pt);
    expect(card().getByText('Right, with a hint')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, helped: 1, heard: sentence.pt, step: 1, sentence_id: sentence.id }]);
  });
});

describe('Say sentences: step 2 (say it from the English)', () => {
  async function atStep2(item: Item = CONTA, topicId = 'shops-services'): Promise<Sentence> {
    await seedCorrect(item.id, 2);
    await resumeWith([item.id], topicId);
    await screen.findByText(/card 1 of 1/);
    const sentence = pickSentence(item, 2, await getMine(db), null)!;
    expect(await card().findByText(sentence.en)).toBeTruthy();
    expect(card().queryByLabelText(sentence.pt)).toBeNull();
    return sentence;
  }

  it('a correct take saves correct, step 2, and shows the sentence', async () => {
    const sentence = await atStep2();
    await say('Hold to say it', sentence.pt);
    expect(await card().findByText('Right')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 1, helped: 0, heard: sentence.pt, step: 2, sentence_id: sentence.id }]);
    expect(mockFiles.size).toBe(0);
  });

  it('a mistake highlights the slot word with a retry and the first-word hint; right on the retry is helped', async () => {
    const sentence = await atStep2();
    const wrong = swapOf(sentenceCandidates(sentence, CONTA, NO_LEX));
    await say('Hold to say it', wrong.text);
    expect(await card().findByText(`You said "${slotWord(wrong)}" here`)).toBeTruthy();
    expect(card().getByText(firstWordHint(sentence.pt))).toBeTruthy();
    expect(attempts()).toEqual([]);
    await say('Hold to say it', sentence.pt);
    expect(await card().findByText('Right, with a hint')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, helped: 1, heard: sentence.pt, step: 2, sentence_id: sentence.id }]);
  });

  it('a mistake twice is wrong: the variant heard is saved as the last mistake, and the sentence is shown', async () => {
    const sentence = await atStep2();
    const wrong = swapOf(sentenceCandidates(sentence, CONTA, NO_LEX));
    await say('Hold to say it', wrong.text);
    await say('Hold to say it', wrong.text);
    expect(await card().findByText('Not quite')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, helped: 0, heard: wrong.text, step: 2, sentence_id: sentence.id }]);
    expect((await getStates(db)).get(CONTA.id)?.say?.lastWrong).toBe(wrong.text);
  });

  it('unsure or other: the existing notes, nothing saved, and the learner may try again', async () => {
    const sentence = await atStep2();
    await say('Hold to say it', '');
    expect(await card().findByText(UNSURE_NOTE)).toBeTruthy();
    await say('Hold to say it', 'Bom dia, tudo bem com o senhor?');
    expect(await card().findByText(OTHER_NOTE)).toBeTruthy();
    expect(attempts()).toEqual([]);
    await say('Hold to say it', sentence.pt);
    expect(await card().findByText('Right')).toBeTruthy();
  });

  it('weak words on a correct take are listed, never as a mistake, and nothing is saved for them', async () => {
    const sentence = await atStep2();
    mockHearing.weak = [1];
    await say('Hold to say it', sentence.pt);
    expect(await card().findByText('Right')).toBeTruthy();
    expect(card().getByText("These words didn't come through clearly")).toBeTruthy();
    expect(card().getByText(words(sentence.pt)[1].replace(/[^\p{L}\p{N}-]/gu, ''))).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 1, helped: 0, heard: sentence.pt, step: 2, sentence_id: sentence.id }]);
  });

  it("I don't know shows the sentence and saves wrong with nothing heard", async () => {
    const sentence = await atStep2();
    await tap("I don't know");
    expect(await card().findByText('Not quite')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, helped: 0, heard: null, step: 2, sentence_id: sentence.id }]);    // P19: graded wrong (level 0), with no last mistake, and Next moves on.
    const say = (await getStates(db)).get(CONTA.id)?.say;
    expect(say?.level).toBe(0);
    expect(say?.lastWrong).toBeUndefined();
    expect(card().queryByLabelText('Hold to say it')).toBeNull();
    await tap('Next');
    expect(await screen.findByText(/Done: 0 of 1/)).toBeTruthy();
  });

  it('pronoun tolerance: adding the matching subject pronoun is right', async () => {
    const sentence = await atStep2(TER, 'core-verbs');
    expect(sentence.pt).toBe('Tenho uma pergunta.');
    await say('Hold to say it', 'Eu tenho uma pergunta.');
    expect(await card().findByText('Right')).toBeTruthy();
    expect(mockHearing.scored[0].slice(0, 2)).toEqual(['Tenho uma pergunta.', 'Eu tenho uma pergunta.']);
    expect(attempts()).toEqual([{ item_id: TER.id, skill: 'say', correct: 1, helped: 0, heard: 'Eu tenho uma pergunta.', step: 2, sentence_id: sentence.id }]);
  });

  it('logs [dizla] speak-sentence with scores, tokens, margin, verdict and scoreMs', async () => {
    const sentence = await atStep2();
    await say('Hold to say it', sentence.pt);
    await card().findByText('Right');
    const line = log.mock.calls.find((c) => c[0] === '[dizla] speak-sentence');
    expect(line).toBeTruthy();
    expect(line![1]).toEqual(
      expect.objectContaining({
        target: sentence.pt,
        candidates: expect.any(Array),
        scores: expect.any(Array),
        tokens: expect.any(Array),
        margin: 28,
        verdict: 'correct',
        scoreMs: 7,
      }),
    );
  });
});

describe('Say sentences: credit', () => {
  it('a mistake inside another item the sentence teaches saves a say miss for that item too, with the variant heard', async () => {
    await seedCorrect(FRAME.id, 2);
    await resumeWith([FRAME.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(FRAME, 2, await getMine(db), null)!;
    expect(sentence.pt).toBe('Queria a conta, se faz favor.');
    const wrong = 'Queria o conta, se faz favor.';
    await card().findByText(sentence.en);
    await say('Hold to say it', wrong);
    expect(await card().findByText('You said "o" here')).toBeTruthy();
    // P22: a credit is saved with no step (it answers no card of the round), with the sentence heard.
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'say', correct: 0, helped: 0, heard: wrong, step: null, sentence_id: sentence.id }]);
    // The same item is credited once per card.
    await say('Hold to say it', wrong);
    expect(await card().findByText('Not quite')).toBeTruthy();
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'say', correct: 0, helped: 0, heard: wrong, step: null, sentence_id: sentence.id },
      { item_id: FRAME.id, skill: 'say', correct: 0, helped: 0, heard: wrong, step: 2, sentence_id: sentence.id },
    ]);
  });

  it('I1: when the credited item is a later card of the round, its card is graded from the state the credit produced', async () => {
    await seedCorrect(FRAME.id, 2);
    await resumeWith([FRAME.id, CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    const wrong = 'Queria o conta, se faz favor.';
    await card().findByText("I'd like the bill, please.");
    await say('Hold to say it', wrong);
    await card().findByText('You said "o" here');
    const credit = (await getStates(db)).get(CONTA.id)?.say;
    expect(credit?.level).toBe(0);
    await tap("I don't know");
    await tap('Next');

    // Card 2: a say history now (the credit), so options, not Meet.
    await screen.findByText('Shops and services · card 2 of 2');
    const conta = pickSentence(CONTA, 1, await getMine(db), null)!;
    expect(await card().findByText('Which is how you say it?')).toBeTruthy();
    await tap(conta.pt);
    await card().findByText('Right');
    // Graded from the credit's state (level 0, due tomorrow; Ruling 35: no rise before due), not from no state (level 1).
    expect((await getStates(db)).get(CONTA.id)?.say).toEqual({ level: 0, due: credit!.due });
  });

  it('P22: a credit for a later card does not answer it: leave and Continue, that card is still there and the round is kept', async () => {
    await seedCorrect(FRAME.id, 2);
    await resumeWith([FRAME.id, CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await card().findByText("I'd like the bill, please.");
    await say('Hold to say it', 'Queria o conta, se faz favor.');
    await card().findByText('You said "o" here');
    await tap("I don't know");
    await waitFor(() => expect(attempts()).toHaveLength(2));
    expect(attempts().map((a) => [a.item_id, a.step])).toEqual([
      [CONTA.id, null],
      [FRAME.id, 2],
    ]);
    await testRouter.navigate('/activities');
    await testRouter.navigate('/exercise/sentence?skill=say&topic=shops-services&resume=1');
    expect(await screen.findByText('Shops and services · card 2 of 2')).toBeTruthy();
    expect(await getKv(db, KV_ROUND)).not.toBeNull();
  });

  it('P22: a credit for an earlier card already answered right leaves the Done tally as it was', async () => {
    await seedCorrect(CONTA.id, 1);
    await seedCorrect(FRAME.id, 2);
    await resumeWith([CONTA.id, FRAME.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    const conta = pickSentence(CONTA, 1, await getMine(db), null)!;
    await card().findByText(conta.en);
    await tap(conta.pt);
    await card().findByText('Right');
    await tap('Next');

    // Card 2's mistake credits card 1's item (a wrong, NULL-step attempt after card 1's right one).
    await screen.findByText('Shops and services · card 2 of 2');
    await card().findByText("I'd like the bill, please.");
    await say('Hold to say it', 'Queria o conta, se faz favor.');
    await card().findByText('You said "o" here');
    await tap("I don't know");
    await waitFor(() => expect(attempts()).toHaveLength(3));
    expect(attempts().map((a) => [a.item_id, a.correct, a.step])).toEqual([
      [CONTA.id, 1, 1],
      [CONTA.id, 0, null],
      [FRAME.id, 0, 2],
    ]);
    await tap('Next');
    expect(await screen.findByText(/Done: 1 of 2/)).toBeTruthy();
  });

  it('P20: a mistake inside a taught item that is not met yet credits nothing', async () => {
    for (let d = 1; d <= 2; d++) await saveGrade(db, FRAME.id, 'say', { level: 1, due: JAN(d) + 1 }, { at: JAN(d), correct: true, step: 1 });
    await markMet(db, FRAME.id, JAN(1));
    await resumeWith([FRAME.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(FRAME, 2, await getMine(db), null)!;
    expect(sentence.pt).toBe('Queria a conta, se faz favor.');
    await card().findByText(sentence.en);
    await say('Hold to say it', 'Queria o conta, se faz favor.');
    await card().findByText('You said "o" here');
    await tick(0);
    expect(attempts()).toEqual([]);
    expect((await getStates(db)).get(CONTA.id)).toBeUndefined();
  });

  it('P21: a failed credit save is shown, and cleared when the card changes', async () => {
    await seedCorrect(FRAME.id, 2);
    await resumeWith([FRAME.id, CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    const learner = jest.requireMock('../db/learner') as { saveGrade: (...a: unknown[]) => Promise<number> };
    const spy = jest.spyOn(learner, 'saveGrade').mockRejectedValueOnce(new Error('disk full'));
    await card().findByText("I'd like the bill, please.");
    await say('Hold to say it', 'Queria o conta, se faz favor.');
    expect(await card().findByText(/Couldn't save the miss for a-conta/)).toBeTruthy();
    spy.mockRestore();
    await tap("I don't know");
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    expect(screen.queryByText(/Couldn't save the miss/)).toBeNull();
  });
});

describe('Say sentences: step 3 (change it)', () => {
  /**
   * P18: an item with a short change sentence and a long sentence, whose normal step-3 pick is the
   * long one (so Say must prefer the change); and an item with no change sentence at all.
   */
  const withChange = ITEMS.map((i) => ({ i, all: sentencesFor(i.id) }))
    .filter(({ all }) => all.some((x) => x.change !== undefined && x.band === 'short') && all.some((x) => x.band === 'long'))
    .map(({ i, all }) => ({ i, s: all.find((x) => x.change !== undefined)! }))
    .find(({ i }) => pickSentence(i, 3, ALL, null)?.change === undefined)!;
  const withoutChange = ITEMS.map((i) => ({ i, s: pickSentence(i, 3, ALL, null) })).find(
    (x) => x.s !== null && sentencesFor(x.i.id).every((y) => y.change === undefined),
  )!;

  async function atStep3(item: Item) {
    for (let d = 1; d <= 2; d++) {
      for (const k of [0, 1]) {
        await saveGrade(db, item.id, 'say', { level: 1, due: JAN(d) + 1 }, { at: JAN(d) + k, correct: true, step: 2 });
      }
    }
    for (const i of ITEMS) await markMet(db, i.id, JAN(1));
    await resumeWith([item.id], item.topicIds[0]);
    await screen.findByText(/card 1 of 1/);
  }

  it('P18: the normal step-3 pick would be a long sentence without a change', () => {
    expect(withChange).toBeTruthy();
    expect(pickSentence(withChange.i, 3, ALL, null)?.band).toBe('long');
    expect(withChange.s.band).toBe('short');
  });

  it('the carrying sentence with a change: shown with its cue and "Say it changed"; the target is change.pt, saved with the carrying id', async () => {
    const { i: item, s } = withChange;
    const sentence = s!;
    const change = sentence.change!;
    await atStep3(item);
    expect(await card().findByText('Say it changed')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    expect(card().getByText(change.cue)).toBeTruthy();
    await say('Hold to say it', change.pt);
    expect(await card().findByText('Right')).toBeTruthy();
    expect(card().getByLabelText(change.pt)).toBeTruthy();
    expect(mockHearing.scored[0][0]).toBe(change.pt);
    expect(attempts()).toEqual([{ item_id: item.id, skill: 'say', correct: 1, helped: 0, heard: change.pt, step: 3, sentence_id: sentence.id }]);
  });

  it("I don't know at step 3 (change it) shows the changed sentence and grades the card wrong", async () => {
    const { i: item, s } = withChange;
    const sentence = s!;
    await atStep3(item);
    await card().findByText('Say it changed');
    await tap("I don't know");
    expect(await card().findByText('Not quite')).toBeTruthy();
    expect(card().getByLabelText(sentence.change!.pt)).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: item.id, skill: 'say', correct: 0, helped: 0, heard: null, step: 3, sentence_id: sentence.id }]);
    expect((await getStates(db)).get(item.id)?.say?.level).toBe(0);
  });

  it('no change: step 2 behaviour with the step-3 sentence', async () => {
    const { i: item, s } = withoutChange;
    const sentence = s!;
    await atStep3(item);
    expect(await card().findByText(sentence.en)).toBeTruthy();
    expect(card().queryByText('Say it changed')).toBeNull();
    await say('Hold to say it', sentence.pt);
    expect(await card().findByText('Right')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: item.id, skill: 'say', correct: 1, helped: 0, heard: sentence.pt, step: 3, sentence_id: sentence.id }]);
  });
});
