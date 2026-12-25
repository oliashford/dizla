import { act, fireEvent, renderRouter, screen, testRouter, waitFor } from 'expo-router/testing-library';

import RootLayout from '../../app/_layout';
import Home from '../../app/index';
import Activities from '../../app/activities/index';
import Topics from '../../app/topics/index';
import Library from '../../app/library/index';
import Word from '../../app/word/[id]';
import Vocab from '../../app/exercise/vocab';
import { ITEMS, SENTENCES, type Sentence } from '../content/packs';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { getMine, initLearner, markMet, openLearner, saveGrade } from '../db/learner';
import VoiceLab from '../../modules/voice-lab/src/VoiceLabModule';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
/** The engine as a fake: speech never finishes on its own; stop() ends it as interrupted. */
const mockEngine: { listeners: { event: string; fn: (e: object) => void }[]; speaking: string | null } = {
  listeners: [],
  speaking: null,
};
jest.mock('../../modules/voice-lab/src/VoiceLabModule', () => ({
  __esModule: true,
  default: {
    configureAudio: jest.fn(async () => {}),
    getVoiceDetails: jest.fn(async () => []),
    speakSsml: jest.fn(async (id: string) => {
      mockEngine.speaking = id;
    }),
    stop: jest.fn(async () => {
      const id = mockEngine.speaking;
      mockEngine.speaking = null;
      if (id === null) return;
      for (const l of mockEngine.listeners.filter((x) => x.event === 'onDone')) l.fn({ id, interrupted: true });
    }),
    openInstallVoiceData: jest.fn(async () => {}),
    addListener: jest.fn((event: string, fn: (e: object) => void) => {
      const entry = { event, fn };
      mockEngine.listeners.push(entry);
      return { remove: () => (mockEngine.listeners = mockEngine.listeners.filter((x) => x !== entry)) };
    }),
  },
}));

const routes = {
  _layout: RootLayout,
  index: Home,
  'activities/index': Activities,
  'topics/index': Topics,
  'library/index': Library,
  'word/[id]': Word,
  'exercise/vocab': Vocab,
};

const EMENTA = ITEMS.find((i) => i.pt === 'a ementa')!;
const PEDIR = ITEMS.find((i) => i.pt === 'pedir')!;
const PHRASE = ITEMS.find((i) => i.pt === 'a conta, por favor')!;

let db: ReturnType<typeof nodeDb>;

beforeEach(async () => {
  mockEngine.listeners = [];
  mockEngine.speaking = null;
  db = nodeDb();
  await initLearner(db);
  (openLearner as jest.Mock).mockResolvedValue(db);
  jest.clearAllMocks();
  (openLearner as jest.Mock).mockResolvedValue(db);
});

describe('Library', () => {
  it('says so when Mine is empty', async () => {
    await renderRouter(routes, { initialUrl: '/library' });
    expect(await screen.findByText('Nothing here yet. Words appear once an activity shows them to you.')).toBeTruthy();
    expect(screen.getByPlaceholderText('Search English or Portuguese')).toBeTruthy();
    expect(screen.getByLabelText('Search')).toBeTruthy();
  });

  it('lists Mine with English, the ● marker on weak items, and filters by chip, topic and search', async () => {
    await markMet(db, EMENTA.id, 1);
    await markMet(db, PEDIR.id, 2);
    await markMet(db, PHRASE.id, 3);
    for (const skill of ['hear', 'say', 'understand'] as const) {
      await saveGrade(db, PEDIR.id, skill, { level: 3, due: 0 }, { at: 1, correct: true });
    }
    // a ementa: understood well, said badly -> weak. The phrase: never practised -> no marker.
    await saveGrade(db, EMENTA.id, 'understand', { level: 2, due: 0 }, { at: 1, correct: true });
    await saveGrade(db, EMENTA.id, 'say', { level: 1, due: 0 }, { at: 1, correct: false });
    await renderRouter(routes, { initialUrl: '/library' });

    expect(await screen.findByText('a ementa')).toBeTruthy();
    expect(screen.getByText('the menu')).toBeTruthy();
    expect(screen.getByText('pedir')).toBeTruthy();
    expect(screen.getByText('a conta, por favor')).toBeTruthy();
    // Only a ementa (say at level 1); pedir is at level 3 everywhere; the phrase is unpractised.
    expect(screen.getAllByLabelText('needs practice')).toHaveLength(1);

    await act(async () => fireEvent.press(screen.getByText('Verb')));
    expect(screen.queryByText('a ementa')).toBeNull();
    expect(screen.getByText('pedir')).toBeTruthy();

    await act(async () => fireEvent.press(screen.getByText('Other')));
    expect(screen.getByText('a conta, por favor')).toBeTruthy();
    expect(screen.queryByText('pedir')).toBeNull();

    await act(async () => fireEvent.press(screen.getByText('All')));
    await act(async () => fireEvent.changeText(screen.getByPlaceholderText('Search English or Portuguese'), 'menu'));
    expect(screen.getByText('a ementa')).toBeTruthy();
    expect(screen.queryByText('pedir')).toBeNull();

    await act(async () => fireEvent.changeText(screen.getByPlaceholderText('Search English or Portuguese'), ''));
    await act(async () => fireEvent.press(screen.getByText('Topic ▾')));
    await act(async () => fireEvent.press(screen.getByText('Neighbours and social')));
    expect(screen.getByText('No words match.')).toBeTruthy();
  });

  it('opens a word entry when a row is tapped', async () => {
    await markMet(db, EMENTA.id, 1);
    await renderRouter(routes, { initialUrl: '/library' });
    await act(async () => fireEvent.press(await screen.findByText('a ementa')));
    expect(screen).toHavePathname(`/word/${EMENTA.id}`);
  });

  it('names saved words that are no longer in any topic, rather than dropping them', async () => {
    await markMet(db, EMENTA.id, 1);
    await markMet(db, 'o-renamed-word', 2);
    await renderRouter(routes, { initialUrl: '/library' });
    expect(await screen.findByText("1 saved word is not in this version's topics: o-renamed-word")).toBeTruthy();
    expect(screen.getByText('a ementa')).toBeTruthy();
  });

  it('shows a loud error when the learner database cannot open', async () => {
    (openLearner as jest.Mock).mockRejectedValue(new Error('Could not open your learning data (learner.db): disk full'));
    await renderRouter(routes, { initialUrl: '/library' });
    expect(
      await screen.findByText(
        'Could not open your learning data (learner.db): disk full. Close and reopen dizla. If it keeps happening, tell Oli.',
      ),
    ).toBeTruthy();
  });
});

