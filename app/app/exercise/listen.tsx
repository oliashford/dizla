import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useLayoutEffect } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ROUND_SIZE } from '../../src/config';
import { ITEMS } from '../../src/content/packs';
import { getMine } from '../../src/db/learner';
import { displayEn, displayPt, spokenPt } from '../../src/learn/display';
import { matchesMeaning } from '../../src/learn/listen';
import { pickRound } from '../../src/learn/round';
import { grade } from '../../src/learn/schedule';
import type { ItemStates } from '../../src/learn/types';
import type { Round } from '../../src/state/round';
import {
  badTopic,
  CardHeading,
  DoneScreen,
  exerciseStyles as styles,
  MessageScreen,
  nothingToPractise,
  Problem,
  UnknownCard,
  type Action,
  type Message,
} from '../../src/ui/exercise';
import { HearIt } from '../../src/ui/HearIt';
import { isKnownCard, useRound, type Params } from '../../src/ui/useRound';
import { bestPtVoice } from '../../src/voice/voice';

const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

/** The input's accessible name (and the tests' handle on it). */
const INPUT_LABEL = 'What it means, in English';

/**
 * The card on screen: what has been typed, and once Check is tapped, the auto-mark
 * (matchesMeaning) and the verdict to save, which "I was right" / "I was wrong" can flip.
 */
type Face = { typed: string; checked: null | { auto: boolean; verdict: boolean } };

const BLANK: Face = { typed: '', checked: null };

/**
 * Listen can't work without an offline pt-PT voice, and showing the text instead would make it
 * reading practice: with none, it shows the No pt-PT voice panel instead of any card.
 */
async function voiceCheck(key: string, again: Action): Promise<Message | null> {
  try {
    if ((await bestPtVoice()) !== null) return null;
    return {
      kind: 'message',
      key,
      noVoice: true,
      text: 'Listen plays Portuguese for you to understand, so it needs the Portuguese (Portugal) voice. Install it, then tap Check again.',
      actions: [again],
    };
  } catch (e) {
    return { kind: 'message', key, text: `Couldn't check for a pt-PT voice: ${e instanceof Error ? e.message : String(e)}`, actions: [again], error: true };
  }
}

/** A new round for `topic` (a topic id or 'mixed'): up to ROUND_SIZE cards due or new in hear (pickRound). */
async function deal(db: SQLiteDatabase, p: Params, key: string, states: Map<string, ItemStates>, now: number): Promise<Round | Message> {
  const bad = badTopic(key, p.topic);
  if (bad !== null) return bad;
  const topicId = p.topic as string;
  const mine = await getMine(db);
  const items = pickRound({ skill: 'hear', topicId, items: ITEMS, states, mine, now, size: ROUND_SIZE });
  if (items.length === 0) return nothingToPractise(key, topicId, ITEMS.some((i) => mine.has(i.id)));
  return { activity: 'listen', topicId, itemIds: items.map((i) => i.id), startedAt: now };
}

/**
 * Listen (plan, "Exercise design"): each card plays the Portuguese on arrival (▶︎ replays), with
 * the text hidden. The learner types the English and taps Check; matchesMeaning marks it, and the
 * Portuguese and English are shown with the verdict, which "I was right" / "I was wrong" can flip.
 * Next saves it, once, with the final verdict: an attempt on hear with what was typed (`heard`),
 * and on a wrong answer the same as the last mistake (the entry's 'you typed "…"'). Params:
 * `topic` (a topic id or 'mixed') and `resume=1` (Continue). Rounds, resume and the end are as in
 * Vocab (useRound); the end says "Done: K of N understood".
 */
