import { TOPICS } from '../../content/packs';
import { nodeDb } from '../../db/__fixtures__/nodeDb';
import { getKv, initLearner, KV_CURRENT_TOPIC, setKv } from '../../db/learner';
import { getCurrentTopic, setCurrentTopic } from '../currentTopic';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

async function learner() {
  const db = nodeDb();
  await initLearner(db);
  return db;
}

describe('current topic', () => {
  it('defaults to the first topic, then persists what is set (a topic id or mixed)', async () => {
    const db = await learner();
    expect(await getCurrentTopic(db)).toBe(TOPICS[0].id);
    await setCurrentTopic(db, 'neighbours');
    expect(await getKv(db, KV_CURRENT_TOPIC)).toBe('neighbours');
    expect(await getCurrentTopic(db)).toBe('neighbours');
    await setCurrentTopic(db, 'mixed');
    expect(await getCurrentTopic(db)).toBe('mixed');
  });

  it('refuses an unknown topic id', async () => {
    const db = await learner();
    await expect(setCurrentTopic(db, 'nope')).rejects.toThrow(/unknown topic "nope"/);
    expect(await getKv(db, KV_CURRENT_TOPIC)).toBeNull();
  });

  it('a saved topic this version no longer has falls back to the first topic, with a warning', async () => {
    const db = await learner();
    await setKv(db, KV_CURRENT_TOPIC, 'gone');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await getCurrentTopic(db)).toBe(TOPICS[0].id);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"gone"'));
    warn.mockRestore();
  });

  it('getCurrentTopic with saved "restaurant" returns "shops-services" without warning (Review Focus 1)', async () => {
    const db = await learner();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [old, now] of [['restaurant', 'shops-services'], ['butcher', 'shops-services'], ['travel', 'shops-services'], ['football', 'neighbours']]) {
      await setKv(db, KV_CURRENT_TOPIC, old);
      expect(await getCurrentTopic(db)).toBe(now);
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
