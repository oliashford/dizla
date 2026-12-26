import { Alert } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';

import RootLayout from '../../app/_layout';
import Home from '../../app/index';
import Activities from '../../app/activities/index';
import Topics from '../../app/topics/index';
import TopicPage from '../../app/topics/[id]';
import Library from '../../app/library/index';
import Word from '../../app/word/[id]';
import Vocab from '../../app/exercise/vocab';
import Listen from '../../app/exercise/listen';
import Speak from '../../app/exercise/speak';
import Sentence from '../../app/exercise/sentence';
import Backup from '../../app/backup';
import { ITEMS, TOPICS, loadPacks, practisable, sentencesFor } from '../content/packs';
import { discardBackup, exportLearner, pickBackup, restoreBackup, RestoreError, shareSafetyCopy } from '../data/backup';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { getKv, getMine, initLearner, KV_CURRENT_TOPIC, KV_ROUND, markMet, openLearner, saveGrade, setKv } from '../db/learner';
import { displayPt } from '../learn/display';
import { startRound } from '../state/round';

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
jest.mock('../data/backup', () => ({
  backupSummary: jest.requireActual('../data/backup').backupSummary,
  RestoreError: jest.requireActual('../data/backup').RestoreError,
  shareSafetyCopy: jest.fn(),
  exportLearner: jest.fn(),
  pickBackup: jest.fn(),
  restoreBackup: jest.fn(),
  discardBackup: jest.fn(),
}));
jest.mock('../../modules/voice-lab/src/VoiceLabModule', () => ({
  __esModule: true,
  default: {
    configureAudio: jest.fn(async () => {}),
    getVoiceDetails: jest.fn(async () => []),
    speakSsml: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    openInstallVoiceData: jest.fn(async () => {}),
    addListener: jest.fn(() => ({ remove: () => {} })),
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
  'exercise/listen': Listen,
  'exercise/speak': Speak,
  'exercise/sentence': Sentence,
  backup: Backup,
};

const inTopic = (id: string) => ITEMS.filter((i) => i.topicIds.includes(id));
/** A topic's items that can be dealt (not frames): the M of "N of M met". */
const dealtIn = (id: string) => inTopic(id).filter(practisable);
const SHOPS = inTopic('shops-services');
const SHOPS_DEALT = dealtIn('shops-services');
const SHOPS_FRAMES = SHOPS.filter((i) => !practisable(i));
const NEIGHBOURS = inTopic('neighbours');
/** Dealt shops-services items with a sentence: what the sentence activities can play. */
const SHOPS_SENTENCED = SHOPS_DEALT.filter((i) => sentencesFor(i.id).length > 0);

const SECTION_AND_ROWS = /^(Sentences|Words|Hear sentences|Say sentences|Read sentences|Listen|Speak|Vocab)$/;
/** The two section headings and the activity rows or chips, top to bottom. */
const sectionsInScreenOrder = () => screen.getAllByText(SECTION_AND_ROWS).map((n) => n.props.children);
const SECTIONED = ['Sentences', 'Hear sentences', 'Say sentences', 'Read sentences', 'Words', 'Listen', 'Speak', 'Vocab'];
const SENTENCE_ROUTES = [
  ['Hear sentences', 'hear'],
  ['Say sentences', 'say'],
  ['Read sentences', 'understand'],
] as const;

/** Every dealt shops-services item in Mine, and neither of its skills due for days. */
async function allShopsPractised() {
  const later = Date.now() + 5 * 24 * 60 * 60 * 1000;
  for (const item of SHOPS_DEALT) {
    await markMet(db, item.id, 1);
    await saveGrade(db, item.id, 'understand', { level: 2, due: later }, { at: 1, correct: true });
    await saveGrade(db, item.id, 'say', { level: 2, due: later }, { at: 1, correct: true });
  }
}

let db: ReturnType<typeof nodeDb>;

beforeEach(async () => {
  jest.clearAllMocks();
  db = nodeDb();
  await initLearner(db);
  (openLearner as jest.Mock).mockResolvedValue(db);
});

describe('Topics', () => {
  it('shows a tile per topic with "N of M met"', async () => {
    await markMet(db, SHOPS[0].id, 1);
    await markMet(db, SHOPS[3].id, 1);
    await markMet(db, 'not-a-pack-item', 1); // never counted
    await renderRouter(routes, { initialUrl: '/topics' });
    const tile = await screen.findByLabelText(`Shops and services, 2 of ${SHOPS_DEALT.length} met`);
    expect(tile).toBeTruthy();
    expect(screen.getByText(`2 of ${SHOPS_DEALT.length} met`)).toBeTruthy();
    for (const t of TOPICS.filter((x) => x.id !== 'shops-services')) {
      const unit = t.group === 'core' ? `Unit ${t.order}, ` : '';
      expect(screen.getByLabelText(`${unit}${t.name}, 0 of ${dealtIn(t.id).length} met`)).toBeTruthy();
    }
  });

  it('counts only items that can be dealt, so a fully practised topic reads "M of M met"', async () => {
    expect(SHOPS_FRAMES.length).toBeGreaterThan(0); // frames are never dealt, so they must not count
    await allShopsPractised();
    await renderRouter(routes, { initialUrl: '/topics' });
    const m = SHOPS_DEALT.length;
    expect(await screen.findByLabelText(`Shops and services, ${m} of ${m} met`)).toBeTruthy();
  });

  it('opening a tile opens the topic page and makes it the current topic', async () => {
    await renderRouter(routes, { initialUrl: '/topics' });
    await act(async () => fireEvent.press(await screen.findByText('Neighbours and social')));
    expect(screen).toHavePathname('/topics/neighbours');
    await screen.findByText(/^Words · /); // loaded, so the current topic is saved
    expect(await getKv(db, KV_CURRENT_TOPIC)).toBe('neighbours');
  });
});

describe('Topics sections', () => {
  /** The shipped core units are swapped for these two here (given out of order; the loader sorts them), and put back after each test. */
  const CORE = loadPacks([
    { id: 'getting-about', name: 'Getting about', group: 'core', order: 2, level: 'A1', items: [] },
    { id: 'test-coping', name: 'Coping and politeness', group: 'core', order: 1, level: 'A1', items: [] },
  ]).topics;
  const shipped = [...TOPICS];
  const SCENARIOS = shipped.filter((t) => t.group === 'scenario');
  afterEach(() => TOPICS.splice(0, TOPICS.length, ...shipped));

  const HEADINGS_AND_NAMES = /^(Core path|Scenarios|Coping and politeness|Getting about|Shops and services|Neighbours and social)$/;
  const inScreenOrder = () => screen.getAllByText(HEADINGS_AND_NAMES).map((n) => n.props.children);

  it('Topics shows a "Core path" section in order, then "Scenarios"', async () => {
    TOPICS.splice(0, TOPICS.length, ...CORE, ...SCENARIOS);
    await renderRouter(routes, { initialUrl: '/topics' });
    await screen.findByText('Core path');
    expect(inScreenOrder()).toEqual([
      'Core path',
      'Coping and politeness',
      'Getting about',
      'Scenarios',
      'Shops and services',
      'Neighbours and social',
    ]);
  });

  it('a core topic row shows "Unit N"', async () => {
    TOPICS.splice(0, TOPICS.length, ...CORE, ...SCENARIOS);
    await renderRouter(routes, { initialUrl: '/topics' });
    expect(within(await screen.findByLabelText('Unit 1, Coping and politeness, 0 of 0 met')).getByText('Unit 1')).toBeTruthy();
    expect(within(screen.getByLabelText('Unit 2, Getting about, 0 of 0 met')).getByText('Unit 2')).toBeTruthy();
    // Scenarios have no unit number.
    expect(screen.getAllByText(/^Unit /)).toHaveLength(2);
  });

  it('shows no "Core path" heading when there are no core topics', async () => {
    TOPICS.splice(0, TOPICS.length, ...SCENARIOS);
    await renderRouter(routes, { initialUrl: '/topics' });
    expect(await screen.findByText('Scenarios')).toBeTruthy();
    expect(screen.queryByText('Core path')).toBeNull();
  });

  it('shows no "Scenarios" heading when there are no scenarios', async () => {
    TOPICS.splice(0, TOPICS.length, ...CORE);
    await renderRouter(routes, { initialUrl: '/topics' });
    expect(await screen.findByText('Core path')).toBeTruthy();
    expect(screen.queryByText('Scenarios')).toBeNull();
  });
});

describe('Topic page', () => {
  it('lists every item of the topic, marking the met ones ✓', async () => {
    await markMet(db, NEIGHBOURS[1].id, 1);
    await markMet(db, NEIGHBOURS[4].id, 1);
    await renderRouter(routes, { initialUrl: '/topics/neighbours' });
    expect(await screen.findByText(`Words · 2 of ${NEIGHBOURS.length} met`)).toBeTruthy();
    for (const item of NEIGHBOURS) expect(screen.getAllByText(displayPt(item)).length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('met')).toHaveLength(2);
    expect(screen.getByLabelText(`${displayPt(NEIGHBOURS[1])}, met`)).toBeTruthy();
    expect(screen.getByLabelText(`${displayPt(NEIGHBOURS[0])}, not met yet`)).toBeTruthy();
  });

  it('lists frames without counting them or giving them a met slot, agreeing with "Nothing to practise"', async () => {
    await allShopsPractised();
    await renderRouter(routes, { initialUrl: '/topics/shops-services' });
    const m = SHOPS_DEALT.length;
    expect(await screen.findByText(`Words · ${m} of ${m} met`)).toBeTruthy();
    expect(screen.getAllByLabelText('met')).toHaveLength(m);
    for (const f of SHOPS_FRAMES) {
      expect(screen.getByLabelText(`${displayPt(f)}, practised in sentences`)).toBeTruthy();
    }
    await act(async () => fireEvent.press(screen.getByText('Vocab')));
    expect(
      await screen.findByText(
        'Nothing to practise in Shops and services right now: you have met every word here, and none is due for review yet.',
      ),
    ).toBeTruthy();
  });

  it('opening a word shows its entry and does not add it to Mine', async () => {
    await renderRouter(routes, { initialUrl: '/topics/neighbours' });
    await act(async () => fireEvent.press(await screen.findByLabelText(`${displayPt(NEIGHBOURS[0])}, not met yet`)));
    expect(screen).toHavePathname(`/word/${NEIGHBOURS[0].id}`);
    await screen.findByText('Hearing it');
    expect(await getMine(db)).toEqual(new Set());
  });

  it('sets the current topic, and its chips open the exercise for this topic', async () => {
    await renderRouter(routes, { initialUrl: '/topics/shops-services' });
    await screen.findByText(/^Words · /);
    expect(await getKv(db, KV_CURRENT_TOPIC)).toBe('shops-services');
    await act(async () => fireEvent.press(screen.getByText('Speak')));
    expect(screen).toHavePathname('/exercise/speak');
    expect(screen).toHaveSearchParams({ topic: 'shops-services', go: expect.any(String) });
    expect(await screen.findByText(/^Speak needs the microphone/)).toBeTruthy();
  });

  it('shows the Sentences chips above the Words chips', async () => {
    await renderRouter(routes, { initialUrl: '/topics/shops-services' });
    await screen.findByText(/^Words · /);
    expect(sectionsInScreenOrder()).toEqual(SECTIONED);
  });

  it.each(SENTENCE_ROUTES)('its %s chip opens the sentence exercise for this topic', async (label, skill) => {
    await renderRouter(routes, { initialUrl: '/topics/shops-services' });
    await screen.findByText(/^Words · /);
    await act(async () => fireEvent.press(screen.getByText(label)));
    expect(screen).toHavePathname('/exercise/sentence');
    expect(screen).toHaveSearchParams({ skill, topic: 'shops-services', go: expect.any(String) });
  });

  it('still lists the words when saving the current topic fails', async () => {
    await markMet(db, NEIGHBOURS[0].id, 1);
    db.raw.exec('DROP TABLE kv');
    await renderRouter(routes, { initialUrl: '/topics/neighbours' });
    expect(await screen.findByText(`Words · 1 of ${NEIGHBOURS.length} met`)).toBeTruthy();
    expect(await screen.findByText(/^Couldn't make this the current topic: /)).toBeTruthy();
  });

  it('says so for an unknown topic id', async () => {
    await renderRouter(routes, { initialUrl: '/topics/nope' });
    expect(await screen.findByText('No topic "nope" in this version of dizla.')).toBeTruthy();
  });
});

describe('Activities', () => {
  it('binds the topic chips to the current topic and routes each row to its exercise', async () => {
    await setKv(db, KV_CURRENT_TOPIC, 'neighbours');
    await renderRouter(routes, { initialUrl: '/activities' });
    const travel = await screen.findByLabelText('Topic: Neighbours and social');
    await waitFor(() => expect(travel.props.accessibilityState).toMatchObject({ selected: true }));
    expect(screen.getByLabelText('Topic: Mixed').props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.queryByText(/^Continue/)).toBeNull();

    await act(async () => fireEvent.press(screen.getByLabelText('Topic: Mixed')));
    expect(await getKv(db, KV_CURRENT_TOPIC)).toBe('mixed');
    expect(screen.getByLabelText('Topic: Mixed').props.accessibilityState).toMatchObject({ selected: true });

    await act(async () => fireEvent.press(screen.getByText('Vocab')));
    expect(screen).toHavePathname('/exercise/vocab');
    expect(screen).toHaveSearchParams({ topic: 'mixed', go: expect.any(String) });
  });

  it('opens Listen for the current topic', async () => {
    await renderRouter(routes, { initialUrl: '/activities' });
    await waitFor(() =>
      expect(screen.getByLabelText(`Topic: ${TOPICS[0].name}`).props.accessibilityState).toMatchObject({ selected: true }),
    );
    await act(async () => fireEvent.press(screen.getByText('Listen')));
    expect(screen).toHavePathname('/exercise/listen');
    expect(screen).toHaveSearchParams({ topic: TOPICS[0].id, go: expect.any(String) });
    // This file's engine has no pt-PT voice, so Listen shows the panel instead of a card.
    expect(await screen.findByText('No pt-PT voice installed')).toBeTruthy();
  });

  it('shows Continue at the top when a round is saved', async () => {
    const ids = NEIGHBOURS.slice(0, 2).map((i) => i.id);
    await startRound(db, { activity: 'vocab', topicId: 'mixed', itemIds: ids, startedAt: 10 });
    await renderRouter(routes, { initialUrl: '/activities' });
    expect(await screen.findByText('Continue · Vocab · Mixed')).toBeTruthy();
    expect(screen.getByText('0 of 2')).toBeTruthy();
  });

  it('an unreadable saved round shows its error with Discard saved round; chips and rows still work', async () => {
    await setKv(db, KV_ROUND, '{broken');
    await renderRouter(routes, { initialUrl: '/activities' });
    expect(await screen.findByText(/^The saved round in learner\.db is unreadable/)).toBeTruthy();
    expect(screen.getByLabelText('Topic: Mixed')).toBeTruthy();
    expect(screen.getByText('Speak')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Discard saved round')));
    expect(await getKv(db, KV_ROUND)).toBeNull();
    expect(screen.queryByText('Discard saved round')).toBeNull();
    expect(screen.queryByText(/unreadable/)).toBeNull();
  });
});

describe('Activities sections', () => {
  const openActivities = async (topic: string) => {
    await setKv(db, KV_CURRENT_TOPIC, topic);
    await renderRouter(routes, { initialUrl: '/activities' });
    await screen.findByLabelText('Topic: Mixed');
  };

  it('shows a Sentences section above a Words section', async () => {
    await openActivities('shops-services');
    expect(sectionsInScreenOrder()).toEqual(SECTIONED);
  });

  it.each(SENTENCE_ROUTES)('%s opens the sentence exercise for the current topic', async (label, skill) => {
    await openActivities('shops-services');
    await act(async () => fireEvent.press(screen.getByText(label)));
    expect(screen).toHavePathname('/exercise/sentence');
    expect(screen).toHaveSearchParams({ skill, topic: 'shops-services', go: expect.any(String) });
  });

  it.each([
    ['Listen', 'listen'],
    ['Speak', 'speak'],
    ['Vocab', 'vocab'],
  ])('%s opens its word exercise for the current topic', async (label, id) => {
    await openActivities('shops-services');
    await act(async () => fireEvent.press(screen.getByText(label)));
    expect(screen).toHavePathname(`/exercise/${id}`);
    expect(screen).toHaveSearchParams({ topic: 'shops-services', go: expect.any(String) });
  });

  it('Continue shows a saved sentence round with its label and resumes it', async () => {
    const ids = SHOPS_SENTENCED.slice(0, 2).map((i) => i.id);
    await startRound(db, { activity: 'read-sentences', topicId: 'shops-services', itemIds: ids, startedAt: 10 });
    await renderRouter(routes, { initialUrl: '/activities' });
    await act(async () =>
      fireEvent.press(await screen.findByLabelText('Continue Read sentences · Shops and services, 0 of 2')),
    );
    expect(screen).toHavePathname('/exercise/sentence');
    expect(screen).toHaveSearchParams({ skill: 'understand', topic: 'shops-services', resume: '1', go: expect.any(String) });
  });

  it('a topic with no sentences says so, worded for sentences', async () => {
    expect(NEIGHBOURS.some((i) => sentencesFor(i.id).length > 0)).toBe(false);
    await openActivities('neighbours');
    await act(async () => fireEvent.press(screen.getByText('Read sentences')));
    expect(await screen.findByText('No sentences for this topic yet')).toBeTruthy();
    expect(screen.queryByText(/^Nothing to practise/)).toBeNull();
    expect(screen.getByText('Back to Activities')).toBeTruthy();
  });

  it('a topic with sentences but none due or new does not claim it has none', async () => {
    const later = Date.now() + 5 * 24 * 60 * 60 * 1000;
    for (const item of SHOPS_SENTENCED) {
      await markMet(db, item.id, 1);
      await saveGrade(db, item.id, 'understand', { level: 2, due: later }, { at: 1, correct: true });
    }
    await openActivities('shops-services');
    await act(async () => fireEvent.press(screen.getByText('Read sentences')));
    expect(await screen.findByText(/^Nothing to practise in Shops and services right now/)).toBeTruthy();
    expect(screen.queryByText('No sentences for this topic yet')).toBeNull();
  });
});

describe('Home', () => {
  it('says Olá, shows the Tonight placeholder and the backup link; nothing to continue', async () => {
    await renderRouter(routes);
    expect(await screen.findByText('Olá')).toBeTruthy();
    expect(await screen.findByText('Nothing to continue. Start something in Activities.')).toBeTruthy();
    expect(screen.getByText('Tonight (later)')).toBeTruthy();
    expect(screen.getByText("What's due, how you're doing, one suggested next step. Designed later.")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Back up my progress')));
    expect(screen).toHavePathname('/backup');
  });

  it('shows the saved round with its activity, topic and cards left, and Continue resumes it', async () => {
    const ids = SHOPS.slice(0, 3).map((i) => i.id);
    await startRound(db, { activity: 'listen', topicId: 'shops-services', itemIds: ids, startedAt: 1000 });
    await saveGrade(db, ids[0], 'hear', { level: 1, due: 1 }, { at: 1001, correct: true });
    await saveGrade(db, ids[0], 'hear', { level: 1, due: 1 }, { at: 1002, correct: true }); // not counted twice
    await renderRouter(routes);
    expect(await screen.findByText('Listen · Shops and services')).toBeTruthy();
    expect(screen.getByText('1 of 3')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText('Continue Listen · Shops and services, 1 of 3')));
    expect(screen).toHavePathname('/exercise/listen');
    expect(screen).toHaveSearchParams({ topic: 'shops-services', resume: '1', go: expect.any(String) });
  });

  it('a saved round with topicId "travel" is labelled Shops and services and Continue opens that topic (Review Focus 1)', async () => {
    await startRound(db, { activity: 'listen', topicId: 'travel', itemIds: [ITEMS[0].id], startedAt: 1000 });
    await renderRouter(routes);
    expect(await screen.findByText('Listen · Shops and services')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText('Continue Listen · Shops and services, 0 of 1')));
    expect(screen).toHaveSearchParams({ topic: 'shops-services', resume: '1', go: expect.any(String) });
  });

  it('a finished round is not offered', async () => {
    await startRound(db, { activity: 'speak', topicId: 'neighbours', itemIds: [NEIGHBOURS[0].id], startedAt: 5 });
    await saveGrade(db, NEIGHBOURS[0].id, 'say', { level: 1, due: 1 }, { at: 6, correct: true });
    await renderRouter(routes);
    expect(await screen.findByText('Nothing to continue. Start something in Activities.')).toBeTruthy();
  });

  it('reports learner data whose items are not in this version, loudly, without deleting it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await markMet(db, 'o-old-word', 1);
    await saveGrade(db, 'a-gone', 'say', { level: 1, due: 1 }, { at: 1, correct: true });
    await renderRouter(routes);
    expect(
      await screen.findByText(
        "Learning data for 2 items isn't in this version of dizla: a-gone, o-old-word. It's kept, not deleted. Tell Oli.",
      ),
    ).toBeTruthy();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a-gone, o-old-word'));
    expect(await getMine(db)).toEqual(new Set(['o-old-word']));
    warn.mockRestore();
  });

  it('shows a loud error when the learner database cannot open', async () => {
    (openLearner as jest.Mock).mockRejectedValue(new Error('Could not open your learning data (learner.db): disk full'));
    await renderRouter(routes);
    expect(
      await screen.findByText(
        'Could not open your learning data (learner.db): disk full. Close and reopen dizla. If it keeps happening, tell Oli.',
      ),
    ).toBeTruthy();
  });
});

describe('Back up my progress', () => {
  /** The buttons of the last Alert.alert call. */
  function alertButtons(alert: jest.SpyInstance) {
    const call = alert.mock.calls[alert.mock.calls.length - 1];
    return { title: call[0], message: call[1], buttons: call[2] as { text: string; onPress?: () => void }[] };
  }

  it('saves a copy through the share sheet', async () => {
    (exportLearner as jest.Mock).mockResolvedValue(undefined);
    await renderRouter(routes, { initialUrl: '/backup' });
    await act(async () => fireEvent.press(await screen.findByText('Save a copy')));
    expect(exportLearner).toHaveBeenCalledTimes(1);
  });

  it('restoring asks first, naming that it replaces the learning data, and only then replaces it', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const picked = { name: 'dizla-progress-2026-12-01.db', met: 12, lastPractised: new Date(2026, 11, 3, 20).getTime() };
    (pickBackup as jest.Mock).mockResolvedValue(picked);
    (restoreBackup as jest.Mock).mockResolvedValue({ safetyCopy: 'dizla-before-restore-2026-12-21-2305.db' });
    await renderRouter(routes, { initialUrl: '/backup' });
    await act(async () => fireEvent.press(await screen.findByText('Restore from a copy')));

    const { title, message, buttons } = alertButtons(alert);
    expect(title).toBe('Replace your progress?');
    expect(message).toBe(
      'This replaces all the learning data on this phone with the copy "dizla-progress-2026-12-01.db". A safety copy of what is on this phone now is kept first.\n\nThe copy holds: 12 words met · last practised 3 Dec 2026.',
    );
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Replace']);
    expect(restoreBackup).not.toHaveBeenCalled();

    await act(async () => buttons[1].onPress!());
    expect(restoreBackup).toHaveBeenCalledWith(picked);
    expect(
      await screen.findByText(
        'Restored from "dizla-progress-2026-12-01.db". Your progress from before is kept on this phone as "dizla-before-restore-2026-12-21-2305.db".',
      ),
    ).toBeTruthy();
    alert.mockRestore();
  });

  it('offers "Save the copy from before" after a restore, and reports a share failure in red', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (pickBackup as jest.Mock).mockResolvedValue({ name: 'b.db', met: 1, lastPractised: null });
    (restoreBackup as jest.Mock).mockResolvedValue({ safetyCopy: 'dizla-before-restore-2026-12-21-230500.db' });
    (shareSafetyCopy as jest.Mock).mockRejectedValue(new Error('Sharing is not available on this phone, so the copy cannot be saved.'));
    await renderRouter(routes, { initialUrl: '/backup' });
    expect(screen.queryByText('Save the copy from before')).toBeNull();
    await act(async () => fireEvent.press(await screen.findByText('Restore from a copy')));
    await act(async () => alertButtons(alert).buttons[1].onPress!());
    await act(async () => fireEvent.press(await screen.findByText('Save the copy from before')));
    expect(shareSafetyCopy).toHaveBeenCalledWith('dizla-before-restore-2026-12-21-230500.db');
    expect(
      await screen.findByText("Couldn't save the copy from before: Sharing is not available on this phone, so the copy cannot be saved."),
    ).toBeTruthy();

    // A later pick that fails or is cancelled keeps offering the last copy from before.
    (pickBackup as jest.Mock).mockRejectedValueOnce(new Error("This file isn't a dizla backup (it isn't a database)."));
    await act(async () => fireEvent.press(screen.getByText('Restore from a copy')));
    expect(await screen.findByText(/^This file isn't a dizla backup/)).toBeTruthy();
    expect(screen.getByText('Save the copy from before')).toBeTruthy();
    (pickBackup as jest.Mock).mockResolvedValueOnce(null);
    await act(async () => fireEvent.press(screen.getByText('Restore from a copy')));
    expect(screen.getByText('Save the copy from before')).toBeTruthy();
    alert.mockRestore();
  });

  it('offers the copy from before when a restore fails after copying', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (pickBackup as jest.Mock).mockResolvedValue({ name: 'b.db', met: 1, lastPractised: null });
    (restoreBackup as jest.Mock).mockRejectedValue(new RestoreError('The copy was restored, but boom.', 'dizla-before-restore-x.db'));
    await renderRouter(routes, { initialUrl: '/backup' });
    await act(async () => fireEvent.press(await screen.findByText('Restore from a copy')));
    await act(async () => alertButtons(alert).buttons[1].onPress!());
    expect(await screen.findByText("Couldn't restore: The copy was restored, but boom.")).toBeTruthy();
    expect(screen.getByText('Save the copy from before')).toBeTruthy();
    alert.mockRestore();
  });

  it('cancelling the confirm leaves the data alone', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const picked = { name: 'x.db', met: 0, lastPractised: null };
    (pickBackup as jest.Mock).mockResolvedValue(picked);
    await renderRouter(routes, { initialUrl: '/backup' });
    await act(async () => fireEvent.press(await screen.findByText('Restore from a copy')));
    await act(async () => alertButtons(alert).buttons[0].onPress!());
    expect(restoreBackup).not.toHaveBeenCalled();
    expect(discardBackup).toHaveBeenCalledWith(picked);
    alert.mockRestore();
  });

  it('an invalid file is refused before any confirm, with the reason shown', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (pickBackup as jest.Mock).mockRejectedValue(new Error("This file isn't a dizla backup (it isn't a database)."));
    await renderRouter(routes, { initialUrl: '/backup' });
    await act(async () => fireEvent.press(await screen.findByText('Restore from a copy')));
    expect(
      await screen.findByText("This file isn't a dizla backup (it isn't a database). Your progress on this phone is unchanged."),
    ).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
    expect(restoreBackup).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('a cancelled pick does nothing', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (pickBackup as jest.Mock).mockResolvedValue(null);
    await renderRouter(routes, { initialUrl: '/backup' });
    await act(async () => fireEvent.press(await screen.findByText('Restore from a copy')));
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });
});
