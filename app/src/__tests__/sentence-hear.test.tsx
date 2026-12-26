import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';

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
import { ITEMS, SENTENCES, sentencesFor } from '../content/packs';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { getKv, getMine, getStates, initLearner, KV_ROUND, markMet, openLearner, saveGrade } from '../db/learner';
import { dictationHint, markDictation } from '../learn/dictation';
import { pickSentence } from '../learn/ladder';
import { meaningOptions } from '../learn/meaningOptions';
import { startRound, type Round } from '../state/round';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
jest.mock('expo-audio', () => ({
  useAudioStream: jest.fn(),
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false, status: 'denied', expires: 'never' })),
  getRecordingPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false, status: 'denied', expires: 'never' })),
  setAudioModeAsync: jest.fn(async () => {}),
}));
/** The engine as a fake: speech finishes as soon as it starts. */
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
const EMENTA = byId('a-ementa');
const NO_SENTENCE = ITEMS.find((i) => sentencesFor(i.id).length === 0);
const DICTATION = 'What you hear, in Portuguese';
/** Well before any round in these tests. */
const JAN = (day: number) => new Date(2026, 0, day, 12).getTime();
const STARTED = new Date(2026, 5, 1).getTime();

let db: ReturnType<typeof nodeDb>;

beforeEach(async () => {
  mockListeners.length = 0;
  db = nodeDb();
  await initLearner(db);
  jest.clearAllMocks();
  (openLearner as jest.Mock).mockResolvedValue(db);
  (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([PT_VOICE]);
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

async function type(text: string) {
  await act(async () => fireEvent.changeText(card().getByLabelText(DICTATION), text));
}

async function savedRound() {
  const json = await getKv(db, KV_ROUND);
  return json === null ? null : JSON.parse(json);
}

const attempts = () =>
  db.raw.prepare('SELECT item_id, skill, correct, helped, heard, step, sentence_id FROM attempt WHERE at >= ? ORDER BY id').all(STARTED);

/** Saves a Hear sentences round over `ids` and opens it with Continue. */
async function resumeWith(ids: string[]) {
  const round: Round = { activity: 'hear-sentences', topicId: 'shops-services', itemIds: ids, startedAt: STARTED };
  await startRound(db, round);
  await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=hear&topic=shops-services&resume=1' });
}

/** `n` correct hear answers before the round (step 1, or 2 when `recall`), one per January day. */
async function seedCorrect(id: string, n: number, opts: { step?: 1 | 2; sentenceId?: string } = {}) {
  for (let d = 1; d <= n; d++) {
    await saveGrade(db, id, 'hear', { level: 1, due: JAN(d) + 1 }, { at: JAN(d), correct: true, step: opts.step ?? 1, sentenceId: opts.sentenceId });
  }
  await markMet(db, id, JAN(1));
}

describe('Hear sentences: a topic with no sentences', () => {
  it('Neighbours shows "No sentences for this topic yet" at once, without checking for the pt-PT voice', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=hear&topic=neighbours' });
    expect(await screen.findByText('No sentences for this topic yet')).toBeTruthy();
    await tick();
    expect(VoiceLab.getVoiceDetails).not.toHaveBeenCalled();
    expect(await savedRound()).toBeNull();
  });
});

describe('Hear sentences: dealing', () => {
  it('deals only items with a sentence, saved as a hear-sentences round; Activities lists it', async () => {
    await renderRouter(routes, { initialUrl: '/activities' });
    await act(async () => fireEvent.press(await screen.findByText('Hear sentences')));
    expect(await screen.findByText(/· card 1 of/)).toBeTruthy();
    const round = await savedRound();
    expect(round.activity).toBe('hear-sentences');
    expect(round.itemIds.length).toBeGreaterThan(0);
    expect(round.itemIds.every((id: string) => sentencesFor(id).length > 0)).toBe(true);
  });

  it('a topic with nothing to practise says so with the word screens’ message', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=hear&topic=nope' });
    expect(await screen.findByText('No topic "nope" in this version of dizla.')).toBeTruthy();
  });
});

describe('Hear sentences: step 1 (options)', () => {
  it('a new item shows Meet (nothing saved), then 4 meanings; the right one saves correct with step 1', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 0, await getMine(db), null)!;

    // Meet: the sentence, its English, ▶︎ normal and slow, Continue.
    expect(await card().findByText('Meet')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    expect(card().getByText(sentence.en)).toBeTruthy();
    expect(card().getByLabelText('Hear it')).toBeTruthy();
    expect(card().getByLabelText('Hear it slowly')).toBeTruthy();
    await tap('Continue');
    expect(attempts()).toEqual([]);

    // Step 1: the text hidden, four meanings.
    const options = meaningOptions(sentence, CONTA, 'shops-services');
    expect(options).toHaveLength(4);
    expect(options).toContain(sentence.en);
    for (const en of options) expect(card().getByRole('button', { name: en })).toBeTruthy();
    expect(card().queryByLabelText(sentence.pt)).toBeNull();
    // The 3 others come from sentences of the topic that don't teach the item.
    const others = options.filter((en) => en !== sentence.en);
    for (const en of others) {
      expect(SENTENCES.some((s) => s.en === en && s.topicId === 'shops-services' && !s.teaches.includes(CONTA.id))).toBe(true);
    }

    await tap(sentence.en);
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 1, helped: 0, heard: sentence.en, step: 1, sentence_id: sentence.id },
    ]);
    expect(card().getByText('Right')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    await tap('Next');
    expect(await screen.findByText('Done: 1 of 1 understood')).toBeTruthy();
  });

  it('a wrong pick shows the hint and allows one more: right then is helped; wrong twice is wrong, with the answer shown', async () => {
    await seedCorrect(CONTA.id, 1);
    await seedCorrect(EMENTA.id, 1);
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    const mine = await getMine(db);

    const conta = pickSentence(CONTA, 1, mine, null)!;
    const contaWrong = meaningOptions(conta, CONTA, 'shops-services').filter((en) => en !== conta.en);
    await tap(contaWrong[0]);
    expect(attempts()).toEqual([]);
    expect(card().getByText('Not that one. Here it is written down: one more try.')).toBeTruthy();
    expect(card().getByLabelText(conta.pt)).toBeTruthy();
    await tap(conta.en);
    expect(card().getByText('Right, with a hint')).toBeTruthy();
    await tap('Next');

    await screen.findByText('Shops and services · card 2 of 2');
    const ementa = pickSentence(EMENTA, 1, mine, null)!;
    const ementaWrong = meaningOptions(ementa, EMENTA, 'shops-services').filter((en) => en !== ementa.en);
    await tap(ementaWrong[0]);
    await tap(ementaWrong[1]);
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(card().getByText(ementa.en)).toBeTruthy();
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 0, helped: 1, heard: conta.en, step: 1, sentence_id: conta.id },
      { item_id: EMENTA.id, skill: 'hear', correct: 0, helped: 0, heard: ementaWrong[1], step: 1, sentence_id: ementa.id },
    ]);
    expect((await getStates(db)).get(EMENTA.id)?.hear?.lastWrong).toBe(ementaWrong[1]);
  });
});

