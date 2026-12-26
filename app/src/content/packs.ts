import { fold } from '../learn/search';
import type { Gender, Item, ItemType, Pos } from '../learn/types';

import connectors from '../../../app-content/core/connectors.json';
import coping from '../../../app-content/core/coping.json';
import coreVerbs from '../../../app-content/core/core-verbs.json';
import neighbours from '../../../app-content/scenarios/neighbours.json';
import shopsServices from '../../../app-content/scenarios/shops-services.json';

export type { ItemType } from '../learn/types';

/**
 * A pack as written in app-content/core/*.json and app-content/scenarios/*.json (v2 format: see
 * tools/dictionary/validate_packs.py, which also checks the language). Fields are typed loosely
 * because JSON imports are; loadPacks checks their shape and throws naming the pack.
 */
export type PackItem = { pt: string; en: string; kind: string; pos?: string; forms?: { pt: string; en: string }[] };
/** "Change it": `cue` is a short English instruction ("for nós", "negative"); `pt` is the changed sentence, `en` its English. */
export type Change = { cue: string; pt: string; en: string };
export type PackSentence = { pt: string; en: string; teaches: string[]; change?: Change };
export type PackDialogue = { id: string; title: string; level: string; nativeChecked: boolean | string; lines: { who: string; pt: string; en: string }[] };
export type Pack = {
  id: string;
  name: string;
  group: string;
  order?: number;
  level: string;
  items: PackItem[];
  sentences?: PackSentence[];
  dialogues?: PackDialogue[];
};

export type Level = 'A1' | 'A2';
export type Topic = { id: string; name: string; group: 'core' | 'scenario'; order?: number; level: Level };

/** A checked example sentence. `teaches` holds item ids; `id` is 's-' + slug(pt). */
export type Sentence = { id: string; pt: string; en: string; teaches: string[]; topicId: string; band: 'short' | 'long'; change?: Change };

export type Dialogue = {
  id: string;
  topicId: string;
  title: string;
  level: Level;
  nativeChecked: boolean;
  lines: { who: 'A' | 'B'; pt: string; en: string }[];
};

/** Written article -> gender (Ruling 11: the pack's article is the gender source for pack nouns). */
const ARTICLE_GENDER: Record<string, Exclude<Gender, null>> = { o: 'm', os: 'm', um: 'm', a: 'f', as: 'f', uma: 'f' };

const ITEM_TYPES: readonly ItemType[] = ['chunk', 'frame', 'verb', 'word'];
const WORD_POS: readonly Pos[] = ['noun', 'adj', 'other'];
const LEVELS: readonly string[] = ['A1', 'A2'];

