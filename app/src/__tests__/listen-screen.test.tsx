import { act, fireEvent, renderRouter, screen, testRouter, waitFor, within } from 'expo-router/testing-library';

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
import { getKv, getMine, getStates, initLearner, KV_ROUND, markMet, openLearner, saveGrade, setKv } from '../db/learner';
import { displayEn, displayPt, spokenPt } from '../learn/display';
import { DAY_MS } from '../learn/schedule';
import { startRound } from '../state/round';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
// Speak, one of the routes here, records with expo-audio, whose native module Jest doesn't have.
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
  backup: Backup,
};

const PT_VOICE = { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false };

/** The mocked module object the screen calls through, so jest.spyOn on it is seen by the screen. */
const learner: typeof import('../db/learner') = jest.requireMock('../db/learner');

const SHOPS = ITEMS.filter((i) => i.topicIds.includes('shops-services'));
const TEN = SHOPS.slice(0, 10);
const byId = (id: string) => {
  const item = ITEMS.find((i) => i.id === id);
  if (item === undefined) throw new Error(`no pack item ${id}`);
  return item;
};
const CONTA = byId('a-conta');
const EMENTA = byId('a-ementa');
const EMPREGADO = byId('o-empregado'); // "the waiter"

const INPUT = 'What it means, in English';

let db: ReturnType<typeof nodeDb>;