describe('Hear sentences: step 2 (dictation)', () => {
  it('an item with 2 correct gets a dictation box; wrong once shows the hint and a retry; right then is helped, step 2', async () => {
    await seedCorrect(CONTA.id, 2);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 2, await getMine(db), null)!;
    expect(await card().findByLabelText(DICTATION)).toBeTruthy();
    expect(card().queryByLabelText(sentence.pt)).toBeNull();

    await type('xyz abc');
    await tap('Check');
    expect(attempts()).toEqual([]);
    expect(card().getByText(`Hint: ${dictationHint(markDictation(sentence.pt, 'xyz abc'))}`)).toBeTruthy();

    await type(sentence.pt);
    await tap('Check');
    expect(card().getByText('Right, with a hint')).toBeTruthy();
    expect(card().getByText(sentence.en)).toBeTruthy();
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 0, helped: 1, heard: sentence.pt, step: 2, sentence_id: sentence.id },
    ]);
  });

  it('typed without accents, capitals or punctuation is right, each word marked, typos with the spelling shown', async () => {
    await seedCorrect(CONTA.id, 2);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 2, await getMine(db), null)!;
    const sloppy = sentence.pt.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\s-]/gu, '').toLowerCase();
    await card().findByLabelText(DICTATION);
    await type(sloppy);
    await tap('Check');
    expect(card().getByText('Right')).toBeTruthy();
    const marked = markDictation(sentence.pt, sloppy);
    for (const w of marked.words) {
      expect(card().getByLabelText(w.status === 'typo' ? `${w.said}: right word, spelt ${w.said}, you typed ${w.typed}` : `${w.said}: right`)).toBeTruthy();
    }
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, helped: 0, heard: sloppy, step: 2, sentence_id: sentence.id }]);
  });

  it('an extra-only miss: the hint names the extra without giving the sentence away; the result shows it struck, in place', async () => {
    await seedCorrect(CONTA.id, 2);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 2, await getMine(db), null)!;
    const words = sentence.pt.replace(/[?.!,]/g, '').split(' ');
    const padded = [...words.slice(0, 1), 'muito', ...words.slice(1)].join(' ');
    await card().findByLabelText(DICTATION);
    await type(padded);
    await tap('Check');
    const hint = card().getByText(/^Hint: /).props.children as string;
    expect(hint).toBe('Hint: Not in the sentence: muito');
    expect(hint).not.toContain(words.slice(1).join(' '));
    expect(attempts()).toEqual([]);

    await type(padded);
    await tap('Check');
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(card().getByLabelText('muito: not in the sentence')).toBeTruthy();
  });

  it('wrong twice: the answer is shown, graded wrong', async () => {
    await seedCorrect(CONTA.id, 2);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 2, await getMine(db), null)!;
    await card().findByLabelText(DICTATION);
    await type('xyz');
    await tap('Check');
    await type('xyz abc');
    await tap('Check');
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(card().getByText(sentence.en)).toBeTruthy();
    const marked = markDictation(sentence.pt, 'xyz abc');
    for (const w of marked.words) {
      const label = w.status === 'missing' ? `${w.said}: missing` : w.status === 'wrong' ? `${w.said}: wrong, you typed ${w.typed}` : `${w.said}: right`;
      expect(card().getByLabelText(label)).toBeTruthy();
    }
    expect(marked.words.some((w) => w.status === 'missing')).toBe(true);
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 0, helped: 0, heard: 'xyz abc', step: 2, sentence_id: sentence.id }]);
  });
});

