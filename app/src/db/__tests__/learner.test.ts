import { nodeDb } from '../__fixtures__/nodeDb';
import { answeredSince, attemptsSince, getKv, getMine, getStates, initLearner, KV_ROUND, markMet, saveGrade, setKv } from '../learner';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

async function learner() {
  const db = nodeDb();
  await initLearner(db);
  return db;
}

describe('learner db', () => {
  it('creates the four tables and is idempotent', async () => {
    const db = await learner();
    await initLearner(db);
    const tables = db.raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all();
    expect(tables.map((t) => t.name as string)).toEqual(['attempt', 'kv', 'mine', 'skill', 'sqlite_sequence']);
  });

  it('refuses a database from a newer schema', async () => {
    const db = nodeDb();
    db.raw.exec('PRAGMA user_version = 99');
    await expect(initLearner(db)).rejects.toThrow(/schema version 99/);
  });

  it('markMet adds to Mine once, keeping the first time', async () => {
    const db = await learner();
    await markMet(db, 'o-comboio', 100);
    await markMet(db, 'o-comboio', 200);
    expect(await getMine(db)).toEqual(new Set(['o-comboio']));
    expect(db.raw.prepare('SELECT met_at FROM mine').get()).toEqual({ met_at: 100 });
  });

  it('saveGrade upserts the skill state and logs the attempt', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1000 }, { at: 10, correct: true });
    await saveGrade(db, 'i1', 'hear', { level: 0, due: 2000, lastWrong: 'bread' }, { at: 20, correct: false, heard: 'bread' });
    await saveGrade(db, 'i1', 'say', { level: 1, due: 3000 }, { at: 30, correct: true });
    expect(await getStates(db)).toEqual(
      new Map([['i1', { hear: { level: 0, due: 2000, lastWrong: 'bread' }, say: { level: 1, due: 3000 } }]]),
    );
    expect(db.raw.prepare('SELECT item_id, skill, at, correct, heard FROM attempt ORDER BY id').all()).toEqual([
      { item_id: 'i1', skill: 'hear', at: 10, correct: 1, heard: null },
      { item_id: 'i1', skill: 'hear', at: 20, correct: 0, heard: 'bread' },
      { item_id: 'i1', skill: 'say', at: 30, correct: 1, heard: null },
    ]);
  });

  it('saveGrade is one transaction: a failed attempt insert leaves the state unchanged', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1000 }, { at: 10, correct: true });
    db.raw.exec(`CREATE TRIGGER boom BEFORE INSERT ON attempt BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    await expect(saveGrade(db, 'i1', 'hear', { level: 2, due: 5000 }, { at: 20, correct: true })).rejects.toThrow(/boom/);
    expect(await getStates(db)).toEqual(new Map([['i1', { hear: { level: 1, due: 1000 } }]]));
  });

  it('answeredSince: items of the round with an attempt in this skill at or after the start (Ruling 20)', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 99, correct: true }); // before the round
    await saveGrade(db, 'i2', 'hear', { level: 1, due: 1 }, { at: 100, correct: true }); // at the start
    await saveGrade(db, 'i2', 'hear', { level: 2, due: 1 }, { at: 150, correct: true }); // twice: still one card
    await saveGrade(db, 'i3', 'say', { level: 1, due: 1 }, { at: 120, correct: true }); // other skill
    await saveGrade(db, 'i4', 'hear', { level: 0, due: 1 }, { at: 130, correct: false, heard: 'x' }); // wrong counts
    await saveGrade(db, 'i9', 'hear', { level: 1, due: 1 }, { at: 140, correct: true }); // not in the round
    expect(await answeredSince(db, 'hear', ['i1', 'i2', 'i3', 'i4', 'i5'], 100)).toEqual(new Set(['i2', 'i4']));
    expect(await answeredSince(db, 'hear', [], 0)).toEqual(new Set());
  });

  it('attemptsSince: the answers in these skills to these items at or after the start, oldest first', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'understand', { level: 1, due: 1 }, { at: 99, correct: true }); // before the round
    await saveGrade(db, 'i2', 'say', { level: 0, due: 1 }, { at: 110, correct: false });
    await saveGrade(db, 'i1', 'understand', { level: 2, due: 1 }, { at: 100, correct: true }); // at the start
    await saveGrade(db, 'i2', 'hear', { level: 1, due: 1 }, { at: 120, correct: true }); // other skill
    await saveGrade(db, 'i9', 'say', { level: 1, due: 1 }, { at: 130, correct: true }); // not in the round
    expect(await attemptsSince(db, ['understand', 'say'], ['i1', 'i2'], 100)).toEqual([
      { itemId: 'i1', skill: 'understand', at: 100, correct: true },
      { itemId: 'i2', skill: 'say', at: 110, correct: false },
    ]);
    expect(await attemptsSince(db, ['say'], [], 0)).toEqual([]);
  });

  it('getKv/setKv store and overwrite values', async () => {
    const db = await learner();
    expect(await getKv(db, KV_ROUND)).toBeNull();
    await setKv(db, KV_ROUND, '{"a":1}');
    await setKv(db, KV_ROUND, '{"a":2}');
    expect(await getKv(db, KV_ROUND)).toBe('{"a":2}');
  });
});
