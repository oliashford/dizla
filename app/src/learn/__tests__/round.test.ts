import { pickRound, resumeRound } from '../round';
import { DAY_MS } from '../schedule';
import type { Item, ItemStates } from '../types';
import { item } from '../__fixtures__/item';

const now = 1_800_000_000_000;
const t = (n: number, topic = 'food') => item({ id: `i${n}`, pt: `p${n}`, topicIds: [topic] });

function states(entries: [string, ItemStates][]): Map<string, ItemStates> {
  return new Map(entries);
}

describe('pickRound (topic)', () => {
  const items: Item[] = [t(1), t(2), t(3), t(4), t(5, 'travel')];

  it('puts due items before new ones, then new items in pack order', () => {
    const s = states([
      ['i1', { hear: { level: 2, due: now + DAY_MS } }], // not due
      ['i3', { hear: { level: 1, due: now - 10 } }], // due
    ]);
    const round = pickRound({ skill: 'hear', topicId: 'food', items, states: s, mine: new Set(['i1', 'i3']), now, size: 10 });
    expect(round.map((i) => i.id)).toEqual(['i3', 'i2', 'i4']);
  });

  it('orders due items by due date, earliest first', () => {
    const s = states([
      ['i2', { say: { level: 1, due: now - 5 } }],
      ['i4', { say: { level: 1, due: now - 50 } }],
    ]);
    const round = pickRound({ skill: 'say', topicId: 'food', items, states: s, mine: new Set(), now, size: 10 });
    expect(round.map((i) => i.id)).toEqual(['i4', 'i2', 'i1', 'i3']);
  });

  it('counts an item met in another skill as new for this skill', () => {
    const s = states([['i1', { understand: { level: 3, due: now + 5 * DAY_MS } }]]);
    const round = pickRound({ skill: 'hear', topicId: 'food', items, states: s, mine: new Set(['i1']), now, size: 10 });
    expect(round.map((i) => i.id)).toEqual(['i1', 'i2', 'i3', 'i4']);
  });

  it('returns at most size items', () => {
    const round = pickRound({ skill: 'hear', topicId: 'food', items, states: new Map(), mine: new Set(), now, size: 2 });
    expect(round.map((i) => i.id)).toEqual(['i1', 'i2']);
  });

  it('returns [] when nothing is due and nothing is new', () => {
    const s = states(items.map((i): [string, ItemStates] => [i.id, { hear: { level: 1, due: now + DAY_MS } }]));
    expect(pickRound({ skill: 'hear', topicId: 'food', items, states: s, mine: new Set(), now, size: 10 })).toEqual([]);
  });
});

describe('pickRound (topic fill, Ruling 50: Speak)', () => {
  const items: Item[] = [t(1), t(2), t(3), t(4), t(5, 'travel')];
  const later = (level: 0 | 1 | 2 | 3 | 4, days: number) => ({ say: { level, due: now + days * DAY_MS } });

  it('nothing due or new: fills with items at say level <= fillUpTo, lowest level then earliest due', () => {
    const s = states([
      ['i1', later(2, 1)],
      ['i2', later(3, 1)],
      ['i3', later(1, 5)],
      ['i4', later(1, 2)],
      ['i5', later(0, 1)], // another topic
    ]);
    const round = pickRound({ skill: 'say', topicId: 'food', items, states: s, mine: new Set(), now, size: 10, fillUpTo: 2 });
    expect(round.map((i) => i.id)).toEqual(['i4', 'i3', 'i1']);
  });

  it('no fill while anything is due or new, and none without fillUpTo', () => {
    const s = states([['i1', later(1, 1)], ['i2', later(1, 1)], ['i3', later(1, 1)]]);
    expect(pickRound({ skill: 'say', topicId: 'food', items, states: s, mine: new Set(), now, size: 10, fillUpTo: 2 }).map((i) => i.id)).toEqual(['i4']);
    const all = states(items.map((i): [string, ItemStates] => [i.id, later(1, 1)]));
    expect(pickRound({ skill: 'say', topicId: 'food', items, states: all, mine: new Set(), now, size: 10 })).toEqual([]);
  });

  it('fills at most size', () => {
    const all = states(items.map((i): [string, ItemStates] => [i.id, later(1, 1)]));
    expect(pickRound({ skill: 'say', topicId: 'food', items, states: all, mine: new Set(), now, size: 2, fillUpTo: 2 })).toHaveLength(2);
  });
});