describe('Hear sentences: step 3 (use)', () => {
  it('after 2 recall days a long sentence is dictated, saved with step 3', async () => {
    await seedCorrect(CONTA.id, 2, { step: 2 });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 3, await getMine(db), null)!;
    expect(sentence.band).toBe('long');
    await card().findByLabelText(DICTATION);
    await type(sentence.pt);
    await tap('Check');
    expect(card().getByText('Right')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, helped: 0, heard: sentence.pt, step: 3, sentence_id: sentence.id }]);
  });
});

describe('Hear sentences: resume (Review Focus 5)', () => {
  it('an item whose last sentence is gone gets another sentence', async () => {
    await seedCorrect(CONTA.id, 2, { sentenceId: 's-gone-from-this-version' });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 2, await getMine(db), 's-gone-from-this-version')!;
    await card().findByLabelText(DICTATION);
    await type(sentence.pt);
    await tap('Check');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, helped: 0, heard: sentence.pt, step: 2, sentence_id: sentence.id }]);
  });

  it('an item with no sentence is skipped with the existing note', async () => {
    if (NO_SENTENCE === undefined) throw new Error('the test needs an item with no sentence');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await resumeWith([NO_SENTENCE.id, CONTA.id]);
    expect(await screen.findByText('Shops and services · card 1 of 1')).toBeTruthy();
    expect(screen.getByText(`1 card of the saved round is not in this version of dizla: ${NO_SENTENCE.id}. They are skipped.`)).toBeTruthy();
    expect(await card().findByText('Meet')).toBeTruthy();
    warn.mockRestore();
  });
});

describe('Sentence routes', () => {
  it('skill=say on iOS (the jest platform) shows the not-available message and deals nothing (Say: sentence-say.test)', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=say&topic=shops-services' });
    expect(await screen.findByText('Say sentences needs the speech recogniser, which runs on Android only in this version of dizla.')).toBeTruthy();
    expect(await getKv(db, KV_ROUND)).toBeNull();
  });

  it('an unknown skill says so', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=juggle&topic=shops-services' });
    expect(await screen.findByText('No sentence activity for "juggle" in this version of dizla.')).toBeTruthy();
  });
});

it('waits for the audio: options are off until the sentence has played once', async () => {
  (VoiceLab.speakSsml as jest.Mock).mockImplementation(async () => {});
  await seedCorrect(CONTA.id, 1);
  await resumeWith([CONTA.id]);
  await screen.findByText('Shops and services · card 1 of 1');
  const sentence = pickSentence(CONTA, 1, await getMine(db), null)!;
  await waitFor(() => expect(card().getByRole('button', { name: sentence.en }).props.accessibilityState).toMatchObject({ disabled: true }));
});
