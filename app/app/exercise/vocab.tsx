import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ROUND_SIZE } from '../../src/config';
import { ITEMS, TOPICS } from '../../src/content/packs';
import { attemptsSince, getMine, getStates, markMet, openLearner, saveGrade } from '../../src/db/learner';
import { activityInfo, topicLabel } from '../../src/learn/activities';
import { displayEn, displayPt, spokenPt } from '../../src/learn/display';
import type { ItemStates, Skill } from '../../src/learn/types';
import { gradeVocab, pickVocabRound, tallyRound, vocabDirectionOf, type VocabCard } from '../../src/learn/vocab';
import { cardSkills, clearRound, loadRound, startRound, type Round } from '../../src/state/round';
import { dbErrorText } from '../../src/ui/errors';
import { HearIt } from '../../src/ui/HearIt';

type Params = { topic?: string; item?: string; resume?: string };

/** A way out of a screen with nothing to play. */
type Action = { label: string; onPress: () => void };

type Playing = {
  kind: 'card';
  /** The params this session was set up for. */
  key: string;
  round: Round;
  /** The skill each card of the round grades, parallel to round.itemIds (Ruling 34). */
  skills: Skill[];
  /** Card ids still to play, in order; the first is on screen. */
  remaining: string[];
  states: Map<string, ItemStates>;
  revealed: boolean;
  /** Cards of a resumed round that this version lacks (from loadRound); shown on the first card only. */
  note: string | null;
  /** A failed save or markMet, shown with the card still there. */
  problem: string | null;
};

type Session =
  | { kind: 'loading' }
  | { kind: 'message'; key: string; text: string; hint?: string; actions: Action[]; error?: boolean }
  | Playing
  | { kind: 'done'; key: string; round: Round; known: number; answered: number };

/**
 * Show and Knew it / Not yet sit where the other set was: a tap that lands this soon after the
 * buttons changed is the second half of a double tap and is ignored (no false grade, no reveal).
 */
const TAP_GUARD_MS = 400;

const VOCAB_SKILLS = activityInfo('vocab').skills;
const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

const toActivities: Action = { label: 'Back to Activities', onPress: () => router.navigate('/activities') };
const toWord: Action = { label: 'Back to the word', onPress: () => (router.canGoBack() ? router.back() : router.navigate('/library')) };

const keyOf = (p: Params) => `${p.topic ?? ''}|${p.item ?? ''}|${p.resume ?? ''}`;

const playing = (key: string, round: Round, states: Map<string, ItemStates>, remaining: string[], note: string | null): Playing => ({
  kind: 'card',
  key,
  round,
  skills: cardSkills(round),
  remaining,
  states,
  revealed: false,
  note,
  problem: null,
});

/**
 * A new round from the params: `item` -> that one card (Practise this word), in a skill it is due
 * or new in if it has one, else understand; `topic` (a topic id or 'mixed') -> up to ROUND_SIZE
 * cards (pickVocabRound, Ruling 34). Saved with each card's skill before the first card,
 * replacing any saved round (Ruling 26). With nothing to play, says why and where to go.
 */