beforeEach(async () => {
  mockListeners.length = 0;
  db = nodeDb();
  await initLearner(db);
  jest.clearAllMocks();
  (openLearner as jest.Mock).mockResolvedValue(db);
  (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([PT_VOICE]);
});

/** The card on screen. */
const card = () => within(screen.getByTestId('listen-card'));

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

/** Presses a card button as a person would: a while after the buttons appeared. */
async function tap(text: string) {
  await tick();
  await act(async () => fireEvent.press(await screen.findByText(text)));
}

/** Presses at once, as the second tap of a double tap lands. */
async function tapNow(text: string) {
  await act(async () => fireEvent.press(screen.getByText(text)));
}

async function type(text: string) {
  await act(async () => fireEvent.changeText(card().getByLabelText(INPUT), text));
}

/** Types an answer and taps Check. */
async function check(text: string) {
  await type(text);
  await tap('Check');
}

/** Answers the card on screen: types, Check, Next. */
async function answer(text: string) {
  await check(text);
  await tap('Next');
}

const attempts = () => db.raw.prepare('SELECT item_id, skill, correct, heard FROM attempt ORDER BY id').all();
const attemptCount = () => (db.raw.prepare('SELECT COUNT(*) AS n FROM attempt').get() as { n: number }).n;

/** Saves a Listen round over `ids` and opens it with Continue. */
async function resumeWith(ids: string[]) {
  await startRound(db, { activity: 'listen', topicId: 'shops-services', itemIds: ids, startedAt: 1000 });
  await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services&resume=1' });
}

const spoke = (text: string) => expect(VoiceLab.speakSsml).toHaveBeenCalledWith(expect.any(String), `<speak>${text}</speak>`, 'pt-voice', 1.0);

describe('Listen round', () => {
  it('deals 10 topic cards on hear and plays each card on arrival, with the text hidden until Check', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    expect(await savedRound()).toEqual({ activity: 'listen', topicId: 'shops-services', itemIds: TEN.map((i) => i.id), startedAt: expect.any(Number) });

    await waitFor(() => spoke(spokenPt(TEN[0])));
    expect(card().getByText('▶︎ Hear it')).toBeTruthy();
    expect(card().queryByText(displayPt(TEN[0]))).toBeNull();
    expect(card().queryByText(displayEn(TEN[0]))).toBeNull();
    expect(card().queryByText('Next')).toBeNull();

    // No auto-capitalising or autocorrect on the English.
    const input = card().getByLabelText(INPUT);
    expect(input.props.autoCapitalize).toBe('none');
    expect(input.props.autoCorrect).toBe(false);

    await check('menu');
    expect(card().getByText(displayPt(TEN[0]))).toBeTruthy();
    expect(card().getByText(displayEn(TEN[0]))).toBeTruthy();
    expect(card().getByText('Right')).toBeTruthy();
    expect(card().getByText('You typed "menu"')).toBeTruthy();
    expect(card().queryByLabelText(INPUT)).toBeNull();

    await tap('Next');
    expect(await screen.findByText('Shops and services · card 2 of 10')).toBeTruthy();
    await waitFor(() => spoke(spokenPt(TEN[1])));
    expect(card().queryByText(displayPt(TEN[1]))).toBeNull();
    expect(card().getByLabelText(INPUT).props.value).toBe('');
  });

  it('▶︎ replays the audio', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(card().getByLabelText('Hear it').props.accessibilityState).toMatchObject({ busy: false }));
    await tap('▶︎ Hear it');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(2));
    expect(card().queryByText(displayPt(CONTA))).toBeNull();
  });

  it('keeps Check disabled until something is typed', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const checkButton = () => card().getByRole('button', { name: 'Check' });
    expect(checkButton().props.accessibilityState).toMatchObject({ disabled: true });
    await tap('Check');
    expect(card().queryByText(displayPt(CONTA))).toBeNull();

    await type('   ');
    expect(checkButton().props.accessibilityState).toMatchObject({ disabled: true });
    await tap('Check');
    expect(card().queryByText(displayPt(CONTA))).toBeNull();

    await type('bill');
    expect(checkButton().props.accessibilityState).toMatchObject({ disabled: false });
    await tap('Check');
    expect(card().getByText(displayPt(CONTA))).toBeTruthy();
    expect(attemptCount()).toBe(1);
  });

  it('marks "bill" right for a conta and saves it when shown, with what was typed (trimmed)', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await check('  bill ');
    expect(card().getByText('Right')).toBeTruthy();
    expect(card().getByText('I was wrong')).toBeTruthy();
    expect(card().queryByText('I was right')).toBeNull();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, heard: 'bill' }]);

    await tap('Next');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, heard: 'bill' }]);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ hear: { level: 1, due: expect.any(Number) } });
  });

  it('accepts a misspelling as right and shows the spelling: "Right — spelt: the waiter" (Ruling 52)', async () => {
    await resumeWith([EMPREGADO.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('the waitre');
    expect(card().getByText('Right — spelt: the waiter')).toBeTruthy();
    expect(card().getByText('You typed "the waitre"')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: EMPREGADO.id, skill: 'hear', correct: 1, heard: 'the waitre' }]);
    await tap('I was wrong');
    expect(card().getByText('Not quite (your call)')).toBeTruthy();
    await tap('I was right');
    expect(card().getByText('Right — spelt: the waiter')).toBeTruthy();
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');

    await check('menu');
    expect(card().getByText('Right')).toBeTruthy();
    expect(card().queryByText(/spelt/)).toBeNull();
    await tap('Next');
    expect(attempts()).toEqual([
      { item_id: EMPREGADO.id, skill: 'hear', correct: 1, heard: 'the waitre' },
      { item_id: EMENTA.id, skill: 'hear', correct: 1, heard: 'menu' },
    ]);
    expect((await getStates(db)).get(EMPREGADO.id)).toEqual({ hear: { level: 1, due: expect.any(Number) } });
  });

  it('a misspelling with the word shown is helped, and still shows the spelling', async () => {
    await resumeWith([EMPREGADO.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap('Show the word');
    await check('waitre');
    expect(card().getByText('Right, with the word shown — spelt: the waiter')).toBeTruthy();
    expect(db.raw.prepare('SELECT correct, heard, helped FROM attempt').all()).toEqual([{ correct: 0, heard: 'waitre', helped: 1 }]);
  });

  it('marks "train" wrong for a conta, saves what was typed as the last mistake, and the entry shows it', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await check('train');
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(card().getByText(displayPt(CONTA))).toBeTruthy();
    expect(card().getByText(displayEn(CONTA))).toBeTruthy();
    expect(card().getByText('I was right')).toBeTruthy();

    await tap('Next');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 0, heard: 'train' }]);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ hear: { level: 0, due: expect.any(Number), lastWrong: 'train' } });

    await testRouter.navigate('/word/a-conta');
    expect(await screen.findByText('you typed "train"')).toBeTruthy();
  });

  it('"I was right" flips a wrong auto-mark; one attempt row is saved, as right', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await check('the check');
    expect(card().getByText('Not quite')).toBeTruthy();
    await tap('I was right');
    expect(card().getByText('Right (your call)')).toBeTruthy();
    expect(card().getByText('I was wrong')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, heard: 'the check' }]);

    await tap('Next');
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, heard: 'the check' }]);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ hear: { level: 1, due: expect.any(Number) } });
  });

  it('"I was wrong" flips a right auto-mark, and can be flipped back; one attempt row, with the final verdict', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('bill');
    await tap('I was wrong');
    expect(card().getByText('Not quite (your call)')).toBeTruthy();
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');

    await check('menu');
    await tap('I was wrong');
    await tap('I was right');
    expect(card().getByText('Right')).toBeTruthy();
    await tap('Next');
    await screen.findByText('Done: 1 of 2 understood');

    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 0, heard: 'bill' },
      { item_id: EMENTA.id, skill: 'hear', correct: 1, heard: 'menu' },
    ]);
    const states = await getStates(db);
    expect(states.get(CONTA.id)?.hear).toEqual({ level: 0, due: expect.any(Number), lastWrong: 'bill' });
    expect(states.get(EMENTA.id)?.hear).toEqual({ level: 1, due: expect.any(Number) });
  });

  it('a right answer before the card is due keeps its level and due date (Ruling 35)', async () => {
    const due = Date.now() + 2 * DAY_MS;
    await saveGrade(db, CONTA.id, 'hear', { level: 2, due }, { at: 1, correct: true });
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await answer('bill');
    await screen.findByText('Done: 1 of 1 understood');
    expect((await getStates(db)).get(CONTA.id)?.hear).toEqual({ level: 2, due });
  });

  it('adds a card to Mine when it is first shown', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await tick();
    expect(await getMine(db)).toEqual(new Set([TEN[0].id]));
    await answer('menu');
    await screen.findByText('Shops and services · card 2 of 10');
    await tick();
    expect(await getMine(db)).toEqual(new Set([TEN[0].id, TEN[1].id]));
  });

  it('ends with "Done: 7 of 10 understood", clears the saved round, keeps no score, and offers a way back', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    const right = [true, false, true, true, false, true, true, false, true, true];
    for (const [n, r] of right.entries()) {
      await screen.findByText(`Shops and services · card ${n + 1} of 10`);
      await answer(r ? TEN[n].en[0] : 'xyzzy');
    }
    expect(await screen.findByText('Done: 7 of 10 understood')).toBeTruthy();
    expect(attemptCount()).toBe(10);
    expect(await savedRound()).toBeNull();
    expect(db.raw.prepare('SELECT key FROM kv').all()).toEqual([]);
    await act(async () => fireEvent.press(screen.getByText('Back to Shops and services')));
    expect(screen).toHavePathname('/topics/shops-services');
  });
});

