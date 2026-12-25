import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useLayoutEffect } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { ROUND_SIZE } from '../../src/config';
import { ITEMS, practisable } from '../../src/content/packs';
import { getMine } from '../../src/db/learner';
import { displayEn, displayPt, spokenPt } from '../../src/learn/display';
import type { ItemStates } from '../../src/learn/types';
import { gradeVocab, pickVocabRound, vocabDirectionOf, type VocabCard } from '../../src/learn/vocab';
import type { Round } from '../../src/state/round';
import {
  badTopic,
  CardHeading,
  DoneScreen,
  exerciseStyles as styles,
  MessageScreen,
  nothingToPractise,
  notPractisable,
  Problem,
  UnknownCard,
  type Action,
  type Message,
} from '../../src/ui/exercise';
import { HearIt } from '../../src/ui/HearIt';
import { isKnownCard, useRound, type Params } from '../../src/ui/useRound';

const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

const toWord: Action = { label: 'Back to the word', onPress: () => (router.canGoBack() ? router.back() : router.navigate('/library')) };

/**
 * A new round from the params: `item` -> that one card (Practise this word), in a skill it is due
 * or new in if it has one, else understand; `topic` (a topic id or 'mixed') -> up to ROUND_SIZE
 * cards (pickVocabRound, Ruling 34), each with its skill. With nothing to play, says why and where to go.
 */
async function deal(db: SQLiteDatabase, p: Params, key: string, states: Map<string, ItemStates>, now: number): Promise<Round | Message> {
  let topicId: string;
  let cards: VocabCard[];
  if (p.item !== undefined) {
    const item = ITEM_BY_ID.get(p.item);
    if (item === undefined) return { kind: 'message', key, text: `No word with id "${p.item}" in this version of dizla.`, actions: [], error: true };
    if (!practisable(item)) return notPractisable(key, item, [toWord]);
    topicId = item.topicIds[0];
    const [eligible] = pickVocabRound({ topicId: 'mixed', items: [item], states, mine: new Set([item.id]), now, size: 1 });
    cards = [{ item, skill: eligible?.skill ?? 'understand' }];
  } else {
    const bad = badTopic(key, p.topic);
    if (bad !== null) return bad;
    topicId = p.topic as string;
    const mine = await getMine(db);
    cards = pickVocabRound({ topicId, items: ITEMS, states, mine, now, size: ROUND_SIZE });
    if (cards.length === 0) return nothingToPractise(key, topicId, ITEMS.some((i) => mine.has(i.id)));
  }
  return { activity: 'vocab', topicId, itemIds: cards.map((c) => c.item.id), skills: cards.map((c) => c.skill), startedAt: now };
}

/**
 * Vocab: self-graded cards (plan, "Exercise design"). Each card is an item and the skill it grades,
 * fixed when dealt and saved with the round (Ruling 34): understand -> PT→EN (uncapped), say ->
 * EN→PT (at most level 2). Params: `topic` (a topic id or 'mixed'), `resume=1` (Continue: the
 * saved round), or `item` (Practise this word: a 1-card round). A card joins Mine when first shown,
 * and must have before it is graded. Each answer is saved at once (attempt + new level), so the
 * round can be resumed from any card; a finished round is cleared. The end says "Done: K of N
 * known"; nothing like a score is stored. The round logic is shared with Listen (useRound).
 */
export default function Vocab() {
  const params = useLocalSearchParams<Params>();
  const navigation = useNavigation();
  // face: whether Show was tapped.
  const { session, tappedCard, setFace, save } = useRound<boolean>({
    activity: 'vocab',
    name: 'Vocab',
    params,
    blankFace: false,
    deal,
    guardOf: (revealed) => String(revealed),
  });

  useLayoutEffect(() => navigation.setOptions({ title: 'Vocab' }), [navigation]);

  const show = () => {
    const s = tappedCard();
    if (s === null || s.face) return;
    setFace(s, true);
  };

  const answer = async (correct: boolean) => {
    const s = tappedCard();
    if (s === null || !s.face) return;
    const skill = s.skills[s.round.itemIds.indexOf(s.remaining[0])];
    await save(s, (now) => ({
      state: gradeVocab(vocabDirectionOf(skill), s.states.get(s.remaining[0]), correct, now).state,
      attempt: { correct, heard: null },
    }));
  };

  if (session.kind === 'loading') return <View style={styles.screen} />;
  if (session.kind === 'message') return <MessageScreen message={session} />;
  if (session.kind === 'done') {
    return <DoneScreen {...session} verb="known" first={params.item !== undefined ? toWord : undefined} />;
  }

  const { round, skills, remaining, face: revealed, note, problem } = session;
  const id = remaining[0];
  const item = ITEM_BY_ID.get(id);
  const index = round.itemIds.indexOf(id);
  if (item === undefined || index < 0) return <UnknownCard id={id} />;
  const direction = vocabDirectionOf(skills[index]);
  const cardKey = `${round.startedAt}:${id}`;
  const pt = (style: object) => (
    <Text style={style} accessibilityLanguage="pt-PT" accessibilityLiveRegion={style === styles.answer ? 'polite' : undefined}>
      {displayPt(item)}
    </Text>
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <CardHeading round={round} id={id} isKnown={isKnownCard} note={note} />

      <View testID="vocab-card" style={styles.card}>
        {direction === 'pt-en' ? (
          <>
            {pt(styles.big)}
            <HearIt key={cardKey} text={spokenPt(item)} />
            {revealed ? (
              <Text style={styles.answer} accessibilityLiveRegion="polite">
                {displayEn(item)}
              </Text>
            ) : (
              <Text style={styles.hint}>What does it mean? Then tap Show.</Text>
            )}
          </>
        ) : (
          <>
            <Text style={styles.big}>{displayEn(item)}</Text>
            {revealed ? (
              <>
                {pt(styles.answer)}
                <HearIt key={cardKey} text={spokenPt(item)} autoPlay />
              </>
            ) : (
              <Text style={styles.hint}>Say or think the Portuguese, then tap Show.</Text>
            )}
          </>
        )}

        <Problem text={problem} />

        {revealed ? (
          <View style={styles.row}>
            <Pressable accessibilityRole="button" onPress={() => void answer(true)} style={({ pressed }) => [styles.act, styles.grow, pressed && styles.pressed]}>
              <Text style={styles.actText}>Knew it</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => void answer(false)} style={({ pressed }) => [styles.act, styles.grow, styles.gap, pressed && styles.pressed]}>
              <Text style={styles.actText}>Not yet</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable accessibilityRole="button" onPress={show} style={({ pressed }) => [styles.act, pressed && styles.pressed]}>
            <Text style={styles.actText}>Show</Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}
