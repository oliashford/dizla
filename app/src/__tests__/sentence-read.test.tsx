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
import { findHighlight } from '../learn/highlight';
import { pickSentence } from '../learn/ladder';
import { readOptions } from '../learn/read';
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
const EMPREGADO = byId('o-empregado');
const COSTELETA = byId('a-costeleta');
const MEANING = 'What it means, in English';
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
  await act(async () => fireEvent.changeText(card().getByLabelText(MEANING), text));
}

async function savedRound() {
  const json = await getKv(db, KV_ROUND);
  return json === null ? null : JSON.parse(json);
}

const attempts = () =>
  db.raw.prepare('SELECT item_id, skill, correct, helped, heard, step, sentence_id FROM attempt WHERE at >= ? ORDER BY id').all(STARTED);

/** Saves a Read sentences round over `ids` and opens it with Continue. */
async function resumeWith(ids: string[]) {
  const round: Round = { activity: 'read-sentences', topicId: 'shops-services', itemIds: ids, startedAt: STARTED };
  await startRound(db, round);
  await renderRouter(routes, { initialUrl: '/exercise/sentence?skill=understand&topic=shops-services&resume=1' });
}

/** `n` correct understand answers before the round (step 1, or 2 when `recall`), one per January day. */
async function seedCorrect(id: string, n: number, opts: { step?: 1 | 2; sentenceId?: string } = {}) {
  for (let d = 1; d <= n; d++) {
    await saveGrade(db, id, 'understand', { level: 1, due: JAN(d) + 1 }, { at: JAN(d), correct: true, step: opts.step ?? 1, sentenceId: opts.sentenceId });
  }
  await markMet(db, id, JAN(1));
}

/** The text shown in bold for `item` in `pt` (findHighlight), failing loudly when there is none. */
const bold = (pt: string, item: (typeof ITEMS)[number]) => {
  const span = findHighlight(pt, item);
  if (span === null) throw new Error(`the test needs "${item.pt}" found in "${pt}"`);
  return pt.slice(span.start, span.end);
};

describe('Read sentences: the label', () => {
  it('Activities opens it as "Read sentences", saved as a read-sentences round; "understand" is never shown', async () => {
    await renderRouter(routes, { initialUrl: '/activities' });
    await act(async () => fireEvent.press(await screen.findByText('Read sentences')));
    expect(await screen.findByText(/· card 1 of/)).toBeTruthy();
    const round = await savedRound();
    expect(round.activity).toBe('read-sentences');
    expect(round.itemIds.every((id: string) => sentencesFor(id).length > 0)).toBe(true);
    expect(screen.queryByText(/understand/i)).toBeNull();
    expect(screen.queryAllByText('Read sentences').length).toBeGreaterThan(0);
  });

  it('needs no pt-PT voice: reading works without one', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([]);
    await seedCorrect(CONTA.id, 1);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    expect(await card().findByRole('button', { name: CONTA.en[0] })).toBeTruthy();
  });
});

describe('Read sentences: step 1 (options)', () => {
  it('a new item shows Meet, then the sentence with the item in bold and 4 meanings; right saves correct in understand, step 1', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 0, await getMine(db), null)!;

    expect(await card().findByText('Meet')).toBeTruthy();
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    expect(card().getByText(sentence.en)).toBeTruthy();
    await tap('Continue');
    expect(attempts()).toEqual([]);

    // The sentence is shown (not hidden, as in Hear), the item in bold, and the question names it.
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    const shown = bold(sentence.pt, CONTA);
    expect(card().getByText(shown)).toBeTruthy();
    expect(card().getByText(`What does "${shown}" mean here?`)).toBeTruthy();
    expect(card().queryByText(sentence.en)).toBeNull();

    const options = readOptions(CONTA, 'shops-services', sentence.id);
    expect(options).toHaveLength(4);
    expect(options).toContain(CONTA.en[0]);
    for (const en of options) expect(card().getByRole('button', { name: en })).toBeTruthy();
    // The 3 others are meanings of other items, the topic's first.
    for (const en of options.filter((e) => e !== CONTA.en[0])) {
      expect(ITEMS.some((i) => i.id !== CONTA.id && i.en[0] === en && i.topicIds.includes('shops-services'))).toBe(true);
    }

    await tap(CONTA.en[0]);
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'understand', correct: 1, helped: 0, heard: CONTA.en[0], step: 1, sentence_id: sentence.id },
    ]);
    expect(card().getByText('Right')).toBeTruthy();
    // After the answer: the item's gloss and the sentence's English.
    expect(card().getByText(`"${shown}": ${CONTA.en.join(' · ')}`)).toBeTruthy();
    expect(card().getByText(sentence.en)).toBeTruthy();
    await tap('Next');
    expect(await screen.findByText('Done: 1 of 1 understood')).toBeTruthy();
  });

  it('a wrong pick gives the first-letter hint and one more: right then is helped; wrong twice is wrong, with the answer shown', async () => {
    await seedCorrect(CONTA.id, 1);
    await seedCorrect(EMENTA.id, 1);
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    const mine = await getMine(db);

    const conta = pickSentence(CONTA, 1, mine, null)!;
    const contaWrong = readOptions(CONTA, 'shops-services', conta.id).filter((en) => en !== CONTA.en[0]);
    await tap(contaWrong[0]);
    expect(attempts()).toEqual([]);
    expect(card().getByText('Not that one. Hint: it starts with "b". One more try.')).toBeTruthy();
    expect(card().getByRole('button', { name: contaWrong[0] }).props.accessibilityState).toMatchObject({ disabled: true });
    await tap(CONTA.en[0]);
    expect(card().getByText('Right, with a hint')).toBeTruthy();
    await tap('Next');

    await screen.findByText('Shops and services · card 2 of 2');
    const ementa = pickSentence(EMENTA, 1, mine, null)!;
    const ementaWrong = readOptions(EMENTA, 'shops-services', ementa.id).filter((en) => en !== EMENTA.en[0]);
    await tap(ementaWrong[0]);
    await tap(ementaWrong[1]);
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(card().getByText(`You picked "${ementaWrong[1]}"`)).toBeTruthy();
    expect(card().getByText(`"${bold(ementa.pt, EMENTA)}": ${EMENTA.en.join(' · ')}`)).toBeTruthy();
    expect(card().getByText(ementa.en)).toBeTruthy();
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'understand', correct: 0, helped: 1, heard: CONTA.en[0], step: 1, sentence_id: conta.id },
      { item_id: EMENTA.id, skill: 'understand', correct: 0, helped: 0, heard: ementaWrong[1], step: 1, sentence_id: ementa.id },
    ]);
    expect((await getStates(db)).get(EMENTA.id)?.understand?.lastWrong).toBe(ementaWrong[1]);
  });
});