describe('Leaving and coming back (Ruling 31)', () => {
  it('continues the round in progress for the same params; other params start a new round', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await answer('menu');
    await screen.findByText('Shops and services · card 2 of 10');
    const before = await savedRound();

    await testRouter.navigate('/activities');
    await testRouter.navigate('/exercise/listen?topic=shops-services');
    expect(await screen.findByText('Shops and services · card 2 of 10')).toBeTruthy();
    expect(await savedRound()).toEqual(before);

    await testRouter.navigate('/exercise/listen?topic=neighbours');
    expect(await screen.findByText('Neighbours and social · card 1 of 10')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'listen', topicId: 'neighbours' });
  });
});

describe('Continue (resume)', () => {
  it('continues at the next unanswered card and counts earlier answers at the end', async () => {
    const ids = TEN.slice(0, 4).map((i) => i.id);
    await startRound(db, { activity: 'listen', topicId: 'shops-services', itemIds: ids, startedAt: 1000 });
    await saveGrade(db, ids[0], 'hear', { level: 1, due: 1 }, { at: 1001, correct: true });
    await saveGrade(db, ids[1], 'hear', { level: 0, due: 1 }, { at: 1002, correct: false });
    // Practice in another skill does not answer a Listen card.
    await saveGrade(db, ids[2], 'understand', { level: 1, due: 1 }, { at: 1003, correct: true });

    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services&resume=1' });
    expect(await screen.findByText('Shops and services · card 3 of 4')).toBeTruthy();
    await waitFor(() => spoke(spokenPt(TEN[2])));
    await answer(TEN[2].en[0]);
    expect(await screen.findByText('Shops and services · card 4 of 4')).toBeTruthy();
    await answer('xyzzy');
    // 1 right before leaving + 1 now, of 4 answered.
    expect(await screen.findByText('Done: 2 of 4 understood')).toBeTruthy();
  });

  it('says so when the saved round is not a Listen round', async () => {
    await startRound(db, { activity: 'vocab', topicId: 'shops-services', itemIds: [CONTA.id], startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services&resume=1' });
    expect(await screen.findByText('There is no saved Listen round to continue.')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'vocab' });
    await act(async () => fireEvent.press(screen.getByText('Start a new round')));
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'listen' });
  });
});