describe('pickRound (size)', () => {
  it('rejects a size that is not a non-negative integer', () => {
    const base = { skill: 'hear' as const, topicId: 'food', items: [t(1)], states: new Map(), mine: new Set<string>(), now };
    expect(() => pickRound({ ...base, size: -1 })).toThrow(/size/);
    expect(() => pickRound({ ...base, size: 2.5 })).toThrow(/size/);
    expect(pickRound({ ...base, size: 0 })).toEqual([]);
  });
});

describe('pickRound (mixed)', () => {
  const items: Item[] = [t(1), t(2), t(3), t(4, 'travel'), t(5, 'travel')];

  it('uses only items in Mine: due first, then lowest level', () => {
    const s = states([
      ['i1', { understand: { level: 3, due: now + DAY_MS } }],
      ['i2', { understand: { level: 2, due: now - 1 } }], // due
      ['i4', { understand: { level: 1, due: now + DAY_MS } }],
      ['i5', { understand: { level: 0, due: now - 1 } }], // due, not in Mine
    ]);
    const mine = new Set(['i1', 'i2', 'i3', 'i4']);
    const round = pickRound({ skill: 'understand', topicId: 'mixed', items, states: s, mine, now, size: 10 });
    // i2 due; then i3 (no state: level 0), i4 (1), i1 (3). i5 is not in Mine.
    expect(round.map((i) => i.id)).toEqual(['i2', 'i3', 'i4', 'i1']);
  });

  it('returns at most size items', () => {
    const mine = new Set(items.map((i) => i.id));
    const round = pickRound({ skill: 'hear', topicId: 'mixed', items, states: new Map(), mine, now, size: 3 });
    expect(round).toHaveLength(3);
  });

  it('returns [] with nothing in Mine', () => {
    expect(pickRound({ skill: 'hear', topicId: 'mixed', items, states: new Map(), mine: new Set(), now, size: 10 })).toEqual([]);
  });
});

describe('pickRound eligible', () => {
  const items: Item[] = [t(1), t(2), t(3), t(4)];
  const notOdd = (i: Item) => i.id !== 'i1' && i.id !== 'i3';

  it('filters a topic round', () => {
    const round = pickRound({ skill: 'hear', topicId: 'food', items, states: new Map(), mine: new Set(), now, size: 10, eligible: notOdd });
    expect(round.map((i) => i.id)).toEqual(['i2', 'i4']);
  });

  it('filters a mixed round', () => {
    const mine = new Set(items.map((i) => i.id));
    const round = pickRound({ skill: 'hear', topicId: 'mixed', items, states: new Map(), mine, now, size: 10, eligible: notOdd });
    expect(round.map((i) => i.id)).toEqual(['i2', 'i4']);
  });

  it('filters the topic fill', () => {
    const s = states(items.map((i): [string, ItemStates] => [i.id, { say: { level: 1, due: now + DAY_MS } }]));
    const round = pickRound({ skill: 'say', topicId: 'food', items, states: s, mine: new Set(), now, size: 10, fillUpTo: 2, eligible: notOdd });
    expect(round.map((i) => i.id)).toEqual(['i2', 'i4']);
  });

  it('an ineligible due or new item does not block the fill', () => {
    const s = states([
      ['i1', { say: { level: 1, due: now - 1 } }], // due, but ineligible
      ['i2', { say: { level: 1, due: now + DAY_MS } }],
      ['i4', { say: { level: 1, due: now + DAY_MS } }],
    ]); // i3 is new, but ineligible
    const round = pickRound({ skill: 'say', topicId: 'food', items, states: s, mine: new Set(), now, size: 10, fillUpTo: 2, eligible: notOdd });
    expect(round.map((i) => i.id)).toEqual(['i2', 'i4']);
  });
});

describe('resumeRound (Review Focus 4)', () => {
  const saved = { skill: 'hear' as const, topicId: 'food', itemIds: ['i1', 'i2', 'i3', 'i4'] };

  it('returns only the unanswered remainder, in round order', () => {
    expect(resumeRound(saved, new Set(['i1', 'i3']))).toEqual(['i2', 'i4']);
  });
  it('returns the whole round when nothing was answered', () => {
    expect(resumeRound(saved, new Set())).toEqual(['i1', 'i2', 'i3', 'i4']);
  });
  it('returns [] when every card was answered', () => {
    expect(resumeRound(saved, new Set(saved.itemIds))).toEqual([]);
  });
});
