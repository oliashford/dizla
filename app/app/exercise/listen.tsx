import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useLayoutEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ROUND_SIZE } from '../../src/config';
import { ITEMS } from '../../src/content/packs';
import { getMine } from '../../src/db/learner';
import { displayEn, displayPt, spokenPt } from '../../src/learn/display';
import { meaningMatch } from '../../src/learn/listen';
import { pickRound } from '../../src/learn/round';
import { grade, gradeHelped } from '../../src/learn/schedule';
import type { ItemStates, SkillState } from '../../src/learn/types';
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
import { isKnownCard, useRound, type Answer, type Params } from '../../src/ui/useRound';
import { bestPtVoice } from '../../src/voice/voice';

const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

/** The input's accessible name (and the tests' handle on it). */
const INPUT_LABEL = 'What it means, in English';

/**
 * The card on screen: what has been typed; whether its audio has played to the end at least once
 * (Ruling 41: until then it can't be answered); whether the word was shown (Ruling 43); and once
 * answered, either Check's auto-mark (meaningMatch) and the verdict to save, which "I was
 * right" / "I was wrong" can flip, or I don't know (Ruling 42). `spelt`: the sense a misspelt
 * answer matched (Ruling 52), shown while the verdict is right; null when it matched as typed.
 */
type Face = {
  typed: string;
  played: boolean;
  shown: boolean;
  /** `saved`: the answer is in the database (saved when revealed); a flip then updates that row. */
  checked: null | { kind: 'typed'; auto: boolean; spelt: string | null; verdict: boolean; saved: boolean } | { kind: 'idk'; saved: boolean };
};

const BLANK: Face = { typed: '', played: false, shown: false, checked: null };

/**
 * What an answered face saves: hear graded, the attempt with what was typed. I don't know: wrong,
 * nothing heard, no last mistake. Right with the word shown: helped (gradeHelped). Wrong: what
 * was typed is the last mistake.
 */
function answerOf(face: Face): (now: number, previous: SkillState | undefined) => Answer {
  const { typed, shown, checked } = face;
  if (checked === null) throw new Error('answerOf: the card is not answered');
  if (checked.kind === 'idk') return (now, previous) => ({ state: grade(previous, false, now), attempt: { correct: false, heard: null } });
  const { verdict } = checked;
  if (verdict && shown) {
    return (now, previous) => ({ state: gradeHelped(previous, now), attempt: { correct: false, heard: typed, helped: true } });
  }
  return (now, previous) => {
    const state = grade(previous, verdict, now);
    if (!verdict) state.lastWrong = typed;
    return { state, attempt: { correct: verdict, heard: typed } };
  };
}

/** The same face, marked saved. */
function savedFace(face: Face): Face {
  if (face.checked === null) throw new Error('savedFace: the card is not answered');
  return { ...face, checked: { ...face.checked, saved: true } };
}

/**
 * The verdict line after Check: a right answer with the word shown is "helped" (Ruling 43); one
 * right only by a misspelling shows the spelling, "Right — spelt: the waiter" (Ruling 52).
 */
