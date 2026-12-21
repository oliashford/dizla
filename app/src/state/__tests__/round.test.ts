import { nodeDb } from '../../db/__fixtures__/nodeDb';
import { getKv, initLearner, KV_ROUND, saveGrade, setKv } from '../../db/learner';
import { clearRound, loadRound, startRound, type Round } from '../round';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

async function learner() {
  const db = nodeDb();
  await initLearner(db);
  return db;
}

const LISTEN: Round = { activity: 'listen', topicId: 'restaurant', itemIds: ['i1', 'i2', 'i3'], startedAt: 1000 };

describe('round state (Ruling 20)', () => {
  it('round-trips through kv; nothing answered yet -> every card remains', async () => {
    const db = await learner();
    expect(await loadRound(db)).toBeNull();
    await startRound(db, LISTEN);
    expect(JSON.parse((await getKv(db, KV_ROUND))!)).toEqual(LISTEN);
    expect(await loadRound(db)).toEqual({ round: LISTEN, remaining: ['i1', 'i2', 'i3'] });
  });

  it('resumes at the next unanswered card, counting answers from attempt rows since the start', async () => {
    const db = await learner();
    await startRound(db, LISTEN);
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 999, correct: true }); // before the round
    await saveGrade(db, 'i2', 'hear', { level: 1, due: 1 }, { at: 1000, correct: true });
    // The app killed after saving the same card twice: still one answered card.
    await saveGrade(db, 'i2', 'hear', { level: 1, due: 1 }, { at: 1001, correct: true });
    await saveGrade(db, 'i3', 'say', { level: 1, due: 1 }, { at: 1002, correct: true }); // another skill
    expect(await loadRound(db)).toEqual({ round: LISTEN, remaining: ['i1', 'i3'] });
  });

  it('Vocab rounds count a card answered in either of its skills (understand or say)', async () => {
    const db = await learner();
    const vocab: Round = { activity: 'vocab', topicId: 'mixed', itemIds: ['a', 'b', 'c'], startedAt: 50 };
    await startRound(db, vocab);
    await saveGrade(db, 'a', 'understand', { level: 1, due: 1 }, { at: 60, correct: true });
    await saveGrade(db, 'b', 'say', { level: 1, due: 1 }, { at: 61, correct: false });
    await saveGrade(db, 'c', 'hear', { level: 1, due: 1 }, { at: 62, correct: true });
    expect(await loadRound(db)).toEqual({ round: vocab, remaining: ['c'] });
  });

  it('clears a round with nothing remaining', async () => {
    const db = await learner();
    const speak: Round = { activity: 'speak', topicId: 'travel', itemIds: ['x'], startedAt: 5 };
    await startRound(db, speak);
    await saveGrade(db, 'x', 'say', { level: 3, due: 1 }, { at: 6, correct: true });
    expect(await loadRound(db)).toBeNull();
    expect(await getKv(db, KV_ROUND)).toBeNull();
  });

  it('a new round replaces the saved one; clearRound removes it', async () => {
    const db = await learner();
    await startRound(db, LISTEN);
    const next: Round = { ...LISTEN, activity: 'speak', itemIds: ['i9'], startedAt: 2000 };
    await startRound(db, next);
    expect(await loadRound(db)).toEqual({ round: next, remaining: ['i9'] });
    await clearRound(db);
    expect(await loadRound(db)).toBeNull();
    await clearRound(db); // clearing nothing is fine
  });

  it('refuses to start a malformed round', async () => {
    const db = await learner();
    await expect(startRound(db, { ...LISTEN, itemIds: [] })).rejects.toThrow(/no cards/);
    await expect(startRound(db, { ...LISTEN, activity: 'hear' as never })).rejects.toThrow(/activity/);
    await expect(startRound(db, { ...LISTEN, itemIds: ['a', 'a'] })).rejects.toThrow(/twice/);
    await expect(startRound(db, { ...LISTEN, startedAt: Number.NaN })).rejects.toThrow(/startedAt/);
    expect(await getKv(db, KV_ROUND)).toBeNull();
  });

  it('fails loudly on an unreadable saved round instead of dropping it', async () => {
    const db = await learner();
    await setKv(db, KV_ROUND, '{not json');
    await expect(loadRound(db)).rejects.toThrow(/saved round .* unreadable/);
    await setKv(db, KV_ROUND, JSON.stringify({ skill: 'hear', topicId: 'x', itemIds: ['a'], startedAt: 1 }));
    await expect(loadRound(db)).rejects.toThrow(/activity/);
    expect(await getKv(db, KV_ROUND)).not.toBeNull();
  });
});
