import { ITEMS } from '../../content/packs';
import { matchesMeaning, STOPWORDS } from '../listen';
import type { Item } from '../types';

function item(pt: string, en: string[], extra: Partial<Item> = {}): Item {
  return { id: pt, pt, en, kind: 'word', pos: 'noun', gender: null, topicIds: [], ...extra };
}

const conta = item('a conta', ['the bill'], { gender: 'f' });
const ementa = item('a ementa', ['the menu'], { gender: 'f' });
const jogar = item('jogar', ['to play (a game)'], { pos: 'verb' });

describe('matchesMeaning (brief cases)', () => {
  it('"bill" and "the bill" match a conta', () => {
    expect(matchesMeaning('bill', conta)).toBe(true);
    expect(matchesMeaning('the bill', conta)).toBe(true);
  });
  it('"menu" matches a ementa', () => expect(matchesMeaning('menu', ementa)).toBe(true));
  it('"play" matches jogar', () => expect(matchesMeaning('play', jogar)).toBe(true));
  it('"train" does not match a conta', () => expect(matchesMeaning('train', conta)).toBe(false));
  it('empty input is false', () => expect(matchesMeaning('', conta)).toBe(false));
});

describe('matchesMeaning (normalisation)', () => {
  it('whitespace-only input is false', () => expect(matchesMeaning('   \t ', conta)).toBe(false));
  it('ignores case, accents, punctuation and extra spaces', () => {
    expect(matchesMeaning('  The   BILL! ', conta)).toBe(true);
    expect(matchesMeaning('café', item('o café', ['coffee', 'café']))).toBe(true);
  });
  it('strips a leading a/an/to from typed text', () => {
    expect(matchesMeaning('a bill', conta)).toBe(true);
    expect(matchesMeaning('to play', jogar)).toBe(true);
    expect(matchesMeaning('an apple', item('a maçã', ['apple']))).toBe(true);
  });
  it('ignores the parenthetical note, and accepts it too', () => {
    expect(matchesMeaning('play', jogar)).toBe(true);
    expect(matchesMeaning('play a game', jogar)).toBe(true);
    expect(matchesMeaning('to play (a game)', jogar)).toBe(true);
  });
  it('matches any of several senses', () => {
    const it2 = item('o prato', ['the plate', 'the dish']);
    expect(matchesMeaning('dish', it2)).toBe(true);
    expect(matchesMeaning('plate', it2)).toBe(true);
  });
  it('multi-word typed text needs every content word in one sense', () => {
    const it2 = item('o prato', ['the plate', 'the dish']);
    expect(matchesMeaning('plate dish', it2)).toBe(true); // extras allowed
    expect(matchesMeaning('plate fork', it2)).toBe(true);
    expect(matchesMeaning('fork', it2)).toBe(false);
    expect(matchesMeaning('the main course', item('o prato principal', ['the main course']))).toBe(true);
    expect(matchesMeaning('main dish', item('o prato principal', ['the main course']))).toBe(false);
    expect(matchesMeaning('course', item('o prato principal', ['the main course']))).toBe(false);
  });
  it('word order does not matter, but partial words do not match', () => {
    expect(matchesMeaning('course main', item('x', ['the main course']))).toBe(true);
    expect(matchesMeaning('bil', conta)).toBe(false);
  });
});

