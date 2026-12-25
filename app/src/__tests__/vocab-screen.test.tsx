import { act, fireEvent, renderRouter, screen, testRouter, waitFor, within } from 'expo-router/testing-library';

import RootLayout from '../../app/_layout';
import Home from '../../app/index';
import Activities from '../../app/activities/index';
import Topics from '../../app/topics/index';
import TopicPage from '../../app/topics/[id]';
import Library from '../../app/library/index';
import Word from '../../app/word/[id]';
import Vocab from '../../app/exercise/vocab';
import { ITEMS, sentencesFor } from '../content/packs';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { getKv, getMine, getStates, initLearner, KV_ROUND, markMet, openLearner, saveGrade, setKv } from '../db/learner';
import { displayEn, displayPt } from '../learn/display';
import { DAY_MS } from '../learn/schedule';
import { startRound } from '../state/round';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
/** A shipped frame of Shops and services, checked never to be dealt or spoken (Review Focus 2). */
const FRAME_ID = 'queria-se-faz-favor';
const FRAME_TEXT = '"Queria ___, se faz favor." is a frame to fill in: it is practised in sentences, not on its own.';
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

const SHOPS = ITEMS.filter((i) => i.topicIds.includes('shops-services') && i.type !== 'frame');
const TEN = SHOPS.slice(0, 10);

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

/**
 * The screen ignores Show / grade taps for a moment after its buttons change (double-tap guard).
 * renderRouter runs on Jest's fake timers, so time (performance.now) moves only when advanced.
 */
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

/** Answers the card on screen: Show, then Knew it or Not yet. */
async function answer(knew: boolean) {
  await tap('Show');
  await tap(knew ? 'Knew it' : 'Not yet');
}

const attemptCount = () => (db.raw.prepare('SELECT COUNT(*) AS n FROM attempt').get() as { n: number }).n;

