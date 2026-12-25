import { ITEMS, PACKS, practisable } from '../../content/packs';
import { speakCandidates as candidatesWith, neighbours, wrongAnswers, type NounGenders } from '../candidates';
import { callTake } from '../judge';
import { heardNothing, squash, withTranscript } from '../open';
import { fold } from '../search';
import type { Item } from '../types';
import NOUN_GENDERS from '../__fixtures__/noun-genders.json';
import VERB_FORMS from '../__fixtures__/verb-forms.json';

const FORMS: Record<string, { form: string; tags: string }[]> = VERB_FORMS;
const GENDERS: NounGenders = new Map(Object.entries(NOUN_GENDERS as Record<string, 'm' | 'f' | 'mf'>));
const candidates = (i: Item) => candidatesWith(i, i.pos === 'verb' ? FORMS[i.pt] : [], GENDERS);

const pack = (pt: string): Item => {
  const found = ITEMS.find((i) => i.pt === pt);
  if (!found) throw new Error(`no pack item ${pt}`);
  return found;
};

/**
 * One scored take: `favour` is the text the audio fits best (-2), the target fits next best
 * (-10: what a closed set alone would call correct), everything else badly (-80).
 */
function take(item: Item, transcript: string, favour: string) {
  const cands = candidates(item);
  const texts = withTranscript(cands, transcript);
  const score = (t: string, i: number) => (squash(t) === squash(favour) ? -2 : i === 0 ? -10 : -80);
  const all = texts.map(score);
  return callTake(transcript, cands, all.slice(0, cands.length), texts.length > cands.length ? all[cands.length] : null, wrongAnswers(item)).call;
}

describe('Ruling 48: confusable pack neighbours', () => {
  it('"the match" (o jogo): saying "o golo" is a mistake, heard "o golo"', () => {
    expect(candidates(pack('o jogo'))).toContain('o golo');
    expect(take(pack('o jogo'), 'O golo.', 'o golo')).toEqual({ kind: 'mistake', heard: 'o golo' });
  });

  it('o talho and o talhante are each other\'s neighbours', () => {
    expect(neighbours(pack('o talho'))).toContain('o talhante');
    expect(neighbours(pack('o talhante'))).toContain('o talho');
    expect(take(pack('o talho'), 'o talhante', 'o talhante')).toEqual({ kind: 'mistake', heard: 'o talhante' });
    expect(take(pack('o talhante'), 'o talho', 'o talho')).toEqual({ kind: 'mistake', heard: 'o talho' });
  });

  it('"goal": a baliza is not a candidate for o golo (both mean goal), nor the other way', () => {
    expect(candidates(pack('o golo')).map(fold)).not.toContain(fold('a baliza'));
    expect(candidates(pack('a baliza')).map(fold)).not.toContain(fold('o golo'));
  });

  it('a neighbour is never the target and never repeated', () => {
    for (const i of ITEMS) {
      const out = candidates(i);
      expect(new Set(out.map(fold)).size).toBe(out.length);
      expect(neighbours(i).map(squash)).not.toContain(squash(out[0]));
    }
  });
});

describe('Ruling 48 guards', () => {
  it('a transcript equal to the target (spaces, accents, case aside) is never a mistake', () => {
    // The scores favour the variant "a talho", but the transcript is the target.
    const cands = ['o talho', 'a talho'];
    expect(callTake('O talho!', cands, [-20, -5], null).call).toEqual({ kind: 'unsure', heard: null });
  });

  it('a transcript equal to another candidate is never correct', () => {
    const cands = ['o jogo', 'a jogo', 'o golo'];
    expect(callTake('o golo', cands, [-5, -40, -20], null).call).toEqual({ kind: 'unsure', heard: null });
    expect(callTake('Ogolo', cands, [-5, -40, -20], null).call).toEqual({ kind: 'unsure', heard: null });
  });

  it('a transcript equal to another pack item that is not a candidate is never correct', () => {
    // "a sopa" is not a candidate for a ementa; a closed set alone would call the target.
    expect(candidates(pack('a ementa')).map(fold)).not.toContain('a sopa');
    expect(callTake('a sopa', candidates(pack('a ementa')), candidates(pack('a ementa')).map((_, i) => (i === 0 ? -5 : -40)), -2, wrongAnswers(pack('a ementa'))).call.kind).toBe('unsure');
  });

  it('"goal": a baliza said for o golo is not a wrong answer (both mean goal)', () => {
    expect(wrongAnswers(pack('o golo')).map(fold)).not.toContain(fold('a baliza'));
    expect(wrongAnswers(pack('o golo')).map(fold)).toContain(fold('o jogo'));
    // "please" alone is no shared meaning: "a table for two, please" and "a ticket to Lisbon, please" differ.
    expect(wrongAnswers(pack('uma mesa para dois, por favor'))).toContain('um bilhete para Lisboa, por favor');
    expect(wrongAnswers(pack('a conta, por favor'))).toContain('queria meio quilo, por favor');
  });

  it('agreeing transcript and scores still decide as before', () => {
    expect(callTake('o jogo', ['o jogo', 'o golo'], [-5, -40], null).call).toEqual({ kind: 'correct', heard: 'o jogo' });
    expect(callTake('o golo', ['o jogo', 'o golo'], [-40, -5], null).call).toEqual({ kind: 'mistake', heard: 'o golo' });
  });
});

describe('frames and function-word glosses (Review Focus 2, ruling P12)', () => {
  const frame: Item = {
    id: 'queria-se-faz-favor', pt: 'Queria ___, se faz favor.', en: ["I'd like ___, please."], type: 'frame', kind: 'phrase', pos: 'other', gender: null, topicIds: ['s'],
  };
  const queria = pack('queria um café');

  it('a frame is never a wrong answer or a neighbour', () => {
    const items = [...ITEMS, frame];
    expect(wrongAnswers(queria, items)).not.toContain(frame.pt);
    expect(neighbours(queria, items)).not.toContain(frame.pt);
    expect(wrongAnswers(queria, items)).toEqual(wrongAnswers(queria, ITEMS));
  });

  it('two items glossed "and" share that sense (not wrong answers for each other); ", please" alone is no shared sense', () => {
    const e: Item = { id: 'e', pt: 'e', en: ['and'], type: 'word', kind: 'word', pos: 'other', gender: null, topicIds: ['c'] };
    const mais: Item = { ...e, id: 'mais-x', pt: 'mais x', en: ['and'] };
    const com: Item = { ...e, id: 'com', pt: 'com', en: ['with'] };
    expect(wrongAnswers(e, [e, mais, com])).toEqual(['com']);
    expect(wrongAnswers(pack('uma mesa para dois, por favor'))).toContain('um bilhete para Lisboa, por favor');
  });
});

describe('pack-wide: saying another item of the same pack is never correct', () => {
  // The same thanks, said by a man or by a woman: one English meaning, so either is right (Ruling 48).
  const sameMeaning = new Set(['obrigado|obrigada', 'obrigada|obrigado']);
  for (const p of PACKS) {
    it(`pack ${p.id}`, () => {
      // Frames are never dealt or said (Review Focus 2), so they are neither target nor transcript.
      const inPack = ITEMS.filter((i) => i.topicIds.includes(p.id) && practisable(i));
      const bad: string[] = [];
      for (const target of inPack) {
        for (const other of inPack) {
          if (other.id === target.id || heardNothing(other.pt) || sameMeaning.has(`${target.pt}|${other.pt}`)) continue;
          const call = take(target, other.pt, other.pt);
          if (call.kind === 'correct') bad.push(`${target.pt} <- "${other.pt}"`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
});
