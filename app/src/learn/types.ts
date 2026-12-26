/** The three skills an item is learned in; each has its own level and due date. */
export type Skill = 'hear' | 'say' | 'understand';

export const SKILLS: readonly Skill[] = ['hear', 'say', 'understand'];

export type Pos = 'noun' | 'verb' | 'adj' | 'other';
export type Gender = 'm' | 'f' | 'mf' | null;

/** What a pack item is (v2 packs). `kind` is derived from it: chunk and frame are 'phrase', verb and word are 'word'. */
export type ItemType = 'chunk' | 'frame' | 'verb' | 'word';

/** A learnable word or phrase. Pack items keep their `pt` exactly as written (article included). */
export type Item = {
  id: string;
  pt: string;
  en: string[];
  type: ItemType;
  kind: 'word' | 'phrase';
  pos: Pos;
  gender: Gender;
  topicIds: string[];
  /** A verb's forms as its pack lists them (pt only), when it lists any: how it is found in a sentence. */
  forms?: string[];
};

export type Level = 0 | 1 | 2 | 3 | 4;

export type SkillState = {
  level: Level;
  /** ms since epoch */
  due: number;
  /** What the learner typed or said on their last wrong answer (set by the caller). */
  lastWrong?: string;
};

export type ItemStates = Partial<Record<Skill, SkillState>>;
