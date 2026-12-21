import { act, fireEvent, renderRouter, screen, testRouter, waitFor, within } from 'expo-router/testing-library';

import RootLayout from '../../app/_layout';
import Home from '../../app/index';
import Activities from '../../app/activities/index';
import Topics from '../../app/topics/index';
import TopicPage from '../../app/topics/[id]';
import Library from '../../app/library/index';
import Word from '../../app/word/[id]';
import Vocab from '../../app/exercise/vocab';
import { ITEMS } from '../content/packs';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { getKv, getMine, getStates, initLearner, KV_ROUND, markMet, openLearner, saveGrade, setKv } from '../db/learner';
import { displayEn, displayPt } from '../learn/display';
import { DAY_MS } from '../learn/schedule';
import { startRound } from '../state/round';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
/** The engine as a fake: speech finishes as soon as it starts. No voice unless a test adds one. */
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
  'exercise/vocab': Vocab,
};

/** The mocked module object the screen calls through, so jest.spyOn on it is seen by the screen. */
const learner: typeof import('../db/learner') = jest.requireMock('../db/learner');

const RESTAURANT = ITEMS.filter((i) => i.topicIds.includes('restaurant'));
const TEN = RESTAURANT.slice(0, 10);

let db: ReturnType<typeof nodeDb>;