describe('Vocab round', () => {
  it('deals 10 topic cards, PT→EN first: shows the Portuguese with ▶︎, Show reveals the English, Knew it grades understand', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
    expect(card().getByText(displayPt(TEN[0]))).toBeTruthy();
    expect(card().getByText('▶︎ Hear it')).toBeTruthy();
    expect(card().queryByText(displayEn(TEN[0]))).toBeNull();
    expect(card().queryByText('Knew it')).toBeNull();

    // The round is saved before the first card, keyed by activity.
    const saved = await savedRound();
    expect(saved).toMatchObject({ activity: 'vocab', topicId: 'shops-services', itemIds: TEN.map((i) => i.id) });

    await tap('Show');
    expect(card().getByText(displayEn(TEN[0]))).toBeTruthy();
    await tap('Knew it');

    const states = await getStates(db);
    expect(states.get(TEN[0].id)).toEqual({ understand: { level: 1, due: expect.any(Number) } });
    const attempts = db.raw.prepare('SELECT item_id, skill, correct, heard FROM attempt').all();
    expect(attempts).toEqual([{ item_id: TEN[0].id, skill: 'understand', correct: 1, heard: null }]);
    expect(await screen.findByText('Shops and services · card 2 of 10')).toBeTruthy();
  });

  it('EN→PT shows the English; Show reveals and speaks the Portuguese; Not yet grades say', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValue([
      { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false },
    ]);
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await answer(true);

    expect(await screen.findByText('Shops and services · card 2 of 10')).toBeTruthy();
    expect(card().getByText(displayEn(TEN[1]))).toBeTruthy();
    expect(card().getByText('Say or think the Portuguese, then tap Show.')).toBeTruthy();
    expect(card().queryByText(displayPt(TEN[1]))).toBeNull();
    expect(card().queryByText('▶︎ Hear it')).toBeNull();
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();

    await tap('Show');
    expect(card().getByText(displayPt(TEN[1]))).toBeTruthy();
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalledWith(expect.any(String), `<speak>${displayPt(TEN[1])}</speak>`, 'pt-voice', 1.0));
    await waitFor(() => expect(card().getByLabelText('Hear it').props.accessibilityState).toMatchObject({ busy: false }));

    await tap('Not yet');
    const states = await getStates(db);
    expect(states.get(TEN[1].id)).toEqual({ say: { level: 0, due: expect.any(Number) } });
    expect(await screen.findByText('Shops and services · card 3 of 10')).toBeTruthy();
  });

  it('says so when Show has no pt-PT voice to speak with', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await answer(true);
    await screen.findByText('Shops and services · card 2 of 10');
    await tap('Show');
    expect(await card().findByText('No pt-PT voice installed')).toBeTruthy();
  });

  it('EN→PT Knew it raises say at most to 2, and never lowers a higher say level', async () => {
    const now = Date.now();
    // Known in understand (not due), due in say: each is dealt as an EN→PT card, due first.
    for (const [item, level, due] of [[TEN[1], 2, now - 2000], [TEN[3], 3, now - 1000]] as const) {
      await saveGrade(db, item.id, 'understand', { level: 1, due: now + DAY_MS }, { at: 1, correct: true });
      await saveGrade(db, item.id, 'say', { level, due }, { at: 1, correct: true });
    }
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    expect(card().getByText(displayEn(TEN[1]))).toBeTruthy();
    await answer(true);
    await screen.findByText('Shops and services · card 2 of 10');
    expect(card().getByText(displayEn(TEN[3]))).toBeTruthy();
    await answer(true);
    await screen.findByText('Shops and services · card 3 of 10');
    const states = await getStates(db);
    expect(states.get(TEN[1].id)?.say?.level).toBe(2);
    // Ruling 50: above the cap, Knew it leaves say as it was (no due push hiding it from Speak).
    expect(states.get(TEN[3].id)?.say).toEqual({ level: 3, due: now - 1000 });
  });

  it('a second round on the topic grades the skills the first missed, never a skill not yet due (Ruling 34)', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    for (let n = 0; n < 10; n++) await answer(true);
    await screen.findByText('Done: 10 of 10 known');
    const first = db.raw.prepare('SELECT item_id, skill FROM attempt ORDER BY id').all() as { item_id: string; skill: string }[];

    await testRouter.navigate('/activities');
    // An explicit start (as from Activities: a fresh go token).
    await testRouter.navigate('/exercise/vocab?topic=shops-services&go=again');
    await screen.findByText('Shops and services · card 1 of 10');
    const round2 = await savedRound();
    expect(round2.itemIds).toEqual(first.map((a) => a.item_id));
    expect(round2.skills).toEqual(first.map((a) => (a.skill === 'understand' ? 'say' : 'understand')));
    // Card 1 is now EN→PT: the English of the item round 1 asked PT→EN.
    expect(card().getByText(displayEn(TEN[0]))).toBeTruthy();
  });

  it('adds a card to Mine when it is first shown, once, keeping the first met time', async () => {
    const spy = jest.spyOn(learner, 'markMet');
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await waitFor(() => expect(spy).toHaveBeenCalledWith(db, TEN[0].id, expect.any(Number)));
    expect(await getMine(db)).toEqual(new Set([TEN[0].id]));

    await tap('Show'); // re-renders the same card
    expect(spy).toHaveBeenCalledTimes(1);
    await tap('Knew it');
    await screen.findByText('Shops and services · card 2 of 10');
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy).toHaveBeenLastCalledWith(db, TEN[1].id, expect.any(Number));
    expect(await getMine(db)).toEqual(new Set([TEN[0].id, TEN[1].id]));
    spy.mockRestore();
  });

  it('ends with "Done: 7 of 10 known", clears the saved round, keeps no score, and offers a way back', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    const knew = [true, false, true, true, false, true, true, false, true, true];
    for (const k of knew) await answer(k);
    expect(await screen.findByText('Done: 7 of 10 known')).toBeTruthy();
    expect(await savedRound()).toBeNull();
    expect(db.raw.prepare('SELECT key FROM kv').all()).toEqual([]);
    expect(await getMine(db)).toEqual(new Set(TEN.map((i) => i.id)));

    await act(async () => fireEvent.press(screen.getByText('Back to Shops and services')));
    expect(screen).toHavePathname('/topics/shops-services');
  });

  it('offers Activities at the end, and opening Vocab again deals a fresh round', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?item=a-ementa' });
    await screen.findByText('Shops and services · card 1 of 1');
    await answer(true);
    expect(await screen.findByText('Done: 1 of 1 known')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Back to Activities')));
    expect(screen).toHavePathname('/activities');
    await testRouter.navigate('/exercise/vocab?item=a-ementa&go=again');
    expect(await screen.findByText('Shops and services · card 1 of 1')).toBeTruthy();
    expect(screen.queryByText('Done: 1 of 1 known')).toBeNull();
    expect(await savedRound()).toMatchObject({ itemIds: ['a-ementa'] });
  });
});