describe('Word entry', () => {
  it('shows a real pack item: Portuguese, English, topics, Hear it and dots', async () => {
    expect(EMENTA.id).toBe('a-ementa');
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    expect(await screen.findByText('a ementa')).toBeTruthy();
    expect(screen.getByText('the menu')).toBeTruthy();
    expect(screen.getByText('in topic: Shops and services')).toBeTruthy();
    // The word's own ▶︎ comes first; each example sentence has its own after it.
    expect(screen.getAllByText('▶︎ Hear it')[0]).toBeTruthy();
    expect(screen.getByText('How well you know it')).toBeTruthy();
    expect(await screen.findByText('Hearing it')).toBeTruthy();
    expect(screen.getByText('Saying it')).toBeTruthy();
    expect(screen.getByText('Understanding it')).toBeTruthy();
    expect(screen.getAllByText('○○○○')).toHaveLength(3);
    expect(screen.getByText('Practise this word')).toBeTruthy();
  });

  it('does not add the item to Mine when opened', async () => {
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    await screen.findByText('Hearing it');
    expect(await getMine(db)).toEqual(new Set());
  });

  it('shows levels and the recorded mistakes', async () => {
    await saveGrade(db, EMENTA.id, 'hear', { level: 3, due: 0, lastWrong: 'the many' }, { at: 1, correct: false });
    await saveGrade(db, EMENTA.id, 'say', { level: 1, due: 0, lastWrong: 'a imenta' }, { at: 1, correct: false });
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    expect(await screen.findByText('●●●○')).toBeTruthy();
    expect(screen.getByText('you typed "the many"')).toBeTruthy();
    expect(screen.getByText('●○○○')).toBeTruthy();
    expect(screen.getByText('you said "a imenta"')).toBeTruthy();
  });

  it('says so for an id that is not in any topic', async () => {
    await renderRouter(routes, { initialUrl: '/word/no-such-word' });
    expect(await screen.findByText('No word with id "no-such-word" in this version of dizla.')).toBeTruthy();
  });

  it('shows "No pt-PT voice installed" and Install voice when there is no voice', async () => {
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    await act(async () => fireEvent.press((await screen.findAllByText('▶︎ Hear it'))[0]));
    expect(await screen.findByText('No pt-PT voice installed')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('Install voice')));
    expect(VoiceLab.openInstallVoiceData).toHaveBeenCalledTimes(1);
    expect(VoiceLab.speakSsml).not.toHaveBeenCalled();
  });

  it('does not carry the no-voice notice over to another word', async () => {
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    await act(async () => fireEvent.press((await screen.findAllByLabelText('Hear it'))[0]));
    expect(await screen.findByText('No pt-PT voice installed')).toBeTruthy();
    await testRouter.navigate(`/word/${PEDIR.id}`);
    expect(await screen.findByText('pedir')).toBeTruthy();
    expect(screen.queryByText('No pt-PT voice installed')).toBeNull();
  });

  it('shows ▶︎ as busy while speaking, and stops speech on leaving the entry', async () => {
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValueOnce([
      { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false },
    ]);
    await renderRouter(routes, { initialUrl: '/library' });
    await testRouter.navigate('/word/a-ementa');
    await act(async () => fireEvent.press((await screen.findAllByLabelText('Hear it'))[0]));
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalled());
    expect(VoiceLab.speakSsml).toHaveBeenCalledWith(expect.any(String), '<speak>a ementa</speak>', 'pt-voice', 1.0);
    expect(screen.getAllByLabelText('Hear it')[0].props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    expect(VoiceLab.stop).not.toHaveBeenCalled();
    await testRouter.navigate('/library');
    expect(VoiceLab.stop).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockEngine.listeners).toHaveLength(0));
  });

  it('does not stop the engine on leaving when nothing is playing', async () => {
    await renderRouter(routes, { initialUrl: '/library' });
    await testRouter.navigate('/word/a-ementa');
    await screen.findByText('Hearing it');
    await testRouter.navigate('/library');
    expect(VoiceLab.stop).not.toHaveBeenCalled();
  });

  it('Practise this word opens a 1-item Vocab round', async () => {
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    await act(async () => fireEvent.press(await screen.findByText('Practise this word')));
    expect(screen).toHavePathname('/exercise/vocab');
    expect(screen).toHaveSearchParams({ item: 'a-ementa', go: expect.any(String) });
    expect(await screen.findByText('Shops and services · card 1 of 1')).toBeTruthy();
  });

  it('has Back to where it was opened from, and ⌂ to Home', async () => {
    await renderRouter(routes, { initialUrl: '/library' });
    await testRouter.navigate('/word/a-ementa');
    await act(async () => fireEvent.press(await screen.findByLabelText('Back')));
    expect(screen).toHavePathname('/library');
    await testRouter.navigate('/word/a-ementa');
    await act(async () => fireEvent.press(await screen.findByLabelText('Home')));
    expect(screen).toHavePathname('/');
  });
});