describe('matchesMeaning (coverage of the whole sense, qualifiers, plurals)', () => {
  const find = (pt: string) => {
    const i = ITEMS.find((x) => x.pt === pt);
    if (!i) throw new Error(`pack item missing: ${pt}`);
    return i;
  };
  const phrase = (en: string) => item('x', [en], { kind: 'phrase', pos: 'other' });
  it('words in parentheses are never enough on their own, but may be typed as extras', () => {
    expect(matchesMeaning('game', jogar)).toBe(false);
    expect(matchesMeaning('play', jogar)).toBe(true);
    expect(matchesMeaning('play a game', jogar)).toBe(true);
    expect(matchesMeaning('bus', find('a paragem'))).toBe(false);
    expect(matchesMeaning('bus stop', find('a paragem'))).toBe(true);
    expect(matchesMeaning('stop', find('a paragem'))).toBe(true);
  });
  it('every content word outside parentheses must be typed', () => {
    expect(matchesMeaning('card', find('o cartão vermelho'))).toBe(false);
    expect(matchesMeaning('red', find('o cartão vermelho'))).toBe(false);
    expect(matchesMeaning('red card', find('o cartão vermelho'))).toBe(true);
    expect(matchesMeaning('catch a bus', find('apanhar'))).toBe(true);
    expect(matchesMeaning('catch', find('apanhar'))).toBe(true);
    expect(matchesMeaning('goal posts', find('a baliza'))).toBe(true);
    const glass = item('o copo de vinho', ['the wine glass']);
    expect(matchesMeaning('wine', glass)).toBe(false);
    expect(matchesMeaning('glass', glass)).toBe(false);
    expect(matchesMeaning('wine glass', glass)).toBe(true);
    const ham = item('o fiambre', ['(cooked) ham']);
    expect(matchesMeaning('cooked', ham)).toBe(false);
    expect(matchesMeaning('ham', ham)).toBe(true);
  });
  it('extra typed words are allowed', () => {
    expect(matchesMeaning('bill train', conta)).toBe(true);
    expect(matchesMeaning('can I have the bill', phrase('the bill, please'))).toBe(true);
  });
  it('tolerates a trailing s/es, never on words of 3 letters or fewer', () => {
    expect(matchesMeaning('bills', conta)).toBe(true);
    expect(matchesMeaning('glasses', item('o copo', ['the glass']))).toBe(true);
    expect(matchesMeaning('glass', item('o copo', ['the glasses']))).toBe(true);
    expect(matchesMeaning('buses', item('o autocarro', ['the bus']))).toBe(false);
    expect(matchesMeaning('bus', item('o autocarro', ['the buses']))).toBe(false);
  });
  it('"please" is a stopword', () => {
    expect(STOPWORDS.has('please')).toBe(true);
    expect(matchesMeaning('please', phrase('the bill, please'))).toBe(false);
    expect(matchesMeaning('bill', phrase('the bill, please'))).toBe(true);
    expect(matchesMeaning('table for two', phrase('a table for two, please'))).toBe(true);
    expect(matchesMeaning('table', phrase('a table for two, please'))).toBe(false);
  });
  it('comma/semicolon glosses are separate senses; commas in parentheses do not split', () => {
    const leave = item('partir', ['to leave, depart']);
    expect(matchesMeaning('leave', leave)).toBe(true);
    expect(matchesMeaning('depart', leave)).toBe(true);
    expect(matchesMeaning('to leave, depart', leave)).toBe(true);
    expect(matchesMeaning('small', item('y', ['big; large']))).toBe(false);
    expect(matchesMeaning('tram', find('a paragem'))).toBe(false);
    expect(matchesMeaning('mince', find('a carne picada'))).toBe(true);
    expect(matchesMeaning('minced meat', find('a carne picada'))).toBe(true);
    expect(matchesMeaning('smoked sausage', find('o chouriço'))).toBe(true);
    expect(matchesMeaning('chouriço', find('o chouriço'))).toBe(true);
  });
  it('clitics are dropped; i/it/its/im/id/ive are stopwords', () => {
    const stop = phrase("where's the bus stop?");
    expect(matchesMeaning('where is the bus stop', stop)).toBe(true);
    expect(matchesMeaning('bus stop', stop)).toBe(false);
    expect(matchesMeaning('like a coffee', phrase("I'd like a coffee"))).toBe(true);
    expect(matchesMeaning('i would like a coffee', phrase("I'd like a coffee"))).toBe(true);
    expect(matchesMeaning('im watching the match', phrase("I'm watching the match"))).toBe(true);
    expect(matchesMeaning('its a goal', phrase("it's a goal!"))).toBe(true);
    expect(matchesMeaning('could I slice it', phrase('could you slice it?'))).toBe(false);
    expect(matchesMeaning('could you slice it', phrase('could you slice it?'))).toBe(true);
    expect(matchesMeaning('it', phrase("it's a goal!"))).toBe(false);
  });
  it('treats U+2018 and U+02BC as apostrophes', () => {
    expect(matchesMeaning('where\u2018s the bus stop', phrase("where's the bus stop?"))).toBe(true);
    expect(matchesMeaning('where\u02BCs the bus stop', phrase("where's the bus stop?"))).toBe(true);
    expect(matchesMeaning('butcher\u02BCs shop', find('o talho'))).toBe(true);
  });
  it('negation guard', () => {
    expect(matchesMeaning('not the bill', conta)).toBe(false);
    expect(matchesMeaning('no bill', conta)).toBe(false);
    expect(matchesMeaning('never the bill', conta)).toBe(false);
    expect(matchesMeaning("isn't the bill", conta)).toBe(false);
    expect(matchesMeaning('dont bill', conta)).toBe(false);
    expect(matchesMeaning('cant play', jogar)).toBe(false);
    expect(matchesMeaning('cannot play', jogar)).toBe(false);
    expect(matchesMeaning('nothing play', jogar)).toBe(false);
    expect(matchesMeaning('none play', jogar)).toBe(false);
    expect(matchesMeaning('neither play', jogar)).toBe(false);
    expect(matchesMeaning('nor play', jogar)).toBe(false);
    expect(matchesMeaning('not now', item('x', ['not now']))).toBe(true);
    expect(matchesMeaning("don't worry", item('x', ["don't worry"]))).toBe(true);
    expect(matchesMeaning('want', item('x', ['to want']))).toBe(true);
  });
  it('"from" guard', () => {
    const ticket = phrase('a ticket to Lisbon, please');
    expect(matchesMeaning('ticket to lisbon', ticket)).toBe(true);
    expect(matchesMeaning('a ticket from Lisbon', ticket)).toBe(false);
    expect(matchesMeaning('ticket from porto to lisbon', phrase('a ticket from Porto to Lisbon'))).toBe(true);
  });
  it('talho vs talhante', () => {
    expect(matchesMeaning('butcher', find('o talho'))).toBe(false);
    expect(matchesMeaning("butcher's shop", find('o talho'))).toBe(true);
    expect(matchesMeaning('butcher', find('o talhante'))).toBe(true);
  });
});