describe('No pt-PT voice', () => {
  it('shows the No pt-PT voice panel instead of the card, never the text, and leaves the saved round alone', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([]);
    await startRound(db, { activity: 'vocab', topicId: 'neighbours', itemIds: [CONTA.id], startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    expect(await screen.findByText('No pt-PT voice installed')).toBeTruthy();
    expect(screen.queryByTestId('listen-card')).toBeNull();
    expect(screen.queryByText(displayPt(TEN[0]))).toBeNull();
    expect(screen.queryByText(displayEn(TEN[0]))).toBeNull();
    expect(await savedRound()).toMatchObject({ activity: 'vocab' });
    expect(await getMine(db)).toEqual(new Set());

    await act(async () => fireEvent.press(screen.getByText('Install voice')));
    expect(VoiceLab.openInstallVoiceData).toHaveBeenCalledTimes(1);

    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([PT_VOICE]);
    await act(async () => fireEvent.press(screen.getByText('Check again')));
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    await waitFor(() => spoke(spokenPt(TEN[0])));
  });

  it('says so loudly when the voices cannot be read', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockRejectedValue(new Error('TTS engine not bound'));
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    expect(await screen.findByText("Couldn't check for a pt-PT voice: TTS engine not bound")).toBeTruthy();
    expect(screen.queryByTestId('listen-card')).toBeNull();
  });
});

describe('Double taps', () => {
  it('a second tap on Check, landing on Next, does not move on (Check saved the one row)', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('bill');
    await tapNow('Next');
    expect(attemptCount()).toBe(1);
    expect(screen.getByText('Shops and services · card 1 of 2')).toBeTruthy();
    await tap('Next');
    expect(await screen.findByText('Shops and services · card 2 of 2')).toBeTruthy();
    expect(attemptCount()).toBe(1);
  });

  it('a second tap on I was right does not flip the verdict back', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await check('train');
    await tap('I was right');
    await tapNow('I was wrong');
    expect(card().getByText('Right (your call)')).toBeTruthy();
  });

  it('a second tap on Next saves once', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('bill');
    await tick();
    await act(async () => {
      fireEvent.press(screen.getByText('Next'));
      fireEvent.press(screen.getByText('Next'));
    });
    await screen.findByText('Shops and services · card 2 of 2');
    expect(attemptCount()).toBe(1);
  });
});

describe('Nothing to practise', () => {
  it('Mixed with an empty Mine explains why and where to go', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=mixed' });
    expect(
      await screen.findByText('Nothing to practise in Mixed yet: it draws on words you have met, and you have met none so far.'),
    ).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Back to Activities')));
    expect(screen).toHavePathname('/activities');
  });

  it('a topic with nothing due or new in hear explains why and where to go', async () => {
    const later = Date.now() + 5 * DAY_MS;
    for (const item of SHOPS) await saveGrade(db, item.id, 'hear', { level: 2, due: later }, { at: 1, correct: true });
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    expect(
      await screen.findByText(
        'Nothing to practise in Shops and services right now: you have met every word here, and none is due for review yet.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Try Mixed or another topic in Activities.')).toBeTruthy();
  });

  it('Mixed draws on Mine in hear: an item met elsewhere is new here', async () => {
    await markMet(db, CONTA.id, 1);
    await saveGrade(db, CONTA.id, 'understand', { level: 2, due: Date.now() + 5 * DAY_MS }, { at: 1, correct: true });
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=mixed' });
    expect(await screen.findByText('Mixed · card 1 of 1')).toBeTruthy();
  });

  it('says so for an unknown topic', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=nope' });
    expect(await screen.findByText('No topic "nope" in this version of dizla.')).toBeTruthy();
  });

  it('badTopic accepts "football" (alias): the round deals from Neighbours and social (Review Focus 1)', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=football' });
    expect(await screen.findByText('Neighbours and social · card 1 of 10')).toBeTruthy();
    const dealt: string[] = (await savedRound()).itemIds;
    expect(dealt.every((id) => byId(id).topicIds.includes('neighbours'))).toBe(true);
  });

  it('a saved round with topicId "travel" loads and labels as Shops and services (Review Focus 1)', async () => {
    await startRound(db, { activity: 'listen', topicId: 'travel', itemIds: [CONTA.id], startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=travel&resume=1' });
    expect(await screen.findByText('Shops and services · card 1 of 1')).toBeTruthy();
  });
});

