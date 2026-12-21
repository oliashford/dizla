import { DAY_MS } from '../schedule';
import type { Item, ItemStates } from '../types';
import { gradeVocab, pickVocabRound, tallyRound, helpedInRound, vocabDirection, vocabDirectionOf, vocabSkill } from '../vocab';
import { item } from '../__fixtures__/item';

const now = 1_800_000_000_000;

describe('vocabDirection (rounds saved without per-card skills)', () => {
  it('alternates by card index, starting PT→EN', () => {
    expect([0, 1, 2, 3, 4, 9].map(vocabDirection)).toEqual(['pt-en', 'en-pt', 'pt-en', 'en-pt', 'pt-en', 'en-pt']);
  });

  it('rejects an index that is not a card position', () => {
    expect(() => vocabDirection(-1)).toThrow('vocabDirection: index must be a non-negative integer, got -1');
    expect(() => vocabDirection(1.5)).toThrow('vocabDirection: index must be a non-negative integer, got 1.5');
  });
});

describe('vocabSkill / vocabDirectionOf', () => {
  it('PT→EN grades understand, EN→PT grades say', () => {
    expect(vocabSkill('pt-en')).toBe('understand');
    expect(vocabSkill('en-pt')).toBe('say');
    expect(vocabDirectionOf('understand')).toBe('pt-en');
    expect(vocabDirectionOf('say')).toBe('en-pt');
    expect(() => vocabDirectionOf('hear')).toThrow('Vocab does not grade "hear"');
  });
});

describe('gradeVocab', () => {
  it('PT→EN updates understand uncapped', () => {
    expect(gradeVocab('pt-en', { understand: { level: 3, due: 0 } }, true, now)).toEqual({
      skill: 'understand',
      state: { level: 4, due: now + 30 * DAY_MS },
    });
    expect(gradeVocab('pt-en', undefined, true, now)).toEqual({ skill: 'understand', state: { level: 1, due: now + DAY_MS } });
  });

  it('EN→PT updates say, capped at 2', () => {
    expect(gradeVocab('en-pt', undefined, true, now)).toEqual({ skill: 'say', state: { level: 1, due: now + DAY_MS } });
    expect(gradeVocab('en-pt', { say: { level: 1, due: 0 } }, true, now).state.level).toBe(2);
    expect(gradeVocab('en-pt', { say: { level: 2, due: 0 } }, true, now)).toEqual({
      skill: 'say',
      state: { level: 2, due: now + 3 * DAY_MS },
    });
  });

  it('EN→PT never lowers a say level Speak verified above the cap', () => {
    expect(gradeVocab('en-pt', { say: { level: 3, due: 0 } }, true, now).state.level).toBe(3);
  });

  it('Ruling 50: Knew it on say above the cap changes nothing (no due push), even when due', () => {
    const before = { level: 3 as const, due: now - DAY_MS, lastWrong: 'a ementu' };
    expect(gradeVocab('en-pt', { say: before }, true, now)).toEqual({ skill: 'say', state: before });
    expect(gradeVocab('en-pt', { say: { level: 4, due: now - 1 } }, true, now).state).toEqual({ level: 4, due: now - 1 });
  });

  it('Ruling 50: Not yet on say above the cap still resets', () => {
    expect(gradeVocab('en-pt', { say: { level: 3, due: now + DAY_MS } }, false, now).state).toEqual({ level: 0, due: now + DAY_MS });
  });

  it('grades only its own skill: the other skill is ignored', () => {
    const s: ItemStates = { understand: { level: 4, due: 0 }, say: { level: 0, due: 0 } };
    expect(gradeVocab('en-pt', s, true, now).state.level).toBe(1);
    expect(gradeVocab('pt-en', s, true, now).state.level).toBe(4);
  });

  it('Not yet: level 0, due tomorrow', () => {
    expect(gradeVocab('pt-en', { understand: { level: 3, due: 0 } }, false, now)).toEqual({
      skill: 'understand',
      state: { level: 0, due: now + DAY_MS },
    });
  });

  it('keeps a mistake another exercise recorded (Vocab records none of its own)', () => {
    expect(gradeVocab('en-pt', { say: { level: 1, due: 0, lastWrong: 'a ementu' } }, false, now).state).toEqual({
      level: 0,
      due: now + DAY_MS,
      lastWrong: 'a ementu',
    });
  });
});