/** 'a conta, por favor' -> 'a-conta-por-favor' (folded, punctuation and spaces -> '-'). */
function slug(pt: string): string {
  return fold(pt).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * Word tokens, as the validator counts them (validate_packs.py TOKEN, `[^\W_]+(?:-[^\W_]+)*`):
 * runs of letters or digits; a hyphenated clitic (chamo-me) is one token.
 */
const TOKEN = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu;

/** Sentence length bands (plan, Global Constraints): 3–6 tokens short, 7–15 long; anything else is not a sentence. */
function band(pt: string): 'short' | 'long' | number {
  const n = pt.match(TOKEN)?.length ?? 0;
  if (n >= 3 && n <= 6) return 'short';
  if (n >= 7 && n <= 15) return 'long';
  return n;
}

function toItem(pack: Pack, p: PackItem): Item {
  const where = `pack "${pack.id}" item "${p.pt}"`;
  if (!text(p.pt) || !text(p.en)) throw new Error(`${where}: pt and en must be non-empty strings`);
  if (!ITEM_TYPES.includes(p.kind as ItemType)) {
    throw new Error(`${where}: kind must be chunk/frame/verb/word, got ${JSON.stringify(p.kind)}`);
  }
  const type = p.kind as ItemType;
  if (p.forms !== undefined) {
    if (type !== 'verb') throw new Error(`${where}: only a verb may have forms`);
    if (!Array.isArray(p.forms) || !p.forms.every((f) => text(f?.pt) && text(f?.en))) {
      throw new Error(`${where}: forms must be a list of {pt, en}`);
    }
  }
  if (p.pos !== undefined && type !== 'word') throw new Error(`${where}: only a word has a pos (a ${type} has none)`);
  const base = { id: slug(p.pt), pt: p.pt, en: [p.en.trim()], type, topicIds: [pack.id] };
  if (type === 'chunk' || type === 'frame') {
    if (type === 'frame' && p.pt.split('___').length !== 2) throw new Error(`${where}: a frame must contain ___ exactly once`);
    return { ...base, kind: 'phrase', pos: 'other', gender: null };
  }
  if (type === 'verb') {
    const verb: Item = { ...base, kind: 'word', pos: 'verb', gender: null };
    if (p.forms !== undefined) verb.forms = p.forms.map((f) => f.pt);
    return verb;
  }
  if (!WORD_POS.includes(p.pos as Pos)) {
    throw new Error(`${where}: a word needs pos noun/adj/other (verbs are kind "verb"), got ${JSON.stringify(p.pos)}`);
  }
  const pos = p.pos as Pos;
  let gender: Gender = null;
  if (pos === 'noun') {
    const article = p.pt.split(' ')[0].toLowerCase();
    gender = ARTICLE_GENDER[article];
    if (gender === undefined) {
      throw new Error(`${where}: a pack noun must start with its article (o/a/os/as/um/uma)`);
    }
  }
  return { ...base, kind: 'word', pos, gender };
}

/** Throws, naming the pack, unless its pack-level fields are well formed (v2 format). */
function checkPack(pack: Pack, ids: Set<string>, orders: Map<number, string>): Topic {
  const where = `pack "${pack.id}"`;
  if (!text(pack.id) || !text(pack.name)) throw new Error(`${where}: id and name must be non-empty strings`);
  if (ids.has(pack.id)) throw new Error(`${where}: appears twice`);
  ids.add(pack.id);
  if (pack.group !== 'core' && pack.group !== 'scenario') throw new Error(`${where}: group must be "core" or "scenario", got ${JSON.stringify(pack.group)}`);
  if (!LEVELS.includes(pack.level)) throw new Error(`${where}: level must be "A1" or "A2", got ${JSON.stringify(pack.level)}`);
  if (!Array.isArray(pack.items)) throw new Error(`${where}: items must be a list`);
  const topic: Topic = { id: pack.id, name: pack.name, group: pack.group, level: pack.level as Level };
  if (pack.group === 'core') {
    const order = pack.order;
    if (typeof order !== 'number' || !Number.isInteger(order) || order < 1) {
      throw new Error(`${where}: a core pack needs an integer order from 1, got ${JSON.stringify(order)}`);
    }
    const clash = orders.get(order);
    if (clash !== undefined) throw new Error(`${where}: order ${order} is already used by pack "${clash}"`);
    orders.set(order, pack.id);
    topic.order = order;
  } else {
    if (pack.order !== undefined) throw new Error(`${where}: a scenario has no order`);
  }
  if (pack.dialogues !== undefined && pack.group !== 'scenario') throw new Error(`${where}: only a scenario may have dialogues`);
  return topic;
}

function toDialogue(pack: Pack, d: PackDialogue): Dialogue {
  const where = `pack "${pack.id}" dialogue "${d?.id}"`;
  if (!text(d?.id) || !text(d.title)) throw new Error(`${where}: id and title must be non-empty strings`);
  if (!LEVELS.includes(d.level)) throw new Error(`${where}: level must be "A1" or "A2", got ${JSON.stringify(d.level)}`);
  if (typeof d.nativeChecked !== 'boolean') throw new Error(`${where}: nativeChecked must be true or false`);
  if (!Array.isArray(d.lines) || d.lines.length < 2 || d.lines.length > 10) throw new Error(`${where}: needs 2–10 lines`);
  const lines = d.lines.map((l, n): Dialogue['lines'][number] => {
    const who = l?.who;
    if (who !== 'A' && who !== 'B') throw new Error(`${where} line ${n + 1}: who must be "A" or "B", got ${JSON.stringify(who)}`);
    if (!text(l.pt) || !text(l.en)) throw new Error(`${where} line ${n + 1}: pt and en must be non-empty strings`);
    if (l.pt.includes('_')) throw new Error(`${where} line ${n + 1}: "${l.pt}" contains a blank ("_"); a line is shown whole`);
    return { who, pt: l.pt, en: l.en };
  });
  return { id: d.id, topicId: pack.id, title: d.title, level: d.level as Level, nativeChecked: d.nativeChecked, lines };
}

/** A sentence's "change it" pair, checked for shape (the validator checks its language and that it differs). */
function toChange(where: string, c: unknown): Change {
  if (typeof c !== 'object' || c === null || Array.isArray(c)) throw new Error(`${where}: change must be an object {cue, pt, en}`);
  const { cue, pt, en } = c as Record<string, unknown>;
  if (!text(cue) || !text(pt) || !text(en)) throw new Error(`${where}: change needs non-empty cue, pt and en strings`);
  if (pt.includes('_')) throw new Error(`${where}: change "${pt}" contains a blank ("_"); a change is shown whole`);
  return { cue, pt, en };
}

/** Most English meanings an item keeps (display shows up to 3). */
const MAX_EN = 3;

export type Loaded = { topics: Topic[]; items: Item[]; sentences: Sentence[]; dialogues: Dialogue[] };

/**
 * v2 packs -> topics, items, sentences and dialogues. Checks shape only, throwing with the pack
 * (and item, sentence or dialogue) named; the language checks are the validator's job.
 * - Topics: core packs by `order`, then scenarios in the order given.
 * - Items (Rulings 1, 11 and 19): `pt` exactly as written; `en` = [pack gloss]; `kind` derived from
 *   `type` (chunk/frame -> 'phrase', verb/word -> 'word'). Nouns: gender from the written article;
 *   everything else: gender null. Chunks and frames: pos 'other'; verbs: pos 'verb'.
 *   Id = slug of the folded pt ('a conta, por favor' -> 'a-conta-por-favor'): stable across
 *   launches and pack order (learner data keys on it). The same folded pt in several packs is
 *   one Item listing every topic, with distinct glosses appended up to 3; a different type or pos
 *   between packs is an authoring error. Two different pts mapping to one id throw.
 * - Sentences: `teaches` pts -> item ids (matched folded; an unknown pt throws). Id 's-' + slug(pt),
 *   unique across packs. Band from the token count; outside 3–15 throws. A "_" (a blank) throws:
 *   sentences and dialogue lines are shown whole, and TOKEN would not count it. An optional `change`
 *   ("change it": {cue, pt, en}) is kept when present, and must be an object of non-empty strings
 *   whose pt has no "_".
 * - Dialogues: scenarios only, 2–10 lines, who A/B.
 */
export function loadPacks(packs: Pack[]): Loaded {
  const packIds = new Set<string>();
  const orders = new Map<number, string>();
  const topics = packs.map((p) => checkPack(p, packIds, orders));
  const core = topics.filter((t) => t.group === 'core').sort((a, b) => a.order! - b.order!);

  const byKey = new Map<string, { item: Item; packId: string }>();
  const ids = new Map<string, string>();
  for (const pack of packs) {
    for (const p of pack.items) {
      const item = toItem(pack, p);
      const key = fold(item.pt);
      const seen = byKey.get(key);
      if (seen) {
        const first = seen.item;
        if (first.type !== item.type || first.pos !== item.pos) {
          throw new Error(
            `"${p.pt}" is a ${item.type}/${item.pos} in pack "${pack.id}" but a ${first.type}/${first.pos} in pack "${seen.packId}"`,
          );
        }
        if (!first.topicIds.includes(pack.id)) first.topicIds.push(pack.id);
        if (!first.en.includes(item.en[0]) && first.en.length < MAX_EN) first.en.push(item.en[0]);
        continue;
      }
      const clash = ids.get(item.id);
      if (clash !== undefined) {
        throw new Error(`pack "${pack.id}" item "${p.pt}": id ${item.id} is already used by "${clash}"`);
      }
      ids.set(item.id, p.pt);
      byKey.set(key, { item, packId: pack.id });
    }
  }

  const sentences: Sentence[] = [];
  const sentenceIds = new Map<string, string>();
  const dialogues: Dialogue[] = [];
  const dialogueIds = new Map<string, string>();
  for (const pack of packs) {
    if (pack.sentences !== undefined && !Array.isArray(pack.sentences)) throw new Error(`pack "${pack.id}": sentences must be a list`);
    if (pack.dialogues !== undefined && !Array.isArray(pack.dialogues)) throw new Error(`pack "${pack.id}": dialogues must be a list`);
    for (const s of pack.sentences ?? []) {
      const where = `pack "${pack.id}" sentence "${s?.pt}"`;
      if (!text(s?.pt) || !text(s.en)) throw new Error(`${where}: pt and en must be non-empty strings`);
      if (s.pt.includes('_')) throw new Error(`${where}: contains a blank ("_"); a sentence is shown whole`);
      if (!Array.isArray(s.teaches) || s.teaches.length === 0) throw new Error(`${where}: teaches must be a non-empty list of item pts`);
      const teaches = s.teaches.map((pt) => {
        const found = typeof pt === 'string' ? byKey.get(fold(pt)) : undefined;
        if (found === undefined) throw new Error(`${where}: teaches ${JSON.stringify(pt)}, which is not an item`);
        return found.item.id;
      });
      const b = band(s.pt);
      if (typeof b === 'number') throw new Error(`${where}: has ${b} words; a sentence has 3–15`);
      const id = `s-${slug(s.pt)}`;
      const clash = sentenceIds.get(id);
      if (clash !== undefined) throw new Error(`${where}: id ${id} is already used by a sentence in pack "${clash}"`);
      sentenceIds.set(id, pack.id);
      const sentence: Sentence = { id, pt: s.pt, en: s.en, teaches, topicId: pack.id, band: b };
      if (s.change !== undefined) sentence.change = toChange(where, s.change);
      sentences.push(sentence);
    }
    for (const d of pack.dialogues ?? []) {
      const dialogue = toDialogue(pack, d);
      const clash = dialogueIds.get(dialogue.id);
      if (clash !== undefined) throw new Error(`pack "${pack.id}" dialogue "${dialogue.id}": id is already used in pack "${clash}"`);
      dialogueIds.set(dialogue.id, pack.id);
      dialogues.push(dialogue);
    }
  }

  return {
    topics: [...core, ...topics.filter((t) => t.group === 'scenario')],
    items: [...byKey.values()].map((v) => v.item),
    sentences,
    dialogues,
  };
}

/** The items of `packs` (see loadPacks). */
export function itemsFromPacks(packs: Pack[]): Item[] {
  return loadPacks(packs).items;
}

/** Whether an item can be dealt into Vocab, Listen or Speak: not a frame (text-to-speech would read the blank). */
export function practisable(item: Item): boolean {
  return item.type !== 'frame';
}

/**
 * Topic ids of the four v1 packs -> the scenario that took their items. A phone may have one
 * saved as its current topic or in an unfinished round.
 */
export const TOPIC_ALIASES: Record<string, string> = {
  restaurant: 'shops-services',
  butcher: 'shops-services',
  travel: 'shops-services',
  football: 'neighbours',
};

/** An old topic id -> its new one; any other id (a current topic, 'mixed', an unknown id) unchanged. */
export function resolveTopicId(id: string): string {
  return Object.prototype.hasOwnProperty.call(TOPIC_ALIASES, id) ? TOPIC_ALIASES[id] : id;
}

/** Shipped packs: core units in order, then scenarios in Topics order. */
export const PACKS: Pack[] = [coping, coreVerbs, connectors, shopsServices, neighbours];

const LOADED = loadPacks(PACKS);

export const TOPICS: Topic[] = LOADED.topics;
export const ITEMS: Item[] = LOADED.items;
export const SENTENCES: Sentence[] = LOADED.sentences;
export const DIALOGUES: Dialogue[] = LOADED.dialogues;

/** The sentences that teach an item, in pack order. */
export function sentencesFor(itemId: string): Sentence[] {
  return SENTENCES.filter((s) => s.teaches.includes(itemId));
}