describe('Errors', () => {
  it('shows a loud error when the learner database cannot open', async () => {
    (openLearner as jest.Mock).mockRejectedValue(new Error('Could not open your learning data (learner.db): disk full'));
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services' });
    expect(
      await screen.findByText(
        'Could not open your learning data (learner.db): disk full. Close and reopen dizla. If it keeps happening, tell Oli.',
      ),
    ).toBeTruthy();
  });

  it('shows a saved round that is unreadable as an error', async () => {
    await setKv(db, KV_ROUND, '{broken');
    await renderRouter(routes, { initialUrl: '/exercise/listen?topic=shops-services&resume=1' });
    expect(await screen.findByText(/^The saved round in learner\.db is unreadable .*Close and reopen dizla/)).toBeTruthy();
  });

  it('shows a failed save and keeps the checked card and its verdict, so Next can be tapped again', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    const spy = jest.spyOn(learner, 'saveGrade').mockRejectedValueOnce(new Error('disk I/O error'));
    await check('train');
    expect(await screen.findByText(/^Couldn't save your answer: disk I\/O error\. Close and reopen dizla/)).toBeTruthy();
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(attemptCount()).toBe(0);
    // Not saved yet: the flip only changes what Next will save.
    await tap('I was right');
    expect(card().getByText('Right (your call)')).toBeTruthy();
    expect(attemptCount()).toBe(0);
    await tap('Next');
    expect(await screen.findByText('Done: 1 of 1 understood')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, heard: 'train' }]);
    spy.mockRestore();
  });

  it('shows a failed flip and keeps the saved verdict on screen and in the database', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await check('train');
    const spy = jest.spyOn(learner, 'updateGrade').mockRejectedValueOnce(new Error('disk I/O error'));
    await tap('I was right');
    expect(await screen.findByText(/^Couldn't change your answer: disk I\/O error/)).toBeTruthy();
    expect(card().getByText('Not quite')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 0, heard: 'train' }]);
    await tap('I was right');
    expect(card().getByText('Right (your call)')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, heard: 'train' }]);
    spy.mockRestore();
  });
});

const IDK = "I don't know";
const SHOW = 'Show the word';

/** Ends the n-th speech (0-based) the fake engine was asked for, as the engine would. */
async function finishSpeech(n: number, interrupted = false) {
  const id = (VoiceLab.speakSsml as jest.Mock).mock.calls[n][0];
  await act(async () => mockListeners.filter((l) => l.event === 'onDone').forEach((l) => l.fn({ id, interrupted })));
}

/** The next speech never ends on its own (finishSpeech ends it). */
const holdNextSpeech = () => (VoiceLab.speakSsml as jest.Mock).mockImplementationOnce(async () => {});

const disabled = (name: string) => card().getByRole('button', { name }).props.accessibilityState.disabled;

const helpedCount = () => (db.raw.prepare('SELECT COUNT(*) AS n FROM attempt WHERE helped = 1').get() as { n: number }).n;