function verdictText(verdict: boolean, auto: boolean, shown: boolean, spelt: string | null): string {
  const said = verdict ? (shown ? 'Right, with the word shown' : 'Right') : 'Not quite';
  if (verdict && auto && spelt !== null) return `${said} — spelt: ${spelt}`;
  return `${said}${verdict !== auto ? ' (your call)' : ''}`;
}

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
 * the text hidden. Nothing can be answered until the card has played to the end once (Ruling 41:
 * "Play it first"; a lost voice or a speech failure is shown by HearIt and leaves it so).
 * The learner types the English and taps Check; meaningMatch marks it (a misspelling is right,
 * with the spelling shown: Ruling 52), and the Portuguese and
 * English are shown with the verdict, which "I was right" / "I was wrong" can flip. Or they tap
 * I don't know (Ruling 42): the Portuguese and English are shown, the audio plays once more, and
 * there is nothing to flip. Show the word (Ruling 43) shows the Portuguese above the input; a
 * right answer after it is "helped".
 * The answer is saved the moment it is revealed (Check or I don't know), so leaving or a kill
 * can't lose it: an attempt on hear with what was typed (`heard`), and on a wrong answer the same
 * as the last mistake (the entry's 'you typed "…"'); I don't know is wrong with nothing heard and
 * no last mistake; helped keeps the level, due tomorrow (gradeHelped). A flip updates that same
 * row and regrades from the state before the card (useRound's resave), so one row per card.
 * Next only moves on (or retries a save that failed). Params: `topic` (a topic id or 'mixed') and `resume=1` (Continue). Rounds,
 * resume and the end are as in Vocab (useRound); the end says "Done: K of N understood", plus
 * " · H with the word shown" when any card was helped.
 */
export default function Listen() {
  const params = useLocalSearchParams<Params>();
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const { session, tappedCard, cardNow, setFace, save, resave, advance } = useRound<Face>({
    activity: 'listen',
    name: 'Listen',
    params,
    blankFace: BLANK,
    precheck: voiceCheck,
    deal,
    // Typing and the card having played don't put a new button under the finger (a tap on a
    // disabled button does nothing); Show the word, Check, I don't know and each flip do.
    guardOf: (f) =>
      f.checked === null ? `typing:${f.shown}` : f.checked.kind === 'idk' ? 'idk' : `checked:${f.checked.verdict}`,
  });

  useLayoutEffect(() => navigation.setOptions({ title: 'Listen' }), [navigation]);

  // The HearIt (by key) that is speaking now, for "Listening…". Not part of the face: it changes no button.
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const speakingChanged = (key: string, speaking: boolean) => setSpeakingKey((k) => (speaking ? key : k === key ? null : k));

  // Typing isn't a tap: it needs no guard, only the card to be unchecked.
  const type = (typed: string) => {
    const s = cardNow();
    if (s === null || s.face.checked !== null) return;
    setFace(s, { ...s.face, typed });
  };

  // HearIt's speech for card `id` played to the end. Not a tap: no guard.
  const played = (id: string) => {
    const s = cardNow();
    if (s === null || s.remaining[0] !== id || s.face.played) return;
    setFace(s, { ...s.face, played: true });
  };

  const show = () => {
    const s = tappedCard();
    if (s === null || s.face.checked !== null || !s.face.played || s.face.shown) return;
    setFace(s, { ...s.face, shown: true });
  };

  const check = () => {
    const s = tappedCard();
    if (s === null || s.face.checked !== null || !s.face.played) return;
    const item = ITEM_BY_ID.get(s.remaining[0]);
    const typed = s.face.typed.trim();
    if (item === undefined || typed === '') return;
    const { ok: auto, spelt } = meaningMatch(typed, item);
    reveal(s, { ...s.face, typed, checked: { kind: 'typed', auto, spelt, verdict: auto, saved: false } });
  };

  /** Shows the answered face and saves it at once (a failure is shown; Next retries it). */
  const reveal = (s: NonNullable<ReturnType<typeof tappedCard>>, face: Face) => {
    setFace(s, face);
    void save({ ...s, face }, answerOf(face), { stay: savedFace(face) });
  };

  // What was typed is dropped: nothing was answered.
  const dontKnow = () => {
    const s = tappedCard();
    if (s === null || s.face.checked !== null || !s.face.played) return;
    reveal(s, { ...s.face, typed: '', checked: { kind: 'idk', saved: false } });
  };

  const flip = () => {
    const s = tappedCard();
    if (s === null || s.face.checked?.kind !== 'typed') return;
    const face: Face = { ...s.face, checked: { ...s.face.checked, verdict: !s.face.checked.verdict } };
    if (s.face.checked.saved) void resave(s, answerOf(face), { stay: face });
    else setFace(s, face);
  };

  /** Moves on: an answer saved when revealed is not saved again (one attempt row per card). */
  const next = async () => {
    const s = tappedCard();
    if (s === null || s.face.checked === null) return;
    if (s.face.checked.saved) await advance(s);
    else await save(s, answerOf(s.face));
  };

  if (session.kind === 'loading') return <View style={styles.screen} />;
  if (session.kind === 'message') return <MessageScreen message={session} />;
  if (session.kind === 'done') {
    return <DoneScreen {...session} verb="understood" extra={session.helped > 0 ? `${session.helped} with the word shown` : undefined} />;
  }

  const { round, remaining, face, note, problem } = session;
  const id = remaining[0];
  const item = ITEM_BY_ID.get(id);
  if (item === undefined) return <UnknownCard id={id} />;
  const { typed, checked, shown } = face;
  const cardKey = `${round.startedAt}:${id}`;
  const unplayed = !face.played;
  const cantCheck = unplayed || typed.trim() === '';

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={headerHeight}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <CardHeading round={round} id={id} isKnown={isKnownCard} note={note} />

        <View testID="listen-card" style={styles.card}>
          {/* I don't know plays it once more: a new HearIt, which plays on arrival. */}
          <HearIt
            key={checked?.kind === 'idk' ? `${cardKey}:idk` : cardKey}
            text={spokenPt(item)}
            autoPlay
            onPlayed={() => played(id)}
            onSpeakingChange={(speaking) => speakingChanged(cardKey, speaking)}
          />

          {checked === null ? (
            <>
              {shown && (
                <Text style={styles.answer} accessibilityLanguage="pt-PT">
                  {displayPt(item)}
                </Text>
              )}
              <Text style={styles.hint}>{unplayed ? (speakingKey === cardKey ? 'Listening…' : 'Play it first') : 'What does it mean? Type it in English, then tap Check.'}</Text>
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
                accessibilityState={{ disabled: cantCheck }}
                disabled={cantCheck}
                onPress={check}
                style={({ pressed }) => [styles.act, cantCheck && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.actText}>Check</Text>
              </Pressable>
              <View style={styles.row}>
                {!shown && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: unplayed }}
                    disabled={unplayed}
                    onPress={show}
                    style={({ pressed }) => [styles.act, styles.grow, unplayed && styles.disabled, pressed && styles.pressed]}
                  >
                    <Text style={own.secondary}>Show the word</Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: unplayed }}
                  disabled={unplayed}
                  onPress={dontKnow}
                  style={({ pressed }) => [styles.act, styles.grow, !shown && styles.gap, unplayed && styles.disabled, pressed && styles.pressed]}
                >
                  <Text style={own.secondary}>I don&apos;t know</Text>
                </Pressable>
              </View>
            </>
          ) : checked.kind === 'idk' ? (
            <>
              <Text style={styles.answer} accessibilityLanguage="pt-PT">
                {displayPt(item)}
              </Text>
              <Text style={own.en}>{displayEn(item)}</Text>
              <Text style={own.verdict} accessibilityLiveRegion="polite">
                Here it is
              </Text>
              <Problem text={problem} />
              <Pressable accessibilityRole="button" onPress={() => void next()} style={({ pressed }) => [styles.act, pressed && styles.pressed]}>
                <Text style={styles.actText}>Next</Text>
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
                {verdictText(checked.verdict, checked.auto, shown, checked.spelt)}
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
  verdict: { fontSize: 18, fontWeight: '600', marginTop: 14, color: '#333' },
  secondary: { fontSize: 15, color: '#555' },
  right: { color: '#0a5' },
  wrong: { color: '#b00020' },
});