describe('matchesMeaning (false positives)', () => {
  it('a single stopword is false', () => {
    for (const w of ['the', 'a', 'an', 'to', 'of', 'and', 'or']) {
      expect(matchesMeaning(w, conta)).toBe(false);
      expect(matchesMeaning(w, item('x', ['the bill of the day']))).toBe(false);
    }
  });
  it('only stopwords is false', () => {
    expect(matchesMeaning('the a to', conta)).toBe(false);
  });
  it('sharing only a stopword with the gloss is false', () => {
    expect(matchesMeaning('the train', conta)).toBe(false);
    expect(matchesMeaning('to eat', jogar)).toBe(false);
    expect(matchesMeaning('a game of chess', item('x', ['a game of cards']))).toBe(false);
  });
  it('lists the stopwords explicitly', () => {
    expect([...STOPWORDS]).toEqual(expect.arrayContaining(['the', 'a', 'an', 'to', 'of', 'and', 'or']));
  });
});

describe('matchesMeaning against real pack data', () => {
  const LEAD = /^(the|to)\s+/i;
  it('has items to test', () => expect(ITEMS.length).toBeGreaterThan(50));

  it('every item matches its own glosses', () => {
    const failures = ITEMS.flatMap((i) => i.en.filter((g) => !matchesMeaning(g, i)).map((g) => `${i.pt}: ${g}`));
    expect(failures).toEqual([]);
  });
  it('every item matches its glosses without a leading the/to', () => {
    const failures = ITEMS.flatMap((i) =>
      i.en.filter((g) => !matchesMeaning(g.replace(LEAD, ''), i)).map((g) => `${i.pt}: ${g}`),
    );
    expect(failures).toEqual([]);
  });
  it('an unrelated gloss from another item never matches', () => {
    const content = (g: string) =>
      g
        .replace(/\(.*?\)/g, ' ')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w && !STOPWORDS.has(w));
    const failures: string[] = [];
    ITEMS.forEach((i, idx) => {
      const own = new Set(i.en.flatMap(content));
      const other = ITEMS.slice(idx + 1)
        .concat(ITEMS.slice(0, idx))
        .find((o) => o.en.every((g) => content(g).length > 0 && content(g).every((w) => !own.has(w))));
      if (!other) throw new Error(`no unrelated item found for ${i.pt}`);
      if (matchesMeaning(other.en[0], i)) failures.push(`${i.pt} accepted "${other.en[0]}"`);
    });
    expect(failures).toEqual([]);
  });

  it('no item\'s own gloss is accepted by another word item (known pairs aside)', () => {
    // Known, accepted overlaps: both are "goal"; "butcher's shop" covers "butcher"; "smoked sausage" covers "sausage".
    const allowed = new Set(['o golo|a baliza', 'a baliza|o golo', 'o talho|o talhante', 'o chouriço|a salsicha']);
    const collisions: string[] = [];
    for (const a of ITEMS) {
      for (const b of ITEMS) {
        if (a === b || a.kind !== 'word' || b.kind !== 'word') continue;
        for (const g0 of a.en) {
          const g = g0.replace(/\([^)]*\)/g, ' '); // qualifiers excluded
          if (matchesMeaning(g, b) && !allowed.has(`${a.pt}|${b.pt}`)) collisions.push(`"${g}" (${a.pt}) accepted by ${b.pt}`);
        }
      }
    }
    expect(collisions).toEqual([]);
  });
});
