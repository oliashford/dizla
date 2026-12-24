import type { Skill } from './types';

/** The three exercises; each is a route, /exercise/<id>. */
export type Activity = 'listen' | 'speak' | 'vocab';

export type ActivityInfo = {
  id: Activity;
  label: string;
  /** One line under the label in Activities. */
  blurb: string;
  /** The skills its cards are graded in. Vocab alternates directions: understand (PT→EN) and say (EN→PT). */
  skills: readonly Skill[];
};

/** In display order. */
export const ACTIVITIES: readonly ActivityInfo[] = [
  { id: 'listen', label: 'Listen', blurb: 'Hear Portuguese, type what it meant', skills: ['hear'] },
  { id: 'speak', label: 'Speak', blurb: 'See the English, say it in Portuguese', skills: ['say'] },
  { id: 'vocab', label: 'Vocab', blurb: 'Words and phrases, both directions', skills: ['understand', 'say'] },
];

export function activityInfo(id: Activity): ActivityInfo {
  const info = ACTIVITIES.find((a) => a.id === id);
  if (info === undefined) throw new Error(`unknown activity "${String(id)}"`);
  return info;
}

/** 'Mixed', or the topic's name. An id this version doesn't know is shown as itself, never hidden. */
export function topicLabel(topicId: string, topics: readonly { id: string; name: string }[]): string {
  if (topicId === 'mixed') return 'Mixed';
  return topics.find((t) => t.id === topicId)?.name ?? topicId;
}