describe('Word entry examples', () => {
  /** The shipped sentences are swapped for these here, and put back after each test. */
  const example = (n: number, teaches: string): Sentence => ({
    id: `s-example-${n}`,
    pt: `Frase número ${n} aqui.`,
    en: `Sentence number ${n} here.`,
    teaches: [teaches],
    topicId: 'shops-services',
    band: 'short',
  });
  const shipped = [...SENTENCES];
  afterEach(() => SENTENCES.splice(0, SENTENCES.length, ...shipped));

  it('word page lists up to 5 example sentences with pt, en and a ▶︎ each', async () => {
    SENTENCES.splice(0, SENTENCES.length, example(0, PEDIR.id), ...[1, 2, 3, 4, 5, 6].map((n) => example(n, EMENTA.id)));
    (VoiceLab.getVoiceDetails as jest.Mock).mockResolvedValueOnce([
      { id: 'pt-voice', name: 'pt-voice', language: 'pt-PT', quality: 400, networkRequired: false, notInstalled: false },
    ]);
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    expect(await screen.findByText('Examples')).toBeTruthy();
    // This word's sentences only, the first five, in order.
    expect(screen.getAllByText(/^Frase número/).map((n) => n.props.children)).toEqual([1, 2, 3, 4, 5].map((n) => `Frase número ${n} aqui.`));
    expect(screen.getAllByText(/^Sentence number/).map((n) => n.props.children)).toEqual([1, 2, 3, 4, 5].map((n) => `Sentence number ${n} here.`));
    expect(screen.getByText('Frase número 1 aqui.').props.accessibilityLanguage).toBe('pt-PT');
    // The word's own ▶︎, then one per sentence.
    const buttons = screen.getAllByLabelText('Hear it');
    expect(buttons).toHaveLength(6);
    await act(async () => fireEvent.press(buttons[2]));
    await waitFor(() => expect(VoiceLab.speakSsml).toHaveBeenCalled());
    expect(VoiceLab.speakSsml).toHaveBeenCalledWith(expect.any(String), '<speak>Frase número 2 aqui.</speak>', 'pt-voice', 1.0);
    await act(async () => void (await VoiceLab.stop()));
  });

  it('word page with no sentences shows no Examples heading', async () => {
    SENTENCES.splice(0, SENTENCES.length, example(0, PEDIR.id));
    await renderRouter(routes, { initialUrl: '/word/a-ementa' });
    await screen.findByText('Hearing it');
    expect(screen.queryByText('Examples')).toBeNull();
  });
});