describe('Leaving and coming back (Ruling 31)', () => {
  it('continues the round in progress for the same params; other params start a new round', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await answer(true);
    await screen.findByText('Shops and services · card 2 of 10');
    const before = await savedRound();

    await testRouter.navigate('/activities');
    await testRouter.navigate('/exercise/vocab?topic=shops-services');
    expect(await screen.findByText('Shops and services · card 2 of 10')).toBeTruthy();
    expect(await savedRound()).toEqual(before);

    await testRouter.navigate('/exercise/vocab?topic=neighbours');
    expect(await screen.findByText('Neighbours and social · card 1 of 10')).toBeTruthy();
    expect((await savedRound()).topicId).toBe('neighbours');
  });
});

describe('Double taps', () => {
  it('a second tap on Show, landing on Knew it, records nothing', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await tap('Show');
    await tapNow('Knew it');
    expect(attemptCount()).toBe(0);
    expect(screen.getByText('Shops and services · card 1 of 10')).toBeTruthy();
    await tap('Knew it');
    expect(attemptCount()).toBe(1);
  });

  it('a second tap on Knew it grades once and does not reveal the next card', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await tap('Show');
    await tap('Knew it');
    await screen.findByText('Shops and services · card 2 of 10');
    await tapNow('Show');
    expect(attemptCount()).toBe(1);
    expect(screen.queryByText('Knew it')).toBeNull();
    expect(card().queryByText(displayPt(TEN[1]))).toBeNull();
  });
});

