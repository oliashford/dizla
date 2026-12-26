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
  'exercise/sentence',
  'backup',
];

let starts = 0;

/**
 * A token for an exercise's `go` param, new on every call: marks a navigation as an explicit
 * start (Activities, Topics, Mixed, Practise, Continue), so the exercise acts on its params even
 * when they equal the last ones. Back carries no new token, so it never deals (final review M3).
 */
export function startToken(): string {
  starts += 1;
  return `${Date.now()}-${starts}`;
}
