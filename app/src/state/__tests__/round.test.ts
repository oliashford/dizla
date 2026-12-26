import { nodeDb } from '../../db/__fixtures__/nodeDb';
import { getKv, initLearner, KV_ROUND, saveGrade, setKv } from '../../db/learner';
import { ITEMS as PACK_ITEMS, sentencesFor } from '../../content/packs';
import { item } from '../../learn/__fixtures__/item';
import { cardSkills, clearRound, loadRound, startRound, type Round } from '../round';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

async function learner() {
  const db = nodeDb();
  await initLearner(db);
  return db;
}

/** The items this "version" has. */
const ITEMS = ['i1', 'i2', 'i3', 'i9', 'a', 'b', 'c', 'x'].map((id) => item({ id, pt: id }));
const load = (db: ReturnType<typeof nodeDb>) => loadRound(db, ITEMS);
/** loadRound's result for a round with no skipped cards. */
const offered = (round: Round, remaining: string[]) => ({
  resumed: { round, remaining, unknown: [], answered: round.itemIds.length - remaining.length, total: round.itemIds.length },
  note: null,
});
const NONE = { resumed: null, note: null };

const LISTEN: Round = { activity: 'listen', topicId: 'restaurant', itemIds: ['i1', 'i2', 'i3'], startedAt: 1000 };