describe('Read sentences: step 2 (type the meaning)', () => {
  it('an item with 2 correct gets a box, no options; a typo is right with the spelling shown', async () => {
    await seedCorrect(EMPREGADO.id, 2);
    await resumeWith([EMPREGADO.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(EMPREGADO, 2, await getMine(db), null)!;
    expect(await card().findByLabelText(MEANING)).toBeTruthy();
    expect(card().getByText(bold(sentence.pt, EMPREGADO))).toBeTruthy();
    expect(card().queryByRole('button', { name: EMPREGADO.en[0] })).toBeNull();

    await type('the waitor');
    await tap('Check');
    expect(card().getByText('Right — spelt: the waiter')).toBeTruthy();
    expect(attempts()).toEqual([
      { item_id: EMPREGADO.id, skill: 'understand', correct: 1, helped: 0, heard: 'the waitor', step: 2, sentence_id: sentence.id },
    ]);
  });

  it('wrong once shows the first-letter hint and a retry; right then is helped', async () => {
    await seedCorrect(CONTA.id, 2);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 2, await getMine(db), null)!;
    await card().findByLabelText(MEANING);
    await type('the table');
    await tap('Check');
    expect(attempts()).toEqual([]);
    expect(card().getByText('Hint: it starts with "b".')).toBeTruthy();
    await type('bill');
    await tap('Check');
    expect(card().getByText('Right, with a hint')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'understand', correct: 0, helped: 1, heard: 'bill', step: 2, sentence_id: sentence.id }]);
  });

  it('wrong twice: wrong, the answer shown', async () => {
    await seedCorrect(CONTA.id, 2);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 2, await getMine(db), null)!;
    await card().findByLabelText(MEANING);
    await type('the table');
    await tap('Check');
    await type('the chair');
    await tap('Check');
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(card().getByText('You typed "the chair"')).toBeTruthy();
    expect(card().getByText(`"${bold(sentence.pt, CONTA)}": ${CONTA.en.join(' · ')}`)).toBeTruthy();
    expect(card().getByText(sentence.en)).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'understand', correct: 0, helped: 0, heard: 'the chair', step: 2, sentence_id: sentence.id }]);
    expect((await getStates(db)).get(CONTA.id)?.understand?.lastWrong).toBe('the chair');
  });
});

describe('Read sentences: step 3 (use)', () => {
  it('after 2 recall days a long sentence, typed the same way, saved with step 3', async () => {
    await seedCorrect(CONTA.id, 2, { step: 2 });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(CONTA, 3, await getMine(db), null)!;
    expect(sentence.band).toBe('long');
    await card().findByLabelText(MEANING);
    expect(card().getByLabelText(sentence.pt)).toBeTruthy();
    await type('the bill');
    await tap('Check');
    expect(card().getByText('Right')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'understand', correct: 1, helped: 0, heard: 'the bill', step: 3, sentence_id: sentence.id }]);
  });
});

describe('Read sentences: the item not found in its sentence', () => {
  it('shows the sentence without a highlight, names the item in the question, and logs a dev warning', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await seedCorrect(COSTELETA.id, 1);
    await resumeWith([COSTELETA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const sentence = pickSentence(COSTELETA, 1, await getMine(db), null)!;
    expect(findHighlight(sentence.pt, COSTELETA)).toBeNull();
    expect(await card().findByText(`What does "${COSTELETA.pt}" mean here?`)).toBeTruthy();
    expect(card().getByText(sentence.pt)).toBeTruthy();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[dizla] read-highlight'), expect.objectContaining({ item: COSTELETA.id, sentence: sentence.id }));
    await tap(COSTELETA.en[0]);
    expect(card().getByText('Right')).toBeTruthy();
    warn.mockRestore();
  });
});