describe('"I don\'t know" (Ruling 42)', () => {
  it('shows the Portuguese and English with a neutral line, replays the audio once, and offers no override', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(1));
    await tap(IDK);

    expect(card().getByText(displayPt(CONTA))).toBeTruthy();
    expect(card().getByText(displayEn(CONTA))).toBeTruthy();
    expect(card().getByText('Here it is')).toBeTruthy();
    expect(card().queryByText(/Not quite|Right/)).toBeNull();
    expect(card().queryByText(/^You typed/)).toBeNull();
    expect(card().queryByText('I was right')).toBeNull();
    expect(card().queryByText('I was wrong')).toBeNull();
    expect(card().queryByLabelText(INPUT)).toBeNull();
    expect(card().getByText('Next')).toBeTruthy();

    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(2));
    expect((VoiceLab.speakSsml as jest.Mock).mock.calls[1][1]).toBe(`<speak>${spokenPt(CONTA)}</speak>`);
    await tick(5000);
    expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(2);
    expect(attemptCount()).toBe(1);
  });

  it('on Next grades hear wrong with nothing heard and no last mistake (an older one is cleared), in one row, counted as not understood', async () => {
    await saveGrade(db, CONTA.id, 'hear', { level: 2, due: 1, lastWrong: 'train' }, { at: 1, correct: false });
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await tap(IDK);
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    await answer('menu');
    expect(await screen.findByText('Done: 1 of 2 understood')).toBeTruthy();

    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 0, heard: null }, // the earlier answer, before the round
      { item_id: CONTA.id, skill: 'hear', correct: 0, heard: null },
      { item_id: EMENTA.id, skill: 'hear', correct: 1, heard: 'menu' },
    ]);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ hear: { level: 0, due: expect.any(Number) } });

    await testRouter.navigate('/word/a-conta');
    expect((await screen.findAllByLabelText(/^level \d of/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/you typed/)).toBeNull();
    expect(screen.queryByText('Last time: needed to see it written')).toBeNull();
  });

  it('is enabled with nothing typed, and ignores what was typed', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await tick();
    expect(disabled('Check')).toBe(true);
    expect(disabled(IDK)).toBe(false);
    await tap(IDK);
    expect(card().getByText('Here it is')).toBeTruthy();
    await tap('Next');

    await screen.findByText('Shops and services · card 2 of 2');
    await type('menu');
    await tap(IDK);
    expect(card().getByText('Here it is')).toBeTruthy();
    expect(card().queryByText('Right')).toBeNull();
    expect(card().queryByText('You typed "menu"')).toBeNull();
    await tap('Next');
    expect(await screen.findByText('Done: 0 of 2 understood')).toBeTruthy();
    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 0, heard: null },
      { item_id: EMENTA.id, skill: 'hear', correct: 0, heard: null },
    ]);
    expect((await getStates(db)).get(EMENTA.id)).toEqual({ hear: { level: 0, due: expect.any(Number) } });
  });

  it("a second tap on I don't know, landing on Next, does not move on (I don't know saved the one row)", async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await tap(IDK);
    await tapNow('Next');
    expect(attemptCount()).toBe(1);
    expect(screen.getByText('Shops and services · card 1 of 2')).toBeTruthy();
    await tap('Next');
    expect(await screen.findByText('Shops and services · card 2 of 2')).toBeTruthy();
    expect(attemptCount()).toBe(1);
  });

  it("a tap on I don't know landing as card 2 arrives (the second half of Next's double tap) is ignored", async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('bill');
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    // Card 2 has played (the fake engine finishes at once), but the tap lands inside the guard.
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(disabled(IDK)).toBe(false);
    await tapNow(IDK);
    expect(card().queryByText('Here it is')).toBeNull();
  });
});

describe('A card that never played is never answered (Ruling 41)', () => {
  it('keeps Check, I don\'t know and Show the word disabled, saying "Listening…" while it speaks, until the card has played', async () => {
    holdNextSpeech();
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(1));
    await type('bill');
    expect(card().getByText('Listening…')).toBeTruthy();
    expect(card().queryByText('Play it first')).toBeNull();
    expect(disabled('Check')).toBe(true);
    expect(disabled(IDK)).toBe(true);
    expect(disabled(SHOW)).toBe(true);
    await tap('Check');
    await tap(IDK);
    await tap(SHOW);
    await act(async () => fireEvent(card().getByLabelText(INPUT), 'submitEditing'));
    expect(card().queryByText(displayPt(CONTA))).toBeNull();

    await finishSpeech(0);
    expect(card().queryByText('Listening…')).toBeNull();
    expect(card().queryByText('Play it first')).toBeNull();
    expect(disabled('Check')).toBe(false);
    expect(disabled(IDK)).toBe(false);
    expect(disabled(SHOW)).toBe(false);
    await tap('Check');
    expect(card().getByText('Right')).toBeTruthy();
    expect(attemptCount()).toBe(1);
  });

  it('a play cut off before the end does not count; ▶︎ playing it through does', async () => {
    holdNextSpeech();
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(1));
    expect(card().getByText('Listening…')).toBeTruthy();
    await finishSpeech(0, true);
    await tick();
    expect(card().getByText('Play it first')).toBeTruthy();
    expect(card().queryByText('Listening…')).toBeNull();
    expect(disabled(IDK)).toBe(true);

    await tap('▶︎ Hear it');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(2));
    await tick();
    expect(card().queryByText('Play it first')).toBeNull();
    expect(disabled(IDK)).toBe(false);
  });

  it('a speech failure on card 2 keeps it unanswerable, with the reason shown', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(1));
    (VoiceLab.speakSsml as jest.Mock).mockRejectedValueOnce(new Error('engine busy'));
    await answer('bill');
    await screen.findByText('Shops and services · card 2 of 2');

    expect(await card().findByText("Couldn't play it: engine busy")).toBeTruthy();
    await type('menu');
    expect(card().getByText('Play it first')).toBeTruthy();
    expect(disabled('Check')).toBe(true);
    expect(disabled(IDK)).toBe(true);
    expect(disabled(SHOW)).toBe(true);
    await tap('Check');
    await tap(IDK);
    expect(card().queryByText(displayPt(EMENTA))).toBeNull();
    expect(card().queryByText('Next')).toBeNull();
    expect(attemptCount()).toBe(1);
    expect(card().getByText("Couldn't play it: engine busy")).toBeTruthy();
  });

  it('a voice lost mid-round shows the No pt-PT voice panel on the card and keeps it unanswerable', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledTimes(1));
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([]);
    await answer('bill');
    await screen.findByText('Shops and services · card 2 of 2');

    expect(await card().findByText('No pt-PT voice installed')).toBeTruthy();
    expect(card().getByText('Play it first')).toBeTruthy();
    expect(disabled('Check')).toBe(true);
    expect(disabled(IDK)).toBe(true);
    await tap(IDK);
    expect(card().queryByText(displayPt(EMENTA))).toBeNull();
    expect(attemptCount()).toBe(1);
    expect(card().getByText('No pt-PT voice installed')).toBeTruthy();
  });
});