beforeEach(async () => {
  mockListeners.length = 0;
  db = nodeDb();
  await initLearner(db);
  jest.clearAllMocks();
  (openLearner as jest.Mock).mockResolvedValue(db);
  (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([]);
});

/** The card on screen. */
const card = () => within(screen.getByTestId('vocab-card'));

async function savedRound() {
  const json = await getKv(db, KV_ROUND);
  return json === null ? null : JSON.parse(json);
}

/** Answers the card on screen: Show, then Knew it or Not yet. */
async function answer(knew: boolean) {
  await act(async () => fireEvent.press(await screen.findByText('Show')));
  await act(async () => fireEvent.press(await screen.findByText(knew ? 'Knew it' : 'Not yet')));
}

describe('Vocab round', () => {
  it('deals 10 topic cards, PT→EN first: shows the Portuguese with ▶︎, Show reveals the English, Knew it grades understand', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    expect(await screen.findByText('At the restaurant · card 1 of 10')).toBeTruthy();
    expect(card().getByText(displayPt(TEN[0]))).toBeTruthy();
    expect(card().getByText('▶︎ Hear it')).toBeTruthy();
    expect(card().queryByText(displayEn(TEN[0]))).toBeNull();
    expect(card().queryByText('Knew it')).toBeNull();

    // The round is saved before the first card, keyed by activity.
    const saved = await savedRound();
    expect(saved).toMatchObject({ activity: 'vocab', topicId: 'restaurant', itemIds: TEN.map((i) => i.id) });

    await act(async () => fireEvent.press(screen.getByText('Show')));
    expect(card().getByText(displayEn(TEN[0]))).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Knew it')));

    const states = await getStates(db);
    expect(states.get(TEN[0].id)).toEqual({ understand: { level: 1, due: expect.any(Number) } });
    const attempts = db.raw.prepare('SELECT item_id, skill, correct, heard FROM attempt').all();
    expect(attempts).toEqual([{ item_id: TEN[0].id, skill: 'understand', correct: 1, heard: null }]);
    expect(await screen.findByText('At the restaurant · card 2 of 10')).toBeTruthy();
  });

  it('EN→PT shows the English; Show reveals and speaks the Portuguese; Not yet grades say', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([
      { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false },
    ]);
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    await screen.findByText('At the restaurant · card 1 of 10');
    await answer(true);

    expect(await screen.findByText('At the restaurant · card 2 of 10')).toBeTruthy();
    expect(card().getByText(displayEn(TEN[1]))).toBeTruthy();
    expect(card().getByText('Say or think the Portuguese, then tap Show.')).toBeTruthy();
    expect(card().queryByText(displayPt(TEN[1]))).toBeNull();
    expect(card().queryByText('▶︎ Hear it')).toBeNull();
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();

    await act(async () => fireEvent.press(screen.getByText('Show')));
    expect(card().getByText(displayPt(TEN[1]))).toBeTruthy();
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledWith(expect.any(String), `<speak>${displayPt(TEN[1])}</speak>`, 'pt-voice', 1.0));
    await waitFor(() => expect(card().getByLabelText('Hear it').props.accessibilityState).toMatchObject({ busy: false }));

    await act(async () => fireEvent.press(screen.getByText('Not yet')));
    const states = await getStates(db);
    expect(states.get(TEN[1].id)).toEqual({ say: { level: 0, due: expect.any(Number) } });
    expect(await screen.findByText('At the restaurant · card 3 of 10')).toBeTruthy();
  });

  it('says so when Show has no pt-PT voice to speak with', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    await screen.findByText('At the restaurant · card 1 of 10');
    await answer(true);
    await screen.findByText('At the restaurant · card 2 of 10');
    await act(async () => fireEvent.press(screen.getByText('Show')));
    expect(await card().findByText('No pt-PT voice installed')).toBeTruthy();
  });

  it('EN→PT Knew it raises say at most to 2, and never lowers a higher say level', async () => {
    const now = Date.now();
    // Both are new in understand, so both are dealt in pack order: TEN[1] and TEN[3] land on EN→PT cards.
    await saveGrade(db, TEN[1].id, 'say', { level: 2, due: now + DAY_MS }, { at: 1, correct: true });
    await saveGrade(db, TEN[3].id, 'say', { level: 3, due: now + DAY_MS }, { at: 1, correct: true });
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    await screen.findByText('At the restaurant · card 1 of 10');
    for (let n = 0; n < 4; n++) await answer(true);
    await screen.findByText('At the restaurant · card 5 of 10');
    const states = await getStates(db);
    expect(states.get(TEN[1].id)?.say?.level).toBe(2);
    expect(states.get(TEN[3].id)?.say?.level).toBe(3);
    expect(states.get(TEN[0].id)?.understand?.level).toBe(1);
    expect(states.get(TEN[2].id)?.understand?.level).toBe(1);
  });

  it('adds a card to Mine when it is first shown, once, keeping the first met time', async () => {
    const spy = jest.spyOn(learner, 'markMet');
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    await screen.findByText('At the restaurant · card 1 of 10');
    await waitFor(() => expect(spy).toHaveBeenCalledWith(db, TEN[0].id, expect.any(Number)));
    expect(await getMine(db)).toEqual(new Set([TEN[0].id]));

    await act(async () => fireEvent.press(screen.getByText('Show'))); // re-renders the same card
    expect(spy).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.press(screen.getByText('Knew it')));
    await screen.findByText('At the restaurant · card 2 of 10');
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy).toHaveBeenLastCalledWith(db, TEN[1].id, expect.any(Number));
    expect(await getMine(db)).toEqual(new Set([TEN[0].id, TEN[1].id]));
    spy.mockRestore();
  });

  it('ends with "Done: 7 of 10 known", clears the saved round, keeps no score, and offers a way back', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    await screen.findByText('At the restaurant · card 1 of 10');
    const knew = [true, false, true, true, false, true, true, false, true, true];
    for (const k of knew) await answer(k);
    expect(await screen.findByText('Done: 7 of 10 known')).toBeTruthy();
    expect(await savedRound()).toBeNull();
    expect(db.raw.prepare('SELECT key FROM kv').all()).toEqual([]);
    expect(await getMine(db)).toEqual(new Set(TEN.map((i) => i.id)));

    await act(async () => fireEvent.press(screen.getByText('Back to At the restaurant')));
    expect(screen).toHavePathname('/topics/restaurant');
  });

  it('offers Activities at the end, and opening Vocab again deals a fresh round', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?item=a-ementa' });
    await screen.findByText('At the restaurant · card 1 of 1');
    await answer(true);
    expect(await screen.findByText('Done: 1 of 1 known')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Back to Activities')));
    expect(screen).toHavePathname('/activities');
    await testRouter.navigate('/exercise/vocab?item=a-ementa');
    expect(await screen.findByText('At the restaurant · card 1 of 1')).toBeTruthy();
    expect(screen.queryByText('Done: 1 of 1 known')).toBeNull();
    expect(await savedRound()).toMatchObject({ itemIds: ['a-ementa'] });
  });
});