describe('Mine before grading', () => {
  it('retries a failed markMet when answering, then grades', async () => {
    const spy = jest.spyOn(learner, 'markMet').mockRejectedValueOnce(new Error('disk I/O error'));
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    expect(await screen.findByText(/^Couldn't add this word to your Library: disk I\/O error/)).toBeTruthy();
    await answer(true);
    await screen.findByText('Shops and services · card 2 of 10');
    expect(await getMine(db)).toContain(TEN[0].id);
    expect(attemptCount()).toBe(1);
    spy.mockRestore();
  });

  it('does not grade a card that could not be added to Mine', async () => {
    const spy = jest.spyOn(learner, 'markMet').mockRejectedValue(new Error('disk I/O error'));
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    await answer(true);
    expect(await screen.findByText(/^Couldn't add this word to your Library: disk I\/O error/)).toBeTruthy();
    expect(attemptCount()).toBe(0);
    expect(screen.getByText('Shops and services · card 1 of 10')).toBeTruthy();
    spy.mockRestore();
  });
});

describe('Continue (resume)', () => {
  it('continues at the next unanswered card, with the direction it was dealt with', async () => {
    const ids = TEN.slice(0, 5).map((i) => i.id);
    await startRound(db, { activity: 'vocab', topicId: 'shops-services', itemIds: ids, startedAt: 1000 });
    for (const id of ids.slice(0, 2)) await markMet(db, id, 900);
    await saveGrade(db, ids[0], 'understand', { level: 1, due: 1 }, { at: 1001, correct: true });
    await saveGrade(db, ids[1], 'say', { level: 0, due: 1 }, { at: 1002, correct: false });
    const spy = jest.spyOn(learner, 'markMet');

    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services&resume=1' });
    expect(await screen.findByText('Shops and services · card 3 of 5')).toBeTruthy();
    // Index 2 is PT→EN, whatever was answered before.
    expect(card().getByText(displayPt(TEN[2]))).toBeTruthy();
    await answer(true);
    // Index 3 is EN→PT.
    expect(await screen.findByText('Shops and services · card 4 of 5')).toBeTruthy();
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

  it('keeps each card\'s stored skill on resume', async () => {
    const ids = TEN.slice(0, 3).map((i) => i.id);
    await startRound(db, { activity: 'vocab', topicId: 'shops-services', itemIds: ids, skills: ['say', 'say', 'understand'], startedAt: 1000 });
    await saveGrade(db, ids[0], 'say', { level: 1, due: 1 }, { at: 1001, correct: true });
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services&resume=1' });
    expect(await screen.findByText('Shops and services · card 2 of 3')).toBeTruthy();
    expect(card().getByText(displayEn(TEN[1]))).toBeTruthy(); // a say card: EN→PT
    await answer(true);
    expect(await screen.findByText('Shops and services · card 3 of 3')).toBeTruthy();
    expect(card().getByText(displayPt(TEN[2]))).toBeTruthy(); // an understand card: PT→EN
    expect((await getStates(db)).get(TEN[1].id)?.say?.level).toBe(1);
  });

  it('counts only playable cards in the heading, and notes skipped ones on the first card only', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await startRound(db, { activity: 'vocab', topicId: 'shops-services', itemIds: ['gone', TEN[0].id, TEN[1].id], startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services&resume=1' });
    expect(await screen.findByText('Shops and services · card 1 of 2')).toBeTruthy();
    expect(screen.getByText(/^1 card of the saved round is not in this version of dizla: gone/)).toBeTruthy();
    await answer(true);
    expect(await screen.findByText('Shops and services · card 2 of 2')).toBeTruthy();
    expect(screen.queryByText(/not in this version of dizla: gone/)).toBeNull();
    warn.mockRestore();
  });

  it('says so when there is no saved Vocab round to continue', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services&resume=1' });
    expect(await screen.findByText('There is no saved Vocab round to continue.')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Start a new round')));
    expect(await screen.findByText('Shops and services · card 1 of 10')).toBeTruthy();
  });

  it('shows a saved round that is unreadable as an error, not an empty screen', async () => {
    await setKv(db, KV_ROUND, '{broken');
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services&resume=1' });
    expect(await screen.findByText(/^The saved round in learner\.db is unreadable .*Close and reopen dizla/)).toBeTruthy();
  });
});

describe('Practise this word', () => {
  it('starts a 1-card round that replaces the saved round', async () => {
    await startRound(db, { activity: 'vocab', topicId: 'shops-services', itemIds: TEN.map((i) => i.id), startedAt: 1000 });
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    await act(async () => fireEvent.press(await screen.findByText('Practise this word')));
    expect(screen).toHavePathname('/exercise/vocab');
    expect(await screen.findByText('Shops and services · card 1 of 1')).toBeTruthy();
    expect(card().getByText('a ementa')).toBeTruthy();
    expect(await savedRound()).toMatchObject({ activity: 'vocab', itemIds: ['a-ementa'] });
    await answer(false);
    expect(await screen.findByText('Done: 0 of 1 known')).toBeTruthy();
    expect(await savedRound()).toBeNull();
    expect(screen.queryByText('Back to Shops and services')).toBeNull();
    await act(async () => fireEvent.press(screen.getByText('Back to the word')));
    expect(screen).toHavePathname('/word/a-ementa');
  });

  it('says so for an item this version does not have', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?item=no-such-word' });
    expect(await screen.findByText('No word with id "no-such-word" in this version of dizla.')).toBeTruthy();
  });

  it('a frame deals no card: it says why, plays nothing and saves no round (Review Focus 2)', async () => {
    expect(ITEMS.some((i) => i.id === FRAME_ID && i.type === 'frame')).toBe(true);
    await renderRouter(routes, { initialUrl: `/exercise/vocab?item=${FRAME_ID}` });
    expect(await screen.findByText(FRAME_TEXT)).toBeTruthy();
    expect(screen.queryByTestId('vocab-card')).toBeNull();
    expect(await savedRound()).toBeNull();
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();
  });

  it("a frame's word page has no Practise this word, no Hear it and no dots (Review Focus 2)", async () => {
    await renderRouter(routes, { initialUrl: `/word/${FRAME_ID}` });
    expect(await screen.findByText('Practised in sentences')).toBeTruthy();
    // Let the learner record load (it would bring the dots), then check they never came.
    await waitFor(() => expect(openLearner).toHaveBeenCalled());
    await tick();
    expect(screen.queryByText('How well you know it')).toBeNull();
    for (const row of ['Hearing it', 'Saying it', 'Understanding it']) expect(screen.queryByText(row)).toBeNull();
    expect(screen.queryByText('○○○○')).toBeNull();
    expect(screen.queryByText('Practise this word')).toBeNull();
    // Its example sentences each have a ▶︎; the frame itself has none.
    const shown = sentencesFor(FRAME_ID).slice(0, 5).length;
    expect(shown).toBeGreaterThan(0);
    expect(await screen.findByText('Examples')).toBeTruthy();
    expect(screen.queryAllByText('▶︎ Hear it')).toHaveLength(shown);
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

  it('Mixed with nothing due or new in Mine explains why and where to go', async () => {
    await markMet(db, TEN[0].id, 1);
    const later = Date.now() + 5 * DAY_MS;
    await saveGrade(db, TEN[0].id, 'understand', { level: 2, due: later }, { at: 1, correct: true });
    await saveGrade(db, TEN[0].id, 'say', { level: 2, due: later }, { at: 1, correct: true });
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=mixed' });
    expect(await screen.findByText('Nothing to practise in Mixed right now: none of the words you have met is due for review yet.')).toBeTruthy();
    expect(screen.getByText('Pick a topic in Activities to meet new words.')).toBeTruthy();
  });

  it('a topic with nothing due or new explains why and where to go', async () => {
    const later = Date.now() + 5 * DAY_MS;
    for (const item of SHOPS) {
      await saveGrade(db, item.id, 'understand', { level: 2, due: later }, { at: 1, correct: true });
      await saveGrade(db, item.id, 'say', { level: 2, due: later }, { at: 1, correct: true });
    }
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    expect(
      await screen.findByText(
        'Nothing to practise in Shops and services right now: you have met every word here, and none is due for review yet.',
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
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    expect(
      await screen.findByText(
        'Could not open your learning data (learner.db): disk full. Close and reopen dizla. If it keeps happening, tell Oli.',
      ),
    ).toBeTruthy();
  });

  it('shows a failed save on screen and keeps the card, so the answer can be given again', async () => {
    await renderRouter(routes, { initialUrl: '/exercise/vocab?topic=shops-services' });
    await screen.findByText('Shops and services · card 1 of 10');
    db.raw.exec('DROP TABLE attempt');
    await answer(true);
    expect(await screen.findByText(/^Couldn't save your answer: .*Close and reopen dizla/)).toBeTruthy();
    expect(screen.getByText('Shops and services · card 1 of 10')).toBeTruthy();
    expect(screen.getByText('Knew it')).toBeTruthy();
  });
});
