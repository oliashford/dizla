import { DAY_MS } from '../schedule';
import type { Item, ItemStates } from '../types';
import { gradeVocab, pickVocabRound, tallyRound, vocabDirection, vocabSkill } from '../vocab';
import { item } from '../__fixtures__/item';

const now = 1_800_000_000_000;

describe('vocabDirection', () => {
  it('alternates by card index, starting PT→EN', () => {
    expect([0, 1, 2, 3, 4, 9].map(vocabDirection)).toEqual(['pt-en', 'en-pt', 'pt-en', 'en-pt', 'pt-en', 'en-pt']);
  });

  it('rejects an index that is not a card position', () => {
    expect(() => vocabDirection(-1)).toThrow('vocabDirection: index must be a non-negative integer, got -1');
    expect(() => vocabDirection(1.5)).toThrow('vocabDirection: index must be a non-negative integer, got 1.5');
  });
});

describe('vocabSkill', () => {
  it('PT→EN grades understand, EN→PT grades say', () => {
    expect(vocabSkill('pt-en')).toBe('understand');
    expect(vocabSkill('en-pt')).toBe('say');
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

describe('pickVocabRound', () => {
  const t = (n: number, topic = 'food') => item({ id: `i${n}`, pt: `p${n}`, topicIds: [topic] });
  const items: Item[] = [t(1), t(2), t(3), t(4), t(5, 'travel')];
  const base = { items, now, size: 10 };

  it('topic: items due in either skill first (earliest first), then items new in either skill, in pack order', () => {
    const states = new Map<string, ItemStates>([
      ['i1', { understand: { level: 2, due: now + DAY_MS }, say: { level: 2, due: now + DAY_MS } }], // nothing due, nothing new
      ['i2', { understand: { level: 1, due: now + DAY_MS } }], // new in say
      ['i3', { say: { level: 1, due: now - 10 }, understand: { level: 1, due: now + DAY_MS } }], // due in say
      ['i4', { understand: { level: 1, due: now - 50 } }], // due in understand
    ]);
    const round = pickVocabRound({ ...base, topicId: 'food', states, mine: new Set(['i1', 'i2', 'i3', 'i4']) });
    expect(round.map((i) => i.id)).toEqual(['i4', 'i3', 'i2']);
  });

  it('topic: nothing due or new gives an empty round', () => {
    const later = { level: 2 as const, due: now + DAY_MS };
    const states = new Map<string, ItemStates>(['i1', 'i2', 'i3', 'i4'].map((id) => [id, { understand: later, say: later }]));
    expect(pickVocabRound({ ...base, topicId: 'food', states, mine: new Set() })).toEqual([]);
  });

  it('mixed: only Mine; due first, then the lowest level in either skill', () => {
    const states = new Map<string, ItemStates>([
      ['i1', { understand: { level: 4, due: now + 9 * DAY_MS }, say: { level: 1, due: now + 2 * DAY_MS } }],
      ['i2', { understand: { level: 3, due: now + 5 * DAY_MS }, say: { level: 3, due: now + 5 * DAY_MS } }],
      ['i3', { understand: { level: 2, due: now - 1 } }],
    ]);
    const round = pickVocabRound({ ...base, topicId: 'mixed', states, mine: new Set(['i1', 'i2', 'i3']) });
    expect(round.map((i) => i.id)).toEqual(['i3', 'i1', 'i2']);
  });

  it('mixed with an empty Mine gives an empty round', () => {
    expect(pickVocabRound({ ...base, topicId: 'mixed', states: new Map(), mine: new Set() })).toEqual([]);
  });

  it('returns at most size items', () => {
    expect(pickVocabRound({ ...base, size: 2, topicId: 'food', states: new Map(), mine: new Set() }).map((i) => i.id)).toEqual(['i1', 'i2']);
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