describe('pickVocabRound (Ruling 34)', () => {
  const t = (n: number, topic = 'food') => item({ id: `i${n}`, pt: `p${n}`, topicIds: [topic] });
  const items: Item[] = [t(1), t(2), t(3), t(4), t(5, 'travel')];
  const base = { items, now, size: 10 };
  const ids = (cards: { item: Item; skill: string }[]) => cards.map((c) => `${c.item.id}:${c.skill}`);
  const later = (level: 0 | 1 | 2 | 3 | 4 = 2) => ({ level, due: now + DAY_MS });

  it('new items in pack order, skills alternating from understand', () => {
    expect(ids(pickVocabRound({ ...base, topicId: 'food', states: new Map(), mine: new Set() }))).toEqual([
      'i1:understand',
      'i2:say',
      'i3:understand',
      'i4:say',
    ]);
  });

  it('an item is dealt only in a skill that is due or new; due cards first, earliest first', () => {
    const states = new Map<string, ItemStates>([
      ['i1', { understand: later(), say: later() }], // nothing eligible
      ['i2', { understand: later() }], // new in say only
      ['i3', { understand: later(), say: { level: 1, due: now - 10 } }], // due in say only
      ['i4', { understand: { level: 1, due: now - 50 }, say: later() }], // due in understand only
    ]);
    expect(ids(pickVocabRound({ ...base, topicId: 'food', states, mine: new Set() }))).toEqual(['i4:understand', 'i3:say', 'i2:say']);
  });

  it('eligible in both: keeps directions alternating; both due: the more overdue skill', () => {
    const states = new Map<string, ItemStates>([
      ['i1', { understand: { level: 1, due: now - 100 } }], // due in understand, new in say: first card -> understand
      ['i2', { understand: { level: 1, due: now - 90 } }], // due u, new s: due beats new -> understand (Ruling 34b)
      ['i3', { understand: { level: 1, due: now - 5 }, say: { level: 1, due: now - 80 } }], // both due -> say (more overdue)
    ]);
    expect(ids(pickVocabRound({ ...base, topicId: 'food', states, mine: new Set() }))).toEqual(['i1:understand', 'i2:understand', 'i3:say', 'i4:understand']);
  });

  it('Ruling 34b: due beats new, even when alternation would pick the new skill', () => {
    const states = new Map<string, ItemStates>([
      ['i1', { say: { level: 1, due: now - 100 } }], // due in say, new in understand: first card -> say
      ['i2', { say: { level: 1, due: now - 50 } }], // previous card was EN→PT, still say
    ]);
    expect(ids(pickVocabRound({ ...base, topicId: 'food', states, mine: new Set() })).slice(0, 2)).toEqual(['i1:say', 'i2:say']);
  });

  it('topic: nothing due or new gives an empty round', () => {
    const states = new Map<string, ItemStates>(['i1', 'i2', 'i3', 'i4'].map((id) => [id, { understand: later(), say: later() }]));
    expect(pickVocabRound({ ...base, topicId: 'food', states, mine: new Set() })).toEqual([]);
  });

  it('mixed: the same rules over Mine only', () => {
    const states = new Map<string, ItemStates>([
      ['i1', { understand: later(4), say: later(1) }], // not eligible: nothing due or new
      ['i2', { understand: later(3) }], // new in say
      ['i5', { understand: { level: 2, due: now - 1 }, say: later() }], // due in understand
    ]);
    const cards = pickVocabRound({ ...base, topicId: 'mixed', states, mine: new Set(['i1', 'i2', 'i5']) });
    expect(ids(cards)).toEqual(['i5:understand', 'i2:say']);
  });

  it('mixed with an empty Mine, or nothing due or new in it, gives an empty round', () => {
    expect(pickVocabRound({ ...base, topicId: 'mixed', states: new Map(), mine: new Set() })).toEqual([]);
    const states = new Map<string, ItemStates>([['i1', { understand: later(), say: later() }]]);
    expect(pickVocabRound({ ...base, topicId: 'mixed', states, mine: new Set(['i1']) })).toEqual([]);
  });

  it('returns at most size cards', () => {
    expect(ids(pickVocabRound({ ...base, size: 2, topicId: 'food', states: new Map(), mine: new Set() }))).toEqual(['i1:understand', 'i2:say']);
  });

  describe('consecutive rounds on a 25-item topic with nothing due', () => {
    const topic = Array.from({ length: 25 }, (_, n) => t(n + 1, 'big'));
    /** Deals a round at `at` and answers every card Knew it, as the screen does. */
    function play(states: Map<string, ItemStates>, at: number) {
      const cards = pickVocabRound({ topicId: 'big', items: topic, states, mine: new Set(), now: at, size: 10 });
      for (const c of cards) {
        const before = states.get(c.item.id)?.[c.skill];
        // Never a skill that is known and not yet due.
        expect(before === undefined || before.due <= at).toBe(true);
        const { skill, state } = gradeVocab(vocabDirectionOf(c.skill), states.get(c.item.id), true, at);
        states.set(c.item.id, { ...states.get(c.item.id), [skill]: state });
      }
      return cards;
    }

    it('round 2 grades the skills round 1 missed, and round 3 moves past item 10', () => {
      const states = new Map<string, ItemStates>();
      const r1 = play(states, now);
      const r2 = play(states, now + 60_000);
      const r3 = play(states, now + 120_000);
      expect(ids(r1).slice(0, 2)).toEqual(['i1:understand', 'i2:say']);
      // Round 2: the same ten items, each in the skill it wasn't graded in.
      expect(ids(r2)).toEqual(r1.map((c) => `${c.item.id}:${c.skill === 'understand' ? 'say' : 'understand'}`));
      expect(r3.map((c) => c.item.id)).toEqual(topic.slice(10, 20).map((i) => i.id));
    });
  });
});

describe('tallyRound', () => {
  it('counts each answered card once, by its latest answer', () => {
    expect(
      tallyRound(
        ['a', 'b', 'c', 'd'],
        [
          { itemId: 'a', correct: true },
          { itemId: 'b', correct: false },
          { itemId: 'c', correct: false },
          { itemId: 'c', correct: true },
          { itemId: 'x', correct: true }, // not in the round
        ],
      ),
    ).toEqual({ known: 2, answered: 3 });
  });
});

describe('helpedInRound (Ruling 43)', () => {
  it('counts the cards whose latest answer was helped', () => {
    expect(
      helpedInRound(
        ['a', 'b', 'c', 'd'],
        [
          { itemId: 'a', correct: false, helped: true },
          { itemId: 'b', correct: false, helped: true },
          { itemId: 'b', correct: true },
          { itemId: 'c', correct: false },
          { itemId: 'c', correct: false, helped: true },
          { itemId: 'x', correct: false, helped: true }, // not in the round
        ],
      ),
    ).toBe(2);
  });
});