export default function Listen() {
  const params = useLocalSearchParams<Params>();
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const { session, tappedCard, cardNow, setFace, save } = useRound<Face>({
    activity: 'listen',
    name: 'Listen',
    params,
    blankFace: BLANK,
    precheck: voiceCheck,
    deal,
    // Typing doesn't change the buttons; Check and each flip do.
    guardOf: (f) => (f.checked === null ? 'typing' : `checked:${f.checked.verdict}`),
  });

  useLayoutEffect(() => navigation.setOptions({ title: 'Listen' }), [navigation]);

  // Typing isn't a tap: it needs no guard, only the card to be unchecked.
  const type = (typed: string) => {
    const s = cardNow();
    if (s === null || s.face.checked !== null) return;
    setFace(s, { ...s.face, typed });
  };

  const check = () => {
    const s = tappedCard();
    if (s === null || s.face.checked !== null) return;
    const item = ITEM_BY_ID.get(s.remaining[0]);
    const typed = s.face.typed.trim();
    if (item === undefined || typed === '') return;
    const auto = matchesMeaning(typed, item);
    setFace(s, { typed, checked: { auto, verdict: auto } });
  };

  const flip = () => {
    const s = tappedCard();
    if (s === null || s.face.checked === null) return;
    setFace(s, { ...s.face, checked: { ...s.face.checked, verdict: !s.face.checked.verdict } });
  };

  const next = async () => {
    const s = tappedCard();
    if (s === null || s.face.checked === null) return;
    const { typed, checked } = s.face;
    const correct = checked.verdict;
    await save(s, (now, previous) => {
      const state = grade(previous, correct, now);
      if (!correct) state.lastWrong = typed;
      return { state, attempt: { correct, heard: typed } };
    });
  };

  if (session.kind === 'loading') return <View style={styles.screen} />;
  if (session.kind === 'message') return <MessageScreen message={session} />;
  if (session.kind === 'done') return <DoneScreen {...session} verb="understood" />;

  const { round, remaining, face, note, problem } = session;
  const id = remaining[0];
  const item = ITEM_BY_ID.get(id);
  if (item === undefined) return <UnknownCard id={id} />;
  const { typed, checked } = face;
  const empty = typed.trim() === '';

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={headerHeight}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <CardHeading round={round} id={id} isKnown={isKnownCard} note={note} />

        <View testID="listen-card" style={styles.card}>
          <HearIt key={`${round.startedAt}:${id}`} text={spokenPt(item)} autoPlay />

          {checked === null ? (
            <>
              <Text style={styles.hint}>What does it mean? Type it in English, then tap Check.</Text>
              <TextInput
                accessibilityLabel={INPUT_LABEL}
                value={typed}
                onChangeText={type}
                onSubmitEditing={check}
                placeholder="In English"
                placeholderTextColor="#999"
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                autoComplete="off"
                returnKeyType="done"
                submitBehavior="blurAndSubmit"
                style={own.input}
              />
              <Problem text={problem} />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: empty }}
                disabled={empty}
                onPress={check}
                style={({ pressed }) => [styles.act, empty && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.actText}>Check</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.answer} accessibilityLanguage="pt-PT">
                {displayPt(item)}
              </Text>
              <Text style={own.en}>{displayEn(item)}</Text>
              <Text style={styles.hint}>{`You typed "${typed}"`}</Text>
              <Text style={[own.verdict, checked.verdict ? own.right : own.wrong]} accessibilityLiveRegion="polite">
                {`${checked.verdict ? 'Right' : 'Not quite'}${checked.verdict !== checked.auto ? ' (your call)' : ''}`}
              </Text>
              <Problem text={problem} />
              <View style={styles.row}>
                <Pressable accessibilityRole="button" onPress={flip} style={({ pressed }) => [styles.act, styles.grow, pressed && styles.pressed]}>
                  <Text style={styles.actText}>{checked.verdict ? 'I was wrong' : 'I was right'}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => void next()} style={({ pressed }) => [styles.act, styles.grow, styles.gap, pressed && styles.pressed]}>
                  <Text style={styles.actText}>Next</Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const own = StyleSheet.create({
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 12, padding: 12, fontSize: 18, color: '#111', marginTop: 10 },
  en: { fontSize: 18, color: '#333', marginTop: 6 },
  verdict: { fontSize: 18, fontWeight: '600', marginTop: 14 },
  right: { color: '#0a5' },
  wrong: { color: '#b00020' },
});