async function deal(db: SQLiteDatabase, p: Params, key: string): Promise<Session> {
  let topicId: string;
  let cards: VocabCard[];
  const states = await getStates(db);
  const now = Date.now();
  if (p.item !== undefined) {
    const item = ITEM_BY_ID.get(p.item);
    if (item === undefined) return { kind: 'message', key, text: `No word with id "${p.item}" in this version of dizla.`, actions: [], error: true };
    topicId = item.topicIds[0];
    const [eligible] = pickVocabRound({ topicId: 'mixed', items: [item], states, mine: new Set([item.id]), now, size: 1 });
    cards = [{ item, skill: eligible?.skill ?? 'understand' }];
  } else {
    if (p.topic === undefined || p.topic === '') return { kind: 'message', key, text: 'No topic was given for this round.', actions: [toActivities], error: true };
    topicId = p.topic;
    if (topicId !== 'mixed' && !TOPICS.some((t) => t.id === topicId)) {
      return { kind: 'message', key, text: `No topic "${topicId}" in this version of dizla.`, actions: [toActivities], error: true };
    }
    const mine = await getMine(db);
    cards = pickVocabRound({ topicId, items: ITEMS, states, mine, now, size: ROUND_SIZE });
    if (cards.length === 0) {
      if (topicId !== 'mixed') {
        return {
          kind: 'message',
          key,
          text: `Nothing to practise in ${topicLabel(topicId, TOPICS)} right now: you have met every word here, and none is due for review yet.`,
          hint: 'Try Mixed or another topic in Activities.',
          actions: [toActivities],
        };
      }
      const metAny = ITEMS.some((i) => mine.has(i.id));
      return metAny
        ? {
            kind: 'message',
            key,
            text: 'Nothing to practise in Mixed right now: none of the words you have met is due for review yet.',
            hint: 'Pick a topic in Activities to meet new words.',
            actions: [toActivities],
          }
        : {
            kind: 'message',
            key,
            text: 'Nothing to practise in Mixed yet: it draws on words you have met, and you have met none so far.',
            hint: 'Start with a topic in Activities.',
            actions: [toActivities],
          };
    }
  }
  const round: Round = {
    activity: 'vocab',
    topicId,
    itemIds: cards.map((c) => c.item.id),
    skills: cards.map((c) => c.skill),
    startedAt: now,
  };
  await startRound(db, round);
  return playing(key, round, states, round.itemIds, null);
}

/**
 * Vocab: self-graded cards (plan, "Exercise design"). Each card is an item and the skill it grades,
 * fixed when dealt and saved with the round (Ruling 34): understand -> PT→EN (uncapped), say ->
 * EN→PT (at most level 2). Params: `topic` (a topic id or 'mixed'), `resume=1` (Continue: the
 * saved round), or `item` (Practise this word: a 1-card round). A card joins Mine when first shown,
 * and must have before it is graded. Each answer is saved at once (attempt + new level), so the
 * round can be resumed from any card; a finished round is cleared. The end says "Done: K of N
 * known"; nothing like a score is stored.
 */
