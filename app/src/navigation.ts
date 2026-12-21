/**
 * Routes that live inside the tab navigator but have no tab (e.g. word entries, exercises).
 * expo-router only focuses routes the Tabs layout declares, so every non-tab screen must be
 * listed here; the layout declares each with `href: null`, keeping the tab bar with no new tab.
 */
export const HIDDEN_ROUTES: readonly string[] = [
  'word/[id]',
  'topics/[id]',
  'exercise/listen',
  'exercise/speak',
  'exercise/vocab',
  'backup',
];