describe('Show the word (Ruling 43)', () => {
  it('shows the Portuguese above the input, keeps the English hidden, and the learner still answers', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap(SHOW);
    expect(card().getByText(displayPt(CONTA))).toBeTruthy();
    expect(card().queryByText(displayEn(CONTA))).toBeNull();
    expect(card().getByLabelText(INPUT)).toBeTruthy();
    expect(card().queryByText(SHOW)).toBeNull();
    expect(attemptCount()).toBe(0);
  });

  it('a right answer after it is "helped": the level is kept, due tomorrow, no last mistake; not counted as understood', async () => {
    const due = Date.now() + 5 * DAY_MS;
    await saveGrade(db, CONTA.id, 'hear', { level: 2, due, lastWrong: 'train' }, { at: 1, correct: false });
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await tap(SHOW);
    await check('bill');
    expect(card().getByText('Right, with the word shown')).toBeTruthy();
    expect(card().getByText('I was wrong')).toBeTruthy();
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    await answer('menu');
    expect(await screen.findByText('Done: 1 of 2 understood · 1 with the word shown')).toBeTruthy();

    expect(attempts().slice(1)).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 0, heard: 'bill' },
      { item_id: EMENTA.id, skill: 'hear', correct: 1, heard: 'menu' },
    ]);
    expect(helpedCount()).toBe(1);
    const state = (await getStates(db)).get(CONTA.id)?.hear;
    expect(state).toEqual({ level: 2, due: expect.any(Number) });
    expect(state!.due).toBeLessThan(Date.now() + 2 * DAY_MS);

    await testRouter.navigate('/word/a-conta');
    expect(await screen.findByText('Last time: needed to see it written')).toBeTruthy();
    expect(screen.queryByText(/you typed/)).toBeNull();
  });

  it('a wrong answer after it is a normal wrong, with what was typed', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap(SHOW);
    await check('train');
    expect(card().getByText('Not quite')).toBeTruthy();
    await tap('Next');
    expect(await screen.findByText('Done: 0 of 1 understood')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 0, heard: 'train' }]);
    expect(helpedCount()).toBe(0);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ hear: { level: 0, due: expect.any(Number), lastWrong: 'train' } });
  });

  it("I don't know after it is wrong, as without it", async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap(SHOW);
    await tap(IDK);
    expect(card().getByText('Here it is')).toBeTruthy();
    await tap('Next');
    expect(await screen.findByText('Done: 0 of 1 understood')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 0, heard: null }]);
    expect(helpedCount()).toBe(0);
  });

  it('"I was wrong" on a helped answer makes it wrong; "I was right" on a wrong one makes it helped, never right', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await tap(SHOW);
    await check('bill');
    await tap('I was wrong');
    expect(card().getByText('Not quite (your call)')).toBeTruthy();
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');

    await tap(SHOW);
    await check('xyzzy');
    expect(card().getByText('Not quite')).toBeTruthy();
    await tap('I was right');
    expect(card().getByText('Right, with the word shown (your call)')).toBeTruthy();
    await tap('Next');
    expect(await screen.findByText('Done: 0 of 2 understood · 1 with the word shown')).toBeTruthy();

    expect(attempts()).toEqual([
      { item_id: CONTA.id, skill: 'hear', correct: 0, heard: 'bill' },
      { item_id: EMENTA.id, skill: 'hear', correct: 0, heard: 'xyzzy' },
    ]);
    expect(db.raw.prepare('SELECT item_id, helped FROM attempt ORDER BY id').all()).toEqual([
      { item_id: CONTA.id, helped: 0 },
      { item_id: EMENTA.id, helped: 1 },
    ]);
    const states = await getStates(db);
    expect(states.get(CONTA.id)?.hear).toEqual({ level: 0, due: expect.any(Number), lastWrong: 'bill' });
    expect(states.get(EMENTA.id)?.hear).toEqual({ level: 0, due: expect.any(Number) });
  });

  it('a second tap on Show the word does nothing more, and a tap landing on it as the card arrives is ignored', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('bill');
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await tapNow(SHOW);
    expect(card().queryByText(displayPt(EMENTA))).toBeNull();
    await tap(SHOW);
    expect(card().getByText(displayPt(EMENTA))).toBeTruthy();
  });
});

