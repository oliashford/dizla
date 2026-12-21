import { ITEMS } from '../../content/packs';
import { nodeDb } from '../../db/__fixtures__/nodeDb';
import { initLearner, markMet, saveGrade } from '../../db/learner';
import { findOrphans, orphanNotice } from '../integrity';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

describe('startup integrity check (Ruling 19)', () => {
  it('names every mine and skill item id that resolves to no pack item, once, sorted', async () => {
    const db = nodeDb();
    await initLearner(db);
    await markMet(db, ITEMS[0].id, 1);
    await markMet(db, 'zz-gone', 1);
    await saveGrade(db, ITEMS[1].id, 'hear', { level: 1, due: 1 }, { at: 1, correct: true });
    await saveGrade(db, 'aa-renamed', 'say', { level: 1, due: 1 }, { at: 1, correct: true });
    await saveGrade(db, 'zz-gone', 'hear', { level: 1, due: 1 }, { at: 1, correct: true });
    expect(await findOrphans(db, ITEMS)).toEqual(['aa-renamed', 'zz-gone']);
    // Reported, never deleted.
    expect(db.raw.prepare(`SELECT count(*) AS n FROM mine WHERE item_id = 'zz-gone'`).get()).toEqual({ n: 1 });
  });

  it('finds nothing in clean data', async () => {
    const db = nodeDb();
    await initLearner(db);
    await markMet(db, ITEMS[0].id, 1);
    expect(await findOrphans(db, ITEMS)).toEqual([]);
  });

  it('words the notice for one and for several', () => {
    expect(orphanNotice(['a'])).toBe(
      "Learning data for 1 item isn't in this version of dizla: a. It's kept, not deleted. Tell Oli.",
    );
    expect(orphanNotice(['a', 'b'])).toBe(
      "Learning data for 2 items isn't in this version of dizla: a, b. It's kept, not deleted. Tell Oli.",
    );
  });
});