export default function Vocab() {
  const params = useLocalSearchParams<Params>();
  const key = keyOf(params);
  const navigation = useNavigation();
  const [session, setSessionState] = useState<Session>({ kind: 'loading' });
  const sessionRef = useRef<Session>(session);
  const setSession = useCallback((s: Session) => {
    sessionRef.current = s;
    setSessionState(s);
  }, []);
  // Held while an answer is being saved.
  const busy = useRef(false);
  // Show / grade taps before this time (performance.now()) are ignored: see TAP_GUARD_MS.
  const tapsFrom = useRef(0);
  // markMet per card shown (`startedAt:id`): run once when first shown, awaited before grading.
  const met = useRef(new Map<string, Promise<void>>());

  useLayoutEffect(() => navigation.setOptions({ title: 'Vocab' }), [navigation]);

  /** markMet for a card, once; a failed attempt is forgotten so the next call retries. */
  const ensureMet = useCallback((mark: string, id: string): Promise<void> => {
    let p = met.current.get(mark);
    if (p === undefined) {
      p = (async () => markMet(await openLearner(), id, Date.now()))();
      met.current.set(mark, p);
      p.catch(() => met.current.delete(mark));
    }
    return p;
  }, []);

  /** Sets up the session the params ask for: resume the saved round, or deal a new one. */
  const begin = useCallback(
    async (p: Params, k: string, live: () => boolean, mode: 'params' | 'new' = 'params') => {
      setSession({ kind: 'loading' });
      const startNew: Action = { label: 'Start a new round', onPress: () => void begin(p, k, () => true, 'new') };
      let next: Session;
      try {
        const db = await openLearner();
        if (mode === 'params' && p.resume === '1') {
          const loaded = await loadRound(db, ITEMS);
          if (loaded.resumed === null || loaded.resumed.round.activity !== 'vocab') {
            next = {
              kind: 'message',
              key: k,
              text: 'There is no saved Vocab round to continue.',
              hint: loaded.note ?? 'It was finished, or a newer round took its place.',
              actions: p.topic ? [startNew] : [toActivities],
            };
          } else {
            const { round, remaining } = loaded.resumed;
            next = playing(k, round, await getStates(db), remaining, loaded.note);
          }
        } else {
          next = await deal(db, { topic: p.topic, item: p.item }, k);
        }
      } catch (e) {
        next = { kind: 'message', key: k, text: dbErrorText(e), actions: p.resume === '1' && p.topic ? [startNew] : [], error: true };
      }
      if (live()) setSession(next);
    },
    [setSession],
  );

  // On each visit. The screen stays mounted when left (tabs), so (Ruling 31): a round in progress
  // for these params carries on where the saved round says it is; otherwise the params are acted
  // on afresh (a finished round's end screen is not shown again).
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const p: Params = { topic: params.topic, item: params.item, resume: params.resume };
      const cur = sessionRef.current;
      (async () => {
        if (cur.kind === 'card' && cur.key === key) {
          try {
            const loaded = await loadRound(await openLearner(), ITEMS);
            const saved = loaded.resumed;
            if (saved !== null && saved.round.activity === 'vocab' && saved.round.startedAt === cur.round.startedAt) {
              if (live && saved.remaining.join() !== cur.remaining.join()) setSession({ ...cur, remaining: saved.remaining, revealed: false });
              return;
            }
          } catch (e) {
            if (live) setSession({ ...cur, problem: dbErrorText(e) });
            return;
          }
        }
        await begin(p, key, () => live);
      })();
      return () => {
        live = false;
      };
    }, [key, params.topic, params.item, params.resume, begin, setSession]),
  );

  const current = session.kind === 'card' ? session.remaining[0] : null;
  const startedAt = session.kind === 'card' ? session.round.startedAt : null;
  const revealedNow = session.kind === 'card' && session.revealed;

  // A new card, or Show: the buttons under the finger changed.
  useEffect(() => {
    tapsFrom.current = performance.now() + TAP_GUARD_MS;
  }, [current, startedAt, revealedNow]);

  // markMet when a card is first shown.
  useEffect(() => {
    if (current === null || startedAt === null) return;
    ensureMet(`${startedAt}:${current}`, current).catch((e: unknown) => {
      const s = sessionRef.current;
      if (s.kind === 'card' && s.remaining[0] === current) {
        setSession({ ...s, problem: `Couldn't add this word to your Library: ${dbErrorText(e)}` });
      }
    });
  }, [current, startedAt, ensureMet, setSession]);

  const tapAllowed = () => !busy.current && performance.now() >= tapsFrom.current;

  const show = () => {
    const s = sessionRef.current;
    if (!tapAllowed() || s.kind !== 'card' || s.revealed) return;
    setSession({ ...s, revealed: true });
  };

  const answer = async (correct: boolean) => {
    const s = sessionRef.current;
    if (!tapAllowed() || s.kind !== 'card' || !s.revealed) return;
    busy.current = true;
    try {
      const id = s.remaining[0];
      const skill = s.skills[s.round.itemIds.indexOf(id)];
      // In Mine before it is graded: retry a markMet that failed (or wait for one in flight).
      const mark = `${s.round.startedAt}:${id}`;
      try {
        await ensureMet(mark, id).catch(() => ensureMet(mark, id));
      } catch (e) {
        setSession({ ...s, problem: `Couldn't add this word to your Library: ${dbErrorText(e)}` });
        return;
      }
      // Never before the round's start (a clock set back would hide the answer from resume).
      const now = Math.max(Date.now(), s.round.startedAt);
      const { state } = gradeVocab(vocabDirectionOf(skill), s.states.get(id), correct, now);
      let db: SQLiteDatabase;
      try {
        db = await openLearner();
        await saveGrade(db, id, skill, state, { at: now, correct, heard: null });
      } catch (e) {
        setSession({ ...s, problem: `Couldn't save your answer: ${dbErrorText(e)}` });
        return;
      }
      const states = new Map(s.states).set(id, { ...s.states.get(id), [skill]: state });
      const remaining = s.remaining.slice(1);
      if (remaining.length > 0) {
        setSession({ ...s, remaining, states, revealed: false, note: null, problem: null });
        return;
      }
      try {
        // Each card counts by answers in its own skill (Ruling 34).
        const skillOf = new Map(s.round.itemIds.map((cardId, i) => [cardId, s.skills[i]]));
        const answers = (await attemptsSince(db, VOCAB_SKILLS, s.round.itemIds, s.round.startedAt)).filter(
          (a) => skillOf.get(a.itemId) === a.skill,
        );
        const { known, answered } = tallyRound(s.round.itemIds, answers);
        await clearRound(db);
        setSession({ kind: 'done', key: s.key, round: s.round, known, answered });
      } catch (e) {
        setSession({
          kind: 'message',
          key: s.key,
          text: `Your answers are saved, but the round couldn't be closed: ${dbErrorText(e)}`,
          actions: [toActivities],
          error: true,
        });
      }
    } finally {
      busy.current = false;
    }
  };

  if (session.kind === 'loading') return <View style={styles.screen} />;

  if (session.kind === 'message') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text style={session.error ? styles.error : styles.message} accessibilityLiveRegion={session.error ? 'polite' : undefined}>
          {session.text}
        </Text>
        {session.hint !== undefined && <Text style={styles.hint}>{session.hint}</Text>}
        <Buttons actions={session.actions} />
      </ScrollView>
    );
  }

  if (session.kind === 'done') {
    const { round, known, answered } = session;
    const actions: Action[] = [];
    if (params.item !== undefined) actions.push(toWord);
    else {
      const topic = TOPICS.find((t) => t.id === round.topicId);
      if (topic !== undefined) {
        actions.push({ label: `Back to ${topic.name}`, onPress: () => router.navigate({ pathname: '/topics/[id]', params: { id: topic.id } }) });
      }
    }
    actions.push(toActivities);
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text style={styles.done} accessibilityRole="header">{`Done: ${known} of ${answered} known`}</Text>
        <Text style={styles.hint}>Each word&apos;s dots in the Library show where it stands now.</Text>
        <Buttons actions={actions} />
      </ScrollView>
    );
  }

  const { round, skills, remaining, revealed, note, problem } = session;
  const id = remaining[0];
  const item = ITEM_BY_ID.get(id);
  const index = round.itemIds.indexOf(id);
  if (item === undefined || index < 0) {
    // loadRound and deal only hand over known cards: reaching here is a bug, said out loud.
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.error}>{`Card "${id}" is not in this version of dizla.`}</Text>
      </View>
    );
  }
  // Position among the cards this version can play (skipped ones aren't counted).
  const playable = round.itemIds.filter((cardId) => ITEM_BY_ID.has(cardId));
  const direction = vocabDirectionOf(skills[index]);
  const cardKey = `${round.startedAt}:${id}`;
  const pt = (style: object) => (
    <Text style={style} accessibilityLanguage="pt-PT" accessibilityLiveRegion={style === styles.answer ? 'polite' : undefined}>
      {displayPt(item)}
    </Text>
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.tag} accessibilityRole="header">
        {`${topicLabel(round.topicId, TOPICS)} · card ${playable.indexOf(id) + 1} of ${playable.length}`}
      </Text>
      {note !== null && <Text style={styles.error}>{note}</Text>}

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

        {problem !== null && (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {problem}
          </Text>
        )}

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

function Buttons({ actions }: { actions: Action[] }) {
  return (
    <>
      {actions.map((a) => (
        <Pressable key={a.label} accessibilityRole="button" onPress={a.onPress} style={({ pressed }) => [styles.act, pressed && styles.pressed]}>
          <Text style={styles.actText}>{a.label}</Text>
        </Pressable>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 16 },
  tag: { color: '#777', fontSize: 13 },
  card: { marginTop: 14 },
  big: { fontSize: 30, fontWeight: '700', color: '#111', marginTop: 4 },
  answer: { fontSize: 22, color: '#111', marginTop: 16 },
  hint: { color: '#777', fontSize: 14, marginTop: 14 },
  message: { fontSize: 16, color: '#333', lineHeight: 22 },
  done: { fontSize: 22, fontWeight: '600', color: '#111' },
  row: { flexDirection: 'row' },
  grow: { flex: 1 },
  gap: { marginLeft: 10 },
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginTop: 18, alignItems: 'center' },
  pressed: { backgroundColor: '#f3faf6' },
  actText: { fontSize: 16, color: '#111' },
  error: { color: '#b00020', fontSize: 14, marginTop: 10 },
});