describe('round state (Ruling 20)', () => {
  it('round-trips through kv; nothing answered yet -> every card remains', async () => {
    const db = await learner();
    expect(await load(db)).toEqual(NONE);
    await startRound(db, LISTEN);
    expect(JSON.parse((await getKv(db, KV_ROUND))!)).toEqual(LISTEN);
    expect(await load(db)).toEqual(offered(LISTEN, ['i1', 'i2', 'i3']));
  });

  it('resumes at the next unanswered card, counting answers from attempt rows since the start', async () => {
    const db = await learner();
    await startRound(db, LISTEN);
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 999, correct: true }); // before the round
    await saveGrade(db, 'i2', 'hear', { level: 1, due: 1 }, { at: 1000, correct: true });
    // The app killed after saving the same card twice: still one answered card.
    await saveGrade(db, 'i2', 'hear', { level: 1, due: 1 }, { at: 1001, correct: true });
    await saveGrade(db, 'i3', 'say', { level: 1, due: 1 }, { at: 1002, correct: true }); // another skill
    expect(await load(db)).toEqual(offered(LISTEN, ['i1', 'i3']));
  });

  it('Vocab rounds keep each card\'s skill and count a card answered only in that skill (Ruling 34)', async () => {
    const db = await learner();
    const vocab: Round = { activity: 'vocab', topicId: 'mixed', itemIds: ['a', 'b', 'c', 'x'], skills: ['say', 'say', 'understand', 'understand'], startedAt: 50 };
    await startRound(db, vocab);
    expect(JSON.parse((await getKv(db, KV_ROUND))!)).toEqual(vocab);
    await saveGrade(db, 'a', 'say', { level: 1, due: 1 }, { at: 60, correct: true });
    await saveGrade(db, 'b', 'understand', { level: 1, due: 1 }, { at: 61, correct: false }); // not b's skill
    await saveGrade(db, 'c', 'understand', { level: 1, due: 1 }, { at: 62, correct: true });
    expect(await load(db)).toEqual(offered(vocab, ['b', 'x']));
    expect(cardSkills(vocab)).toEqual(['say', 'say', 'understand', 'understand']);
  });

  it('a Vocab round saved without skills is read as index-alternating, starting with understand', async () => {
    const db = await learner();
    const vocab: Round = { activity: 'vocab', topicId: 'mixed', itemIds: ['a', 'b', 'c'], startedAt: 50 };
    await startRound(db, vocab);
    await saveGrade(db, 'a', 'understand', { level: 1, due: 1 }, { at: 60, correct: true });
    await saveGrade(db, 'b', 'say', { level: 1, due: 1 }, { at: 61, correct: false });
    await saveGrade(db, 'c', 'say', { level: 1, due: 1 }, { at: 62, correct: true }); // c is an understand card
    expect(await load(db)).toEqual(offered(vocab, ['c']));
    expect(cardSkills(vocab)).toEqual(['understand', 'say', 'understand']);
    expect(cardSkills(LISTEN)).toEqual(['hear', 'hear', 'hear']);
  });

  it('refuses skills that do not match the cards or the activity', async () => {
    const db = await learner();
    const base: Round = { activity: 'vocab', topicId: 'mixed', itemIds: ['a', 'b'], startedAt: 1 };
    await expect(startRound(db, { ...base, skills: ['say'] })).rejects.toThrow('startRound: skills must give one skill per card');
    await expect(startRound(db, { ...base, skills: ['say', 'hear'] })).rejects.toThrow('startRound: skill "hear" is not one vocab grades');
    await setKv(db, KV_ROUND, JSON.stringify({ ...base, skills: 'say' }));
    await expect(load(db)).rejects.toThrow(/unreadable \(skills must give one skill per card\)/);
  });

  it('clears a round with nothing remaining', async () => {
    const db = await learner();
    const speak: Round = { activity: 'speak', topicId: 'travel', itemIds: ['x'], startedAt: 5 };
    await startRound(db, speak);
    await saveGrade(db, 'x', 'say', { level: 3, due: 1 }, { at: 6, correct: true });
    expect(await load(db)).toEqual(NONE);
    expect(await getKv(db, KV_ROUND)).toBeNull();
  });

  it('a new round replaces the saved one; clearRound removes it', async () => {
    const db = await learner();
    await startRound(db, LISTEN);
    const next: Round = { ...LISTEN, activity: 'speak', itemIds: ['i9'], startedAt: 2000 };
    await startRound(db, next);
    expect(await load(db)).toEqual(offered(next, ['i9']));
    await clearRound(db);
    expect(await load(db)).toEqual(NONE);
    await clearRound(db); // clearing nothing is fine
  });

  it('skips and reports cards this version lacks, showing progress over the playable cards', async () => {
    const db = await learner();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const round: Round = { activity: 'listen', topicId: 'restaurant', itemIds: ['i1', 'gone', 'i2', 'i3'], startedAt: 0 };
    await startRound(db, round);
    await saveGrade(db, 'i1', 'hear', { level: 1, due: 1 }, { at: 1, correct: true });
    expect(await load(db)).toEqual({
      resumed: { round, remaining: ['i2', 'i3'], unknown: ['gone'], answered: 1, total: 3 },
      note: '1 card of the saved round is not in this version of dizla: gone. They are skipped.',
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('gone'));
    warn.mockRestore();
  });

  it('never offers a round with no playable cards: clears it, with a note', async () => {
    const db = await learner();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await startRound(db, { activity: 'speak', topicId: 'travel', itemIds: ['gone1', 'gone2'], startedAt: 0 });
    expect(await load(db)).toEqual({
      resumed: null,
      note: 'The saved round was cleared: 2 cards of the saved round are not in this version of dizla: gone1, gone2.',
    });
    expect(await getKv(db, KV_ROUND)).toBeNull();
    warn.mockRestore();
  });

  it('a sentence round skips, with the same note, an item that has no sentence now (Review Focus 5)', async () => {
    const db = await learner();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const withOne = PACK_ITEMS.find((i) => sentencesFor(i.id).length > 0)!.id;
    const without = PACK_ITEMS.find((i) => sentencesFor(i.id).length === 0)!.id;
    const round: Round = { activity: 'hear-sentences', topicId: 'coping', itemIds: [without, withOne], startedAt: 0 };
    await startRound(db, round);
    expect(await loadRound(db, PACK_ITEMS)).toEqual({
      resumed: { round, remaining: [withOne], unknown: [without], answered: 0, total: 1 },
      note: `1 card of the saved round is not in this version of dizla: ${without}. They are skipped.`,
    });
    warn.mockRestore();
  });

  it('P22: a sentence round counts a card answered only by an attempt with a step; a word round by any attempt', async () => {
    const db = await learner();
    const [a, b] = PACK_ITEMS.filter((i) => sentencesFor(i.id).length > 0).map((i) => i.id);
    const say: Round = { activity: 'say-sentences', topicId: 'coping', itemIds: [a, b], startedAt: 100 };
    await startRound(db, say);
    await saveGrade(db, a, 'say', { level: 0, due: 1 }, { at: 110, correct: false, step: 2, sentenceId: 's1' });
    // Card a's mistake credits b (step NULL): b is still to play, and the round is not cleared.
    await saveGrade(db, b, 'say', { level: 0, due: 1 }, { at: 111, correct: false, heard: 'x', sentenceId: 's1' });
    expect(await loadRound(db, PACK_ITEMS)).toEqual(offered(say, [b]));
    const speak: Round = { activity: 'speak', topicId: 'coping', itemIds: [b, 'c'], startedAt: 100 };
    await startRound(db, speak);
    expect(await loadRound(db, [...PACK_ITEMS, ...ITEMS])).toEqual(offered(speak, ['c']));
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
    await expect(load(db)).rejects.toThrow(/saved round .* unreadable/);
    await setKv(db, KV_ROUND, JSON.stringify({ skill: 'hear', topicId: 'x', itemIds: ['a'], startedAt: 1 }));
    await expect(load(db)).rejects.toThrow(/activity/);
    expect(await getKv(db, KV_ROUND)).not.toBeNull();
  });
});
