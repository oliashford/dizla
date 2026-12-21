import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, testRouter } from 'expo-router/testing-library';

import RootLayout from '../../app/_layout';
import Home from '../../app/index';
import Activities from '../../app/activities/index';
import Topics from '../../app/topics/index';
import Library from '../../app/library/index';
import { nodeDb } from '../db/__fixtures__/nodeDb';
import { initLearner, openLearner } from '../db/learner';

// The real layout declares HIDDEN_ROUTES with href: null; add a test-only one.
jest.mock('../navigation', () => ({ HIDDEN_ROUTES: ['hidden'] }));
// The layout's dev-only dictionary check needs the native database; not under test here.
jest.mock('../db/devCheck', () => ({ logDictionaryCheck: jest.fn() }));
// The screens read the learner db: an empty in-memory one.
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../db/learner', () => ({ ...jest.requireActual('../db/learner'), openLearner: jest.fn() }));

beforeEach(async () => {
  const db = nodeDb();
  await initLearner(db);
  (openLearner as jest.Mock).mockResolvedValue(db);
});

/** Stands in for a non-tab screen (e.g. a word entry or an exercise) reached from a tab. */
function Hidden() {
  return <Text>hidden route</Text>;
}

const routes = {
  _layout: RootLayout,
  index: Home,
  'activities/index': Activities,
  'topics/index': Topics,
  'library/index': Library,
  hidden: Hidden,
};

/**
 * The tab bar's visible buttons, in order. React Navigation labels each one "<Label>, tab, n of m";
 * an href:null route renders no button at all.
 */
function tabLabels() {
  return screen.getAllByLabelText(/, tab, \d+ of \d+$/).map((tab) => ({
    label: (tab.props.accessibilityLabel as string).split(',')[0],
    selected: tab.props.accessibilityState?.selected === true,
  }));
}

describe('navigation', () => {
  it('opens on Home with exactly the three tabs visible and none lit', async () => {
    await renderRouter(routes);
    expect(screen).toHavePathname('/');
    expect(await screen.findByText('Olá')).toBeTruthy();

    const tabs = tabLabels();
    expect(tabs.map((t) => t.label)).toEqual(['Activities', 'Topics', 'Library']);
    expect(tabs.every((t) => !t.selected)).toBe(true);
  });

  it('lights the tab you are on', async () => {
    await renderRouter(routes);
    await testRouter.navigate('/library');
    expect(tabLabels().filter((t) => t.selected).map((t) => t.label)).toEqual(['Library']);
  });

  it('⌂ on a tab goes back to Home', async () => {
    await renderRouter(routes, { initialUrl: '/topics' });
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Home'));
    });
    expect(screen).toHavePathname('/');
  });

  it('back from a hidden screen returns to the tab it was opened from', async () => {
    await renderRouter(routes);
    await testRouter.navigate('/library');
    await testRouter.navigate('/hidden');
    expect(screen.getByText('hidden route')).toBeTruthy();
    expect(tabLabels().map((t) => t.label)).toEqual(['Activities', 'Topics', 'Library']);
    await testRouter.back('/library');
  });
});
