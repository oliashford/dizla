import { nodeDb } from '../__fixtures__/nodeDb';
import { answeredSince, attemptsSince, getKv, getMine, getStates, histories, initLearner, KV_ROUND, lastAttempt, markMet, saveGrade, SCHEMA_VERSION, setKv, updateGrade } from '../learner';
import { V1_SCHEMA } from '../__fixtures__/v1Schema';
import { V2_SCHEMA } from '../__fixtures__/v2Schema';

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

  it('updateGrade replaces that attempt row and the state; no second row; a wrong row changes nothing', async () => {
    const db = await learner();
    const id = await saveGrade(db, 'i1', 'hear', { level: 0, due: 2000, lastWrong: 'bread' }, { at: 20, correct: false, heard: 'bread' });
    await updateGrade(db, id, 'i1', 'hear', { level: 3, due: 9000 }, { at: 20, correct: true, heard: 'bread' });
    expect(await getStates(db)).toEqual(new Map([['i1', { hear: { level: 3, due: 9000 } }]]));
    expect(db.raw.prepare('SELECT id, at, correct, heard, helped FROM attempt').all()).toEqual([{ id, at: 20, correct: 1, heard: 'bread', helped: 0 }]);
    await expect(updateGrade(db, id, 'i1', 'say', { level: 1, due: 1 }, { at: 20, correct: true })).rejects.toThrow(/no attempt/);
    await expect(updateGrade(db, id + 1, 'i1', 'hear', { level: 1, due: 1 }, { at: 20, correct: true })).rejects.toThrow(/no attempt/);
    await expect(updateGrade(db, id, 'i1', 'hear', { level: 1, due: 1 }, { at: 20, correct: true, helped: true })).rejects.toThrow(/helped/);
    expect(await getStates(db)).toEqual(new Map([['i1', { hear: { level: 3, due: 9000 } }]]));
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

  it('answeredSince with stepped: only attempts with a ladder step count (P22: a Say credit, step NULL, answers no card)', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'say', { level: 1, due: 1 }, { at: 100, correct: true, step: 2, sentenceId: 's1' });
    await saveGrade(db, 'i2', 'say', { level: 0, due: 1 }, { at: 110, correct: false, heard: 'x', sentenceId: 's1' }); // a credit
    expect(await answeredSince(db, 'say', ['i1', 'i2'], 100, { stepped: true })).toEqual(new Set(['i1']));
    // Without it (word drills), any attempt counts.
    expect(await answeredSince(db, 'say', ['i1', 'i2'], 100)).toEqual(new Set(['i1', 'i2']));
  });

  it('attemptsSince with stepped: only attempts with a ladder step (P22: a Say credit is no answer to a card)', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'say', { level: 1, due: 1 }, { at: 100, correct: true, step: 1, sentenceId: 's1' });
    await saveGrade(db, 'i1', 'say', { level: 0, due: 1 }, { at: 110, correct: false, heard: 'x', sentenceId: 's2' }); // a credit
    expect(await attemptsSince(db, ['say'], ['i1'], 100, { stepped: true })).toEqual([{ itemId: 'i1', skill: 'say', at: 100, correct: true }]);
    expect(await attemptsSince(db, ['say'], ['i1'], 100)).toHaveLength(2);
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

  it('a fresh database is at schema version 3, with attempt.helped defaulting to 0', async () => {
    const db = await learner();
    expect(SCHEMA_VERSION).toBe(3);
    expect(db.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    const cols = db.raw.prepare(`SELECT name, dflt_value, "notnull" FROM pragma_table_info('attempt') WHERE name = 'helped'`).all();
    expect(cols).toEqual([{ name: 'helped', dflt_value: '0', notnull: 1 }]);
    expect(() => db.raw.exec(`INSERT INTO attempt (item_id, skill, at, correct, helped) VALUES ('i1', 'hear', 1, 0, 2)`)).toThrow(/CHECK/);
  });

  it('migrates a v1 database to v3, keeping every row (old attempts are not helped, no step or sentence)', async () => {
    const db = nodeDb();
    db.raw.exec(V1_SCHEMA);
    db.raw.exec(`INSERT INTO mine VALUES ('i1', 5);
      INSERT INTO skill VALUES ('i1', 'hear', 2, 100, 'train');
      INSERT INTO attempt (item_id, skill, at, correct, heard) VALUES ('i1', 'hear', 10, 0, 'train');
      INSERT INTO kv VALUES ('k', 'v');`);
    await initLearner(db);
    expect(db.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    expect(db.raw.prepare('SELECT item_id, skill, at, correct, heard, helped, step, sentence_id FROM attempt').all()).toEqual([
      { item_id: 'i1', skill: 'hear', at: 10, correct: 0, heard: 'train', helped: 0, step: null, sentence_id: null },
    ]);
    expect(await getStates(db)).toEqual(new Map([['i1', { hear: { level: 2, due: 100, lastWrong: 'train' } }]]));
    expect(await getMine(db)).toEqual(new Set(['i1']));
    expect(await getKv(db, 'k')).toBe('v');
    await initLearner(db); // idempotent
    expect(db.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
  });

  it('migrates a v2 database with attempts to v3, keeping every row with NULL step and sentence (Review Focus 2)', async () => {
    const db = nodeDb();
    db.raw.exec(V2_SCHEMA);
    db.raw.exec(`INSERT INTO mine VALUES ('i1', 5);
      INSERT INTO skill VALUES ('i1', 'say', 1, 100, NULL);
      INSERT INTO attempt (item_id, skill, at, correct, heard, helped) VALUES ('i1', 'say', 10, 1, 'eu', 0);
      INSERT INTO attempt (item_id, skill, at, correct, heard, helped) VALUES ('i1', 'say', 20, 0, NULL, 1);
      INSERT INTO kv VALUES ('k', 'v');`);
    await initLearner(db);
    expect(db.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    expect(db.raw.prepare('SELECT id, item_id, skill, at, correct, heard, helped, step, sentence_id FROM attempt ORDER BY id').all()).toEqual([
      { id: 1, item_id: 'i1', skill: 'say', at: 10, correct: 1, heard: 'eu', helped: 0, step: null, sentence_id: null },
      { id: 2, item_id: 'i1', skill: 'say', at: 20, correct: 0, heard: null, helped: 1, step: null, sentence_id: null },
    ]);
    expect(await getStates(db)).toEqual(new Map([['i1', { say: { level: 1, due: 100 } }]]));
    expect(await getMine(db)).toEqual(new Set(['i1']));
    expect(await getKv(db, 'k')).toBe('v');
    const id = await saveGrade(db, 'i1', 'say', { level: 2, due: 200 }, { at: 30, correct: true, step: 1, sentenceId: 's-x' });
    expect(db.raw.prepare('SELECT step, sentence_id FROM attempt WHERE id = ?').get(id)).toEqual({ step: 1, sentence_id: 's-x' });
    expect(() => db.raw.exec(`INSERT INTO attempt (item_id, skill, at, correct, step) VALUES ('i1', 'hear', 1, 0, 4)`)).toThrow(/CHECK/);
  });

  it('leaves an already-v3 database untouched', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 10, correct: true, step: 2, sentenceId: 's-a' });
    const before = db.raw.prepare(`SELECT sql FROM sqlite_master ORDER BY name`).all();
    await initLearner(db);
    expect(db.raw.prepare(`SELECT sql FROM sqlite_master ORDER BY name`).all()).toEqual(before);
    expect(db.raw.prepare('SELECT step, sentence_id FROM attempt').all()).toEqual([{ step: 2, sentence_id: 's-a' }]);
  });

  it('saveGrade and updateGrade write step and sentence; absent means NULL', async () => {
    const db = await learner();
    const a = await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 10, correct: true, step: 0, sentenceId: 's-a' });
    const b = await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 20, correct: true });
    expect(db.raw.prepare('SELECT step, sentence_id FROM attempt ORDER BY id').all()).toEqual([
      { step: 0, sentence_id: 's-a' },
      { step: null, sentence_id: null },
    ]);
    await updateGrade(db, b, 'i1', 'hear', { level: 2, due: 1 }, { at: 20, correct: false, step: 3, sentenceId: 's-b' });
    await updateGrade(db, a, 'i1', 'hear', { level: 2, due: 1 }, { at: 10, correct: false });
    expect(db.raw.prepare('SELECT step, sentence_id FROM attempt ORDER BY id').all()).toEqual([
      { step: null, sentence_id: null },
      { step: 3, sentence_id: 's-b' },
    ]);
  });

  it('saveGrade records helped when asked, 0 otherwise; a helped answer is never also correct', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'hear', { level: 0, due: 1 }, { at: 10, correct: false, heard: 'bill', helped: true });
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 20, correct: true, heard: 'bill' });
    expect(db.raw.prepare('SELECT at, correct, helped FROM attempt ORDER BY id').all()).toEqual([
      { at: 10, correct: 0, helped: 1 },
      { at: 20, correct: 1, helped: 0 },
    ]);
    await expect(saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 30, correct: true, helped: true })).rejects.toThrow(
      /helped answer cannot also be correct/,
    );
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM attempt').get()).toEqual({ n: 2 });
  });

  it('attemptsSince marks helped answers', async () => {
    const db = await learner();
    await saveGrade(db, 'i1', 'hear', { level: 0, due: 1 }, { at: 10, correct: false, helped: true });
    await saveGrade(db, 'i2', 'hear', { level: 0, due: 1 }, { at: 20, correct: false });
    expect(await attemptsSince(db, ['hear'], ['i1', 'i2'], 0)).toEqual([
      { itemId: 'i1', skill: 'hear', at: 10, correct: false, helped: true },
      { itemId: 'i2', skill: 'hear', at: 20, correct: false },
    ]);
  });

  it('lastAttempt: the latest attempt of an item in a skill, or null', async () => {
    const db = await learner();
    expect(await lastAttempt(db, 'i1', 'hear')).toBeNull();
    await saveGrade(db, 'i1', 'hear', { level: 0, due: 1 }, { at: 10, correct: false, helped: true });
    await saveGrade(db, 'i1', 'say', { level: 1, due: 1 }, { at: 30, correct: true });
    expect(await lastAttempt(db, 'i1', 'hear')).toEqual({ at: 10, correct: false, helped: true });
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 20, correct: true });
    expect(await lastAttempt(db, 'i1', 'hear')).toEqual({ at: 20, correct: true, helped: false });
  });

  describe('histories', () => {
    // Local calendar times, so the day boundaries hold in any TZ the tests run in.
    const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
    const ok = (db: Awaited<ReturnType<typeof learner>>, id: string, when: number, step?: 0 | 1 | 2 | 3, extra: { helped?: boolean; correct?: boolean; sentenceId?: string } = {}) =>
      saveGrade(db, id, 'say', { level: 1, due: 1 }, {
        at: when, correct: extra.correct ?? extra.helped !== true, ...(extra.helped ? { helped: true } : {}),
        ...(step === undefined ? {} : { step }), ...(extra.sentenceId === undefined ? {} : { sentenceId: extra.sentenceId }),
      });

    it('two correct step-1 answers: correct 2, recallDays 0; a helped answer does not count', async () => {
      const db = await learner();
      await ok(db, 'i1', at(1, 9), 1);
      await ok(db, 'i1', at(2, 9), 1);
      await ok(db, 'i1', at(3, 9), 1, { helped: true });
      await ok(db, 'i1', at(3, 10), 2, { helped: true });
      expect((await histories(db, 'say', ['i1'])).get('i1')).toEqual({ attempts: 4, correct: 2, recallDays: 0, lastSentence: null });
    });

    it('step-2 recall days: two on the same local day count once, on two days twice', async () => {
      const db = await learner();
      await ok(db, 'same', at(5, 0), 2);
      await ok(db, 'same', at(5, 23), 2);
      await ok(db, 'two', at(5, 23), 2);
      await ok(db, 'two', at(6, 0), 2);
      await ok(db, 'two', at(7, 9), 2, { correct: false });
      const h = await histories(db, 'say', ['same', 'two']);
      expect(h.get('same')).toEqual({ attempts: 2, correct: 2, recallDays: 1, lastSentence: null });
      expect(h.get('two')).toEqual({ attempts: 3, correct: 2, recallDays: 2, lastSentence: null });
    });

    it('NULL-step (word drill, pre-v3) correct answers count toward correct but not recall days (P10); nor do steps 0 and 3', async () => {
      const db = await learner();
      await ok(db, 'i1', at(1, 9));
      await ok(db, 'i1', at(2, 9));
      await ok(db, 'i2', at(1, 9), 3);
      await ok(db, 'i2', at(2, 9), 0);
      const h = await histories(db, 'say', ['i1', 'i2']);
      expect(h.get('i1')).toEqual({ attempts: 2, correct: 2, recallDays: 0, lastSentence: null });
      expect(h.get('i2')).toEqual({ attempts: 2, correct: 2, recallDays: 0, lastSentence: null });
    });

    it('P22: a NULL-step wrong answer (a Say credit) counts as an attempt but moves neither correct nor recall days', async () => {
      const db = await learner();
      await ok(db, 'i1', at(1, 9), 2);
      await ok(db, 'i1', at(2, 9), undefined, { correct: false, sentenceId: 's-x' });
      expect((await histories(db, 'say', ['i1'])).get('i1')).toEqual({ attempts: 2, correct: 1, recallDays: 1, lastSentence: 's-x' });
      await ok(db, 'i2', at(1, 9), undefined, { correct: false });
      expect((await histories(db, 'say', ['i2'])).get('i2')).toEqual({ attempts: 1, correct: 0, recallDays: 0, lastSentence: null });
    });

    it('only this skill and these items; lastSentence is the latest attempt by (at, id), even if NULL', async () => {
      const db = await learner();
      await ok(db, 'i1', at(1, 9), 1, { sentenceId: 's-a' });
      await ok(db, 'i1', at(1, 9), 1, { sentenceId: 's-b' }); // same at, later id
      await ok(db, 'i2', at(1, 9), 1, { sentenceId: 's-c' });
      await ok(db, 'i2', at(2, 9), 1); // latest has no sentence
      await ok(db, 'i3', at(1, 9), 1, { sentenceId: 's-d' }); // not asked for
      await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: at(3, 9), correct: true, sentenceId: 's-z' }); // other skill
      const h = await histories(db, 'say', ['i1', 'i2', 'i4']);
      expect([...h.keys()].sort()).toEqual(['i1', 'i2']);
      expect(h.get('i1')?.lastSentence).toBe('s-b');
      expect(h.get('i1')?.attempts).toBe(2);
      expect(h.get('i2')?.lastSentence).toBeNull();
      expect(await histories(db, 'say', [])).toEqual(new Map());
    });
  });
});