describe('Saved at the moment of reveal (final review M1)', () => {
  const rows = () => db.raw.prepare('SELECT item_id, skill, at, correct, heard, helped FROM attempt ORDER BY id').all() as {
    item_id: string; skill: string; at: number; correct: number; heard: string | null; helped: number;
  }[];
  /** A state before the card, with no attempt row of its own. */
  const preState = (id: string, level: number, due: number) =>
    db.raw.prepare("INSERT INTO skill (item_id, skill, level, due, last_wrong) VALUES (?, 'hear', ?, ?, NULL)").run(id, level, due);

  it("I don't know saves at once", async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap(IDK);
    await waitFor(() => expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 0, heard: null }]));
    expect((await getStates(db)).get(CONTA.id)).toEqual({ hear: { level: 0, due: expect.any(Number) } });
  });

  it('a kill (unmount) after Check keeps the miss', async () => {
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await check('train');
    expect(card().getByText('Not quite')).toBeTruthy();
    screen.unmount();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 0, heard: 'train' }]);
    expect((await getStates(db)).get(CONTA.id)).toEqual({ hear: { level: 0, due: expect.any(Number), lastWrong: 'train' } });
  });

  it('a flip updates the same row; the state is the flipped verdict graded from the state before the card', async () => {
    preState(CONTA.id, 2, 1); // due: a right answer advances to 3
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('the check');
    expect(rows()).toEqual([expect.objectContaining({ item_id: CONTA.id, correct: 0, heard: 'the check', helped: 0 })]);
    const at = rows()[0].at;
    expect((await getStates(db)).get(CONTA.id)?.hear).toEqual({ level: 0, due: at + DAY_MS, lastWrong: 'the check' });

    await tap('I was right');
    expect(card().getByText('Right (your call)')).toBeTruthy();
    expect(rows()).toEqual([{ item_id: CONTA.id, skill: 'hear', at, correct: 1, heard: 'the check', helped: 0 }]);
    expect((await getStates(db)).get(CONTA.id)?.hear).toEqual({ level: 3, due: at + 7 * DAY_MS });

    await tap('I was wrong');
    expect(rows()).toEqual([{ item_id: CONTA.id, skill: 'hear', at, correct: 0, heard: 'the check', helped: 0 }]);
    expect((await getStates(db)).get(CONTA.id)?.hear).toEqual({ level: 0, due: at + DAY_MS, lastWrong: 'the check' });

    await tap('I was right');
    await tap('Next');
    await screen.findByText('Shops and services · card 2 of 2');
    expect(rows()).toHaveLength(1);
    expect((await getStates(db)).get(CONTA.id)?.hear).toEqual({ level: 3, due: at + 7 * DAY_MS });
  });

  it('a flip to helped (word shown) updates the row and keeps the level from before the card', async () => {
    preState(CONTA.id, 2, 1);
    await resumeWith([CONTA.id]);
    await screen.findByText('Shops and services · card 1 of 1');
    await tap(SHOW);
    await check('xyzzy');
    await tap('I was right');
    const at = rows()[0].at;
    expect(rows()).toEqual([{ item_id: CONTA.id, skill: 'hear', at, correct: 0, heard: 'xyzzy', helped: 1 }]);
    expect((await getStates(db)).get(CONTA.id)?.hear).toEqual({ level: 2, due: at + DAY_MS });
  });

  it('resume skips a checked card', async () => {
    await resumeWith([CONTA.id, EMENTA.id]);
    await screen.findByText('Shops and services · card 1 of 2');
    await check('bill');
    await testRouter.navigate('/activities');
    await testRouter.navigate('/exercise/listen?topic=shops-services&resume=1');
    expect(await screen.findByText('Shops and services · card 2 of 2')).toBeTruthy();
    expect(attempts()).toEqual([{ item_id: CONTA.id, skill: 'hear', correct: 1, heard: 'bill' }]);
  });
});
