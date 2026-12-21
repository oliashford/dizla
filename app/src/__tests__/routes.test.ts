/// <reference types="node" />
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { HIDDEN_ROUTES } from '../navigation';

const APP_DIR = join(__dirname, '../../app');

/** Route names (expo-router style, e.g. 'word/[id]') of every screen file under app/app. */
function routeNames(dir = APP_DIR): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeNames(path);
    if (!/\.tsx?$/.test(name) || name.startsWith('_')) return [];
    return [relative(APP_DIR, path).replace(/\.tsx?$/, '')];
  });
}

/** Declared explicitly in app/_layout.tsx: Home and the three tabs. */
const DECLARED = ['index', 'activities/index', 'topics/index', 'library/index'];

describe('HIDDEN_ROUTES', () => {
  it('lists every non-tab screen file, and nothing else', () => {
    const hidden = routeNames().filter((r) => !DECLARED.includes(r)).sort();
    expect([...HIDDEN_ROUTES].sort()).toEqual(hidden);
  });

  it('includes the word entry and the Vocab placeholder', () => {
    expect(HIDDEN_ROUTES).toEqual(expect.arrayContaining(['word/[id]', 'exercise/vocab']));
  });
});
