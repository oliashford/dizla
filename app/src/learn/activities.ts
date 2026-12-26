import { sentencesFor } from '../content/packs';
import type { Item, Skill } from './types';

/**
 * The exercises. The word drills are each a route, /exercise/<id>; the sentence activities share
 * one, /exercise/sentence?skill=… (activityHref).
 */
export type Activity = 'listen' | 'speak' | 'vocab' | 'hear-sentences' | 'say-sentences' | 'read-sentences';

export type ActivityInfo = {
  id: Activity;
  label: string;
  /** One line under the label in Activities. */
  blurb: string;
  /** The skills its cards are graded in. Vocab alternates directions: understand (PT→EN) and say (EN→PT). */
  skills: readonly Skill[];
  /**
   * Sentence activities: the skill passed to /exercise/sentence. Absent for the word drills,
   * which have a route of their own.
   */
  sentenceSkill?: Skill;
  /** When given, only items passing it are dealt, and a saved round skips the others on resume. */
  eligible?: (item: Item) => boolean;
};

/** A sentence activity needs a sentence to carry the card. */
const hasSentence = (item: Item) => sentencesFor(item.id).length > 0;

/** In display order. */
export const ACTIVITIES: readonly ActivityInfo[] = [
  { id: 'listen', label: 'Listen', blurb: 'Hear Portuguese, type what it meant', skills: ['hear'] },
  { id: 'speak', label: 'Speak', blurb: 'See the English, say it in Portuguese', skills: ['say'] },
  { id: 'vocab', label: 'Vocab', blurb: 'Words and phrases, both directions', skills: ['understand', 'say'] },
  { id: 'hear-sentences', label: 'Hear sentences', blurb: 'Hear a sentence, then pick or type it', skills: ['hear'], sentenceSkill: 'hear', eligible: hasSentence },
  { id: 'say-sentences', label: 'Say sentences', blurb: 'Say whole sentences in Portuguese', skills: ['say'], sentenceSkill: 'say', eligible: hasSentence },
  // The internal skill stays 'understand'; every screen calls it Read.
  { id: 'read-sentences', label: 'Read sentences', blurb: 'Read a sentence, say what it means', skills: ['understand'], sentenceSkill: 'understand', eligible: hasSentence },
];

/**
 * ACTIVITIES as Activities and the topic page list them: the sentence activities above the word
 * drills.
 */
export const ACTIVITY_SECTIONS: readonly { title: string; activities: readonly ActivityInfo[] }[] = [
  { title: 'Sentences', activities: ACTIVITIES.filter((a) => a.sentenceSkill !== undefined) },
  { title: 'Words', activities: ACTIVITIES.filter((a) => a.sentenceSkill === undefined) },
];

export function activityInfo(id: Activity): ActivityInfo {
  const info = ACTIVITIES.find((a) => a.id === id);
  if (info === undefined) throw new Error(`unknown activity "${String(id)}"`);
  return info;
}

/** Where an activity opens, with `params` (topic, resume, go…) added to its own. */
export function activityHref<P extends Record<string, string>>(id: Activity, params: P): { pathname: string; params: P & { skill?: Skill } } {
  const { sentenceSkill } = activityInfo(id);
  if (sentenceSkill === undefined) return { pathname: `/exercise/${id}`, params };
  return { pathname: '/exercise/sentence', params: { skill: sentenceSkill, ...params } };
}

/** The sentence activity of a skill (/exercise/sentence?skill=…), or undefined for a skill with none. */
export function sentenceActivity(skill: string | undefined): ActivityInfo | undefined {
  return ACTIVITIES.find((a) => a.sentenceSkill !== undefined && a.sentenceSkill === skill);
}

/** 'Mixed', or the topic's name. An id this version doesn't know is shown as itself, never hidden. */
export function topicLabel(topicId: string, topics: readonly { id: string; name: string }[]): string {
  if (topicId === 'mixed') return 'Mixed';
  return topics.find((t) => t.id === topicId)?.name ?? topicId;
}
