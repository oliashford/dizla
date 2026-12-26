import { ITEMS, sentencesFor } from '../../content/packs';
import { ACTIVITIES, activityHref, activityInfo } from '../activities';

describe('activities', () => {
  it('lists the word drills, then the three sentence activities (flat until Task 10)', () => {
    expect(ACTIVITIES.map((a) => [a.id, a.label, a.skills])).toEqual([
      ['listen', 'Listen', ['hear']],
      ['speak', 'Speak', ['say']],
      ['vocab', 'Vocab', ['understand', 'say']],
      ['hear-sentences', 'Hear sentences', ['hear']],
      ['say-sentences', 'Say sentences', ['say']],
      ['read-sentences', 'Read sentences', ['understand']],
    ]);
  });

  it('word drills open /exercise/<id>; sentence activities open /exercise/sentence with their skill', () => {
    expect(activityHref('listen', { topic: 'coping' })).toEqual({ pathname: '/exercise/listen', params: { topic: 'coping' } });
    expect(activityHref('hear-sentences', { topic: 'coping', go: 'g' })).toEqual({ pathname: '/exercise/sentence', params: { skill: 'hear', topic: 'coping', go: 'g' } });
    expect(activityHref('say-sentences', {}).params).toEqual({ skill: 'say' });
    expect(activityHref('read-sentences', {}).params).toEqual({ skill: 'understand' });
  });

  it('sentence activities deal only items that have a sentence', () => {
    const eligible = activityInfo('hear-sentences').eligible!;
    const withOne = ITEMS.find((i) => sentencesFor(i.id).length > 0)!;
    const without = ITEMS.find((i) => sentencesFor(i.id).length === 0)!;
    expect(eligible(withOne)).toBe(true);
    expect(eligible(without)).toBe(false);
    expect(activityInfo('listen').eligible).toBeUndefined();
  });
});