describe('Continue (resume)', () => {
  it('continues at the next unanswered card, with the direction it was dealt with', async () => {
    const ids = TEN.slice(0, 5).map((i) => i.id);
    await startRound(db, { activity: 'vocab', topicId: 'restaurant', itemIds: ids, startedAt: 1000 });
    for (const id of ids.slice(0, 2)) await markMet(db, id, 900);
    await saveGrade(db, ids[0], 'understand', { level: 1, due: 1 }, { at: 1001, correct: true });
    await saveGrade(db, ids[1], 'say', { level: 0, due: 1 }, { at: 1002, correct: false });
    const spy = jest.spyOn(learner, 'markMet');

    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant&resume=1' });
    expect(await screen.findByText('At the restaurant · card 3 of 5')).toBeTruthy();
    // Index 2 is PT→EN, whatever was answered before.
    expect(card().getByText(displayPt(TEN[2]))).toBeTruthy();
    await answer(true);
    // Index 3 is EN→PT.
    expect(await screen.findByText('At the restaurant · card 4 of 5')).toBeTruthy();
    expect(card().getByText(displayEn(TEN[3]))).toBeTruthy();

    // Answered cards are not shown or met again.
    expect(spy.mock.calls.map((c) => c[1])).toEqual([TEN[2].id, TEN[3].id]);
    expect((await getStates(db)).get(TEN[2].id)?.understand?.level).toBe(1);
    spy.mockRestore();

    await answer(false);
    await answer(true);
    // Answers from before the app was left count too: 1 (before) + 2 (now) of 5.
    expect(await screen.findByText('Done: 3 of 5 known')).toBeTruthy();
  });

  it('says so when there is no saved Vocab round to continue', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant&resume=1' });
    expect(await screen.findByText('There is no saved Vocab round to continue.')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Start a new round')));
    expect(await screen.findByText('At the restaurant · card 1 of 10')).toBeTruthy();
  });

  it('shows a saved round that is unreadable as an error, not an empty screen', async () => {
    await setKv(db, KV_ROUND, '{broken');
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant&resume=1' });
    expect(await screen.findByText(/^The saved round in learner\.db is unreadable .*Close and reopen dizla/)).toBeTruthy();
  });
});

describe('Practise this word', () => {
  it('starts a 1-card round that replaces the saved round', async () => {
    await startRound(db, { activity: 'vocab', topicId: 'restaurant', itemIds: TEN.map((i) => i.id), startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    await act(async () => fireEvent.press(await screen.findByText('Practise this word')));
    expect(screen).toHavePathname('/exercise/vocab');
    expect(await screen.findByText('At the restaurant · card 1 of 1')).toBeTruthy();
    expect(card().getByText('a ementa')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'vocab', itemIds: ['a-ementa'] });
    await answer(false);
    expect(await screen.findByText('Done: 0 of 1 known')).toBeTruthy();
    expect(await savedRound()).toBeNull();
  });

  it('says so for an item this version does not have', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?item=no-such-word' });
    expect(await screen.findByText('No word with id "no-such-word" in this version of dizla.')).toBeTruthy();
  });
});

describe('Nothing to practise', () => {
  it('Mixed with an empty Mine explains why and where to go', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=mixed' });
    expect(
      await screen.findByText('Nothing to practise in Mixed yet: it draws on words you have met, and you have met none so far.'),
    ).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Back to Activities')));
    expect(screen).toHavePathname('/activities');
    expect(await savedRound()).toBeNull();
  });

  it('a topic with nothing due or new explains why and where to go', async () => {
    const later = Date.now() + 5 * DAY_MS;
    for (const item of RESTAURANT) {
      await saveGrade(db, item.id, 'understand', { level: 2, due: later }, { at: 1, correct: true });
      await saveGrade(db, item.id, 'say', { level: 2, due: later }, { at: 1, correct: true });
    }
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    expect(
      await screen.findByText(
        'Nothing to practise in At the restaurant right now: you have met every word here, and none is due for review yet.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Try Mixed or another topic in Activities.')).toBeTruthy();
    expect(screen.getByText('Back to Activities')).toBeTruthy();
  });

  it('says so for an unknown topic', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=nope' });
    expect(await screen.findByText('No topic "nope" in this version of dizla.')).toBeTruthy();
  });
});

describe('Errors', () => {
  it('shows a loud error when the learner database cannot open', async () => {
    (openLearner as jest.Mock).mockRejectedValue(new Error('Could not open your learning data (learner.db): disk full'));
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    expect(
      await screen.findByText(
        'Could not open your learning data (learner.db): disk full. Close and reopen dizla. If it keeps happening, tell Oli.',
      ),
    ).toBeTruthy();
  });

  it('shows a failed save on screen and keeps the card, so the answer can be given again', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=restaurant' });
    await screen.findByText('At the restaurant · card 1 of 10');
    db.raw.exec('DROP TABLE attempt');
    await answer(true);
    expect(await screen.findByText(/^Couldn't save your answer: .*Close and reopen dizla/)).toBeTruthy();
    expect(screen.getByText('At the restaurant · card 1 of 10')).toBeTruthy();
    expect(screen.getByText('Knew it')).toBeTruthy();
  });
});
