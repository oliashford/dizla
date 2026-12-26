import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { checkScoreResult, hearing } from '../../modules/voice-lab/src/HearingModule';
import { ROUND_SIZE } from '../../src/config';
import { ITEMS, practisable } from '../../src/content/packs';
import { formsOf, lookupLemma, openDictionary } from '../../src/db/dictionary';
import { getMine } from '../../src/db/learner';
import { ModelPanel } from '../../src/hearing/ModelPanel';
import { OTHER_NOTE, takeTooShort, TOO_SHORT, UNSURE_NOTE } from '../../src/hearing/take';
import { deleteTake } from '../../src/hearing/takeFile';
import { nounsNeedingGender, speakCandidates, wrongAnswers } from '../../src/learn/candidates';
import { displayEn, displayPt, spokenPt } from '../../src/learn/display';
import { callTake, type Call } from '../../src/learn/judge';
import { heardNothing, withTranscript } from '../../src/learn/open';
import { pickRound } from '../../src/learn/round';
import { VOCAB_SAY_CAP } from '../../src/learn/vocab';
import { grade, gradeHelped } from '../../src/learn/schedule';
import type { Item, ItemStates, SkillState } from '../../src/learn/types';
import type { Round } from '../../src/state/round';
import {
  ActionButtons,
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
import { MicScreen, useMicPermission } from '../../src/ui/micGate';
import { NoVoice } from '../../src/ui/NoVoice';
import { isKnownCard, useRound, type Answer, type Params } from '../../src/ui/useRound';
import { useTake } from '../../src/ui/useTake';
import { bestPtVoice } from '../../src/voice/voice';

const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

/** The hold button's accessible name (and the tests' handle on it). */
const HOLD_LABEL = 'Hold to speak';

const toWord: Action = { label: 'Back to the word', onPress: () => (router.canGoBack() ? router.back() : router.navigate('/library')) };

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Speak (plan, "Exercise design"): see the English, hold the button and say the Portuguese.
 * Instead of the card, in this order: the microphone permission screen (with Open settings), then
 * the hearing model panel (download/load) until the model is ready and loaded. A missing pt-PT
 * voice doesn't stop practice: the answer is then shown as text only, with the No pt-PT voice note.
 * Params: `topic` (a topic id or 'mixed'), `resume=1` (Continue) or `item` (a 1-card round).
 */
export default function Speak() {
  const navigation = useNavigation();
  useLayoutEffect(() => navigation.setOptions({ title: 'Speak' }), [navigation]);
  const { mic, ask } = useMicPermission();
  const [modelReady, setModelReady] = useState(false);
  const onModelReady = useCallback(() => setModelReady(true), []);
  /** A take left behind that couldn't be deleted. */
  const [leftover, setLeftover] = useState<string | null>(null);

  // A take left behind (the app was killed mid-take) is deleted as soon as Speak opens, before
  // any gate, so a denied mic or an unloaded model can't leave it in the cache.
  useEffect(() => {
    try {
      deleteTake();
    } catch (e) {
      setLeftover(messageOf(e));
    }
  }, []);

  let body: React.ReactNode;
  if (mic.kind === 'checking') body = <View style={styles.screen} />;
  else if (mic.kind !== 'granted') body = <MicScreen mic={mic} ask={ask} name="Speak" />;
  else if (!modelReady) {
    body = (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <ModelPanel onReady={onModelReady} />
      </ScrollView>
    );
  } else body = <SpeakRound />;
  if (leftover === null) return body;
  return (
    <View style={styles.screen}>
      <Text style={[styles.error, own.banner]} accessibilityLiveRegion="polite">
        {leftover}
      </Text>
      {body}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// The round.

/**
 * The card on screen. `misses`: clear mistakes so far (the second shows the answer). `note`: what
 * the last take came to when it didn't end the card. `result`: the card's outcome, shown with
 * Next (which retries the save if it failed when shown; otherwise only moves on).
 * `prompted`: I don't know was tapped (Ruling 53), so the Portuguese is shown and the learner may
 * still speak; see Prompted.
 */
type Face = {
  misses: number;
  note: null | 'mistake' | 'unsure' | 'other' | 'short' | 'helped' | { error: string };
  /**
   * `heard`: what was heard. `saved`: the attempt is in the database already (a shown answer is
   * saved at once, Ruling 44), so Next only moves on.
   */
  result: null | { correct: boolean; heard: string | null; saved: boolean };
  prompted: Prompted | null;
};

/**
 * After I don't know (Ruling 53): the card's outcome so far, from the last meaningful take since
 * the reveal. 'wrong': nothing said yet (heard null) or a mistake (heard = the variant, also the
 * last mistake); 'helped': said right with the prompt (gradeHelped). Each outcome replaces the one
 * before it in the card's single attempt row, always graded from the state before the card.
 * `row`: the attempt row exists (the reveal's save went through), so a new outcome updates it.
 * `saved`: this outcome is in the database.
 */
type Prompted = { outcome: 'wrong' | 'helped'; heard: string | null; row: boolean; saved: boolean };

const BLANK: Face = { misses: 0, note: null, result: null, prompted: null };

/**
 * Ruling 50: say levels Vocab's self-grade can reach. Speak may advance them before due, and a
 * topic round with nothing due or new fills with them, so Speak verifies what Vocab only claimed.
 */
const SPEAK_EARLY_UP_TO = VOCAB_SAY_CAP;

/**
 * A new round: `item` -> that one card (Practise this word); `topic` -> up to ROUND_SIZE cards due
 * or new in say, or else those at say level ≤ SPEAK_EARLY_UP_TO (Ruling 50).
 */
async function deal(db: SQLiteDatabase, p: Params, key: string, states: Map<string, ItemStates>, now: number): Promise<Round | Message> {
  if (p.item !== undefined) {
    const item = ITEM_BY_ID.get(p.item);
    if (item === undefined) return { kind: 'message', key, text: `No word with id "${p.item}" in this version of dizla.`, actions: [], error: true };
    if (!practisable(item)) return notPractisable(key, item, [toWord]);
    return { activity: 'speak', topicId: item.topicIds[0], itemIds: [item.id], startedAt: now };
  }
  const bad = badTopic(key, p.topic);
  if (bad !== null) return bad;
  const topicId = p.topic as string;
  const mine = await getMine(db);
  const items = pickRound({ skill: 'say', topicId, items: ITEMS, states, mine, now, size: ROUND_SIZE, fillUpTo: SPEAK_EARLY_UP_TO });
  if (items.length === 0) return nothingToPractise(key, topicId, ITEMS.some((i) => mine.has(i.id)));
  return { activity: 'speak', topicId, itemIds: items.map((i) => i.id), startedAt: now };
}

const ARTICLE = /^(o|a|os|as|um|uma|uns|umas)\s+/i;

/** What a take is scored against: speakCandidates() (generated mistakes, pack neighbours) with the item's noun genders and verb forms from the dictionary. */
async function candidatesFor(item: Item): Promise<string[]> {
  const dict = await openDictionary();
  const genders = new Map<string, 'm' | 'f' | 'mf'>();
  for (const w of nounsNeedingGender(item)) {
    const g = (await lookupLemma(dict, w, 'noun'))?.gender;
    if (g === 'm' || g === 'f' || g === 'mf') genders.set(w, g);
  }
  const forms = item.kind === 'word' && item.pos === 'verb' ? await formsOf(dict, item.pt.replace(ARTICLE, ''), 'verb') : [];
  return speakCandidates(item, forms, genders);
}

/**
 * Judges the take at `uri` for `item` (Rulings 46–48): transcribe it; nothing transcribed ->
 * unsure, unscored. Else score the candidates plus the normalised transcript (unless it squashes
 * to one of them) in one call, and make the call with callTake (open check, verdict, guards).
 * Logs the numbers for tuning in dev builds.
 */
async function judge(item: Item, uri: string): Promise<Call> {
  const cands = await candidatesFor(item);
  const { text: transcript } = await hearing().transcribe(uri);
  const info: Record<string, unknown> = { item: item.id, candidates: cands, transcript };
  let call: Call | null = null;
  try {
    if (heardNothing(transcript)) {
      call = { kind: 'unsure', heard: null };
      return call;
    }
    const texts = withTranscript(cands, transcript);
    const { scores: all } = checkScoreResult(await hearing().score(uri, texts), texts.length);
    const scores = all.slice(0, cands.length);
    const transcriptScore = texts.length > cands.length ? all[cands.length] : null;
    const sorted = [...scores].sort((a, b) => b - a);
    Object.assign(info, { scores, margin: sorted.length > 1 ? sorted[0] - sorted[1] : null, transcriptScore });
    const taken = callTake(transcript, cands, scores, transcriptScore, wrongAnswers(item));
    if (taken.open.kind !== 'empty') Object.assign(info, { openGap: taken.open.openGap, dissimilarity: taken.open.dissimilarity });
    call = taken.call;
    return call;
  } finally {
    if (__DEV__) console.log('[dizla] speak', { ...info, verdict: call?.kind ?? 'error', heard: call?.heard ?? null });
  }
}

/**
 * What a scored take does to the card: a second clear mistake ends it with the answer. After I
 * don't know (Ruling 53) nothing ends the card: a correct take makes it helped, a mistake wrong
 * with what was heard, each to be saved over the card's row.
 */
function outcomeOf(v: Call): (f: Face) => Face {
  if (v.kind === 'unsure') return (f) => ({ ...f, note: 'unsure' });
  if (v.kind === 'other') return (f) => ({ ...f, note: 'other' });
  const heard = v.heard as string;
  const correct = v.kind === 'correct';
  return (f) => {
    if (f.prompted !== null) {
      return { ...f, note: correct ? 'helped' : 'mistake', prompted: { ...f.prompted, outcome: correct ? 'helped' : 'wrong', heard, saved: false } };
    }
    if (correct) return { ...f, note: null, result: { correct: true, heard, saved: false } };
    return f.misses >= 1 ? { ...f, note: null, result: { correct: false, heard, saved: false } } : { ...f, misses: f.misses + 1, note: 'mistake' };
  };
}

/** What saving a result writes: say graded, the attempt with what was heard, a heard variant as the last mistake. */
function gradeOf(r: { correct: boolean; heard: string | null }): (now: number, previous: SkillState | undefined) => Answer {
  return (now, previous) => {
    const state = grade(previous, r.correct, now, 4, { earlyUpTo: SPEAK_EARLY_UP_TO });
    if (!r.correct && r.heard !== null) state.lastWrong = r.heard;
    return { state, attempt: { correct: r.correct, heard: r.heard } };
  };
}

/**
 * What saving a prompted outcome writes (Ruling 53), from the state before the card: helped ->
 * gradeHelped (level kept, due tomorrow), the attempt helped with the variant heard; wrong -> as
 * gradeOf, with no last mistake when nothing was said.
 */
function promptedGradeOf(p: Prompted): (now: number, previous: SkillState | undefined) => Answer {
  if (p.outcome === 'helped') {
    return (now, previous) => ({ state: gradeHelped(previous, now), attempt: { correct: false, heard: p.heard, helped: true } });
  }
  return gradeOf({ correct: false, heard: p.heard });
}

const NOTE_TEXT = {
  mistake: 'Not quite, try again',
  helped: 'Right, with the prompt',
  unsure: UNSURE_NOTE,
  other: OTHER_NOTE,
  short: TOO_SHORT,
} as const;

/** A note's words: a mistake after I don't know points to ▶︎ (Ruling 53). */
function noteText(note: keyof typeof NOTE_TEXT, prompted: boolean): string {
  return note === 'mistake' && prompted ? 'Not quite — listen and try again' : NOTE_TEXT[note];
}

/**
 * One take per hold: recording starts on press and stops on release, or on leaving the screen
 * (then nothing is scored). It is judged (see judge: transcript, candidates, Hearing.score) and
 * deleted, whatever the outcome.
 * - Correct: "Right" and the Portuguese, and say is saved correct at once (uncapped; Ruling 35 applies above
 *   say level 2, and at or below it a correct take advances even before due: Ruling 50).
 * - First mistake: "Not quite, try again"; nothing saved yet.
 * - Second mistake: the answer is shown and spoken, and say is saved wrong at once (Ruling 44),
 *   with the variant heard as the attempt's `heard` and the last mistake (the entry's
 *   'you said "…"'); Next only moves on.
 * - Unclear (nothing transcribed, or no clear winner), something else (Ruling 46), too short, or
 *   any failure: says so; nothing saved, and it isn't a miss.
 * - I don't know (Ruling 53; not while a take runs): the Portuguese is shown under the English,
 *   not spoken (▶︎ Hear it plays it on request; Hold to speak is off while it plays, so the mic
 *   can't hear the phone), and say is saved wrong at once with nothing heard and no last mistake
 *   (Ruling 44: leaving can't erase it). The learner may still speak: a correct take updates that
 *   row to helped ("Right, with the prompt"; gradeHelped from the state before the card), a
 *   mistake to wrong with the variant heard ("Not quite — listen and try again"), and they can
 *   keep trying until right; the row holds the last of these. "Right, with the prompt" finishes the
 *   card (Ruling 53b): Hold to speak goes, leaving ▶︎ and Next. Unclear, something else and too
 *   short change nothing. Next only moves on.
 * - Leaving or the app going to the background mid-take abandons it (stopped, deleted, ungraded).
 * One attempt row per card. Rounds, resume and the end are as in Vocab and Listen (useRound).
 */
function SpeakRound() {
  const params = useLocalSearchParams<Params>();
  const { session, tappedCard, cardNow, setFace, save, resave, advance } = useRound<Face>({
    activity: 'speak',
    name: 'Speak',
    params,
    blankFace: BLANK,
    deal,
    // The hold button stays through notes; the outcome swaps it for Next; I don't know adds the
    // Portuguese above it and Next below.
    guardOf: (f) => (f.result !== null ? 'result' : f.prompted !== null ? `prompted:${f.prompted.outcome}` : 'hold'),
  });

  const { phase, phaseNow, start, stop } = useTake('Speak');
  /** The card the take in progress is for (set on press). */
  const takeFor = useRef<{ item: Item; cardId: string; startedAt: number } | null>(null);

  const [voice, setVoice] = useState<'yes' | 'no' | { error: string }>('yes');
  /** The prompt's ▶︎ Hear it is speaking: no take starts meanwhile (the mic would hear the phone). */
  const speakingRef = useRef(false);
  const [speaking, setSpeakingState] = useState(false);
  const setSpeaking = useCallback((on: boolean) => {
    speakingRef.current = on;
    setSpeakingState(on);
  }, []);
  /** A recording that couldn't be stopped or deleted: shown until the next take. */
  const [takeProblem, setTakeProblem] = useState<string | null>(null);

  /** Updates the card the take was for, if it is still on screen. */
  const update = useCallback(
    (cardId: string, startedAt: number, change: (f: Face) => Face) => {
      const s = cardNow();
      if (s === null || s.remaining[0] !== cardId || s.round.startedAt !== startedAt) return;
      setFace(s, change(s.face));
    },
    [cardNow, setFace],
  );

  // The voice is checked again on each visit (it may have been installed meanwhile). Leaving the
  // screen or the app going to the background ends a take in progress unscored (useTake).
  useFocusEffect(
    useCallback(() => {
      let live = true;
      bestPtVoice().then(
        (v) => live && setVoice(v !== null ? 'yes' : 'no'),
        (e: unknown) => live && setVoice({ error: `Couldn't check for a pt-PT voice: ${messageOf(e)}` }),
      );
      return () => {
        live = false;
      };
    }, []),
  );

  /**
   * Saves the prompted outcome on screen (Ruling 53), if not saved yet: over the card's row when
   * it exists (resave: graded from the state before the card), else as its row. A failure leaves
   * it unsaved with the problem shown; the next outcome or Next tries again.
   */
  const savePrompted = useCallback(
    async (s: NonNullable<ReturnType<typeof cardNow>>) => {
      const p = s.face.prompted;
      if (p === null || p.saved) return;
      const stay: Face = { ...s.face, prompted: { ...p, row: true, saved: true } };
      if (p.row) await resave(s, promptedGradeOf(p), { stay });
      else await save(s, promptedGradeOf(p), { stay });
    },
    [save, resave],
  );

  /**
   * A result is saved the moment it is shown: a shown answer (second miss, I don't know; Ruling
   * 44), so leaving can't erase a miss the learner has seen the answer for, and "Right" (final
   * review M2), so a kill can't lose it. The card stays, with Next to move on. A failed save
   * leaves `saved` false and the problem shown, and Next retries it.
   */
  const saveShown = useCallback(
    async (cardId: string, startedAt: number) => {
      const s = cardNow();
      if (s === null || s.remaining[0] !== cardId || s.round.startedAt !== startedAt) return;
      const r = s.face.result;
      if (r !== null) {
        if (!r.saved) await save(s, gradeOf(r), { stay: { ...s.face, result: { ...r, saved: true } } });
        return;
      }
      await savePrompted(s);
    },
    [cardNow, save, savePrompted],
  );

  /** Stops the take, judges it for the card it was started on, and shows (and saves) what it came to. */
  const finish = useCallback(async () => {
    const f = takeFor.current;
    if (f === null) return;
    const { item, cardId, startedAt } = f;
    const scored = await stop(async (take) => (takeTooShort(take.durationMs) ? null : await judge(item, take.uri)));
    if (scored === null) return;
    const { outcome, problem } = scored;
    let change: (face: Face) => Face;
    if (!outcome.ok) {
      const text = outcome.error;
      change = (face) => ({ ...face, note: { error: text } });
    } else if (outcome.value === null) change = (face) => ({ ...face, note: 'short' });
    else change = outcomeOf(outcome.value);
    update(cardId, startedAt, change);
    void saveShown(cardId, startedAt);
    setTakeProblem(problem);
  }, [stop, update, saveShown]);

  const onPressIn = () => {
    const s = tappedCard();
    if (s === null || s.face.result !== null || s.face.prompted?.outcome === 'helped' || phaseNow() !== 'idle' || speakingRef.current) return;
    const item = ITEM_BY_ID.get(s.remaining[0]);
    if (item === undefined) return;
    const cardId = s.remaining[0];
    const { startedAt } = s.round;
    takeFor.current = { item, cardId, startedAt };
    const starting = start();
    setTakeProblem(null);
    setFace(s, { ...s.face, note: null });
    void starting.then((text) => {
      if (text !== null) update(cardId, startedAt, (face) => ({ ...face, note: { error: text } }));
    });
  };

  /** Shows the Portuguese, not spoken, and saves the card wrong at once (Ruling 53). */
  const dontKnow = () => {
    const s = tappedCard();
    if (s === null || s.face.result !== null || s.face.prompted !== null || phaseNow() !== 'idle') return;
    setFace(s, { ...s.face, note: null, prompted: { outcome: 'wrong', heard: null, row: false, saved: false } });
    void saveShown(s.remaining[0], s.round.startedAt);
  };

  const onPressOut = () => {
    const s = cardNow();
    const item = s === null ? undefined : ITEM_BY_ID.get(s.remaining[0]);
    if (s === null || item === undefined) return;
    const p = phaseNow();
    if (p === 'starting' || p === 'recording') void finish();
  };

  /**
   * Moves on: a result already saved is not saved again (one attempt row per card). One whose
   * save or update failed is saved now and, once saved, moved on from in the same tap.
   */
  const next = async () => {
    const s = tappedCard();
    if (s === null || phaseNow() !== 'idle') return;
    const { result, prompted } = s.face;
    if (result !== null) {
      if (result.saved) await advance(s);
      else await save(s, gradeOf(result));
      return;
    }
    if (prompted === null) return;
    if (prompted.saved) await advance(s);
    else if (!prompted.row) await save(s, promptedGradeOf(prompted));
    else {
      // The update failed earlier: retry it, and move on in the same tap once it is saved.
      await savePrompted(s);
      const after = cardNow();
      if (after !== null && after.remaining[0] === s.remaining[0] && after.face.prompted?.saved === true) await advance(after);
    }
  };

  if (session.kind === 'loading') return <View style={styles.screen} />;
  if (session.kind === 'message') return <MessageScreen message={session} />;
  if (session.kind === 'done') {
    const { round, known, answered, helped } = session;
    return (
      <DoneScreen
        round={round}
        known={known}
        answered={answered}
        verb="said right"
        extra={helped > 0 ? `${helped} with the prompt` : undefined}
        first={params.item !== undefined ? toWord : undefined}
      />
    );
  }

  const { round, remaining, face, note, problem } = session;
  const id = remaining[0];
  const item = ITEM_BY_ID.get(id);
  if (item === undefined) return <UnknownCard id={id} />;
  const { result, prompted } = face;
  const cardKey = `${round.startedAt}:${id}`;

  // Off while a take is scored, and while the prompt is spoken (the mic would hear the phone).
  const holdOff = phase === 'scoring' || (phase === 'idle' && speaking);
  const holdText =
    phase === 'recording' ? '● Listening… release when done' : phase === 'starting' ? 'Wait…' : phase === 'scoring' ? 'Checking…' : 'Hold to speak';

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <CardHeading round={round} id={id} isKnown={isKnownCard} note={note} />

      <View testID="speak-card" style={styles.card}>
        <Text style={styles.hint}>Say it in Portuguese:</Text>
        <Text style={styles.big}>{displayEn(item)}</Text>

        {result === null ? (
          <>
            {prompted !== null && (
              <>
                <Text style={styles.answer} accessibilityLanguage="pt-PT">
                  {displayPt(item)}
                </Text>
                {voice === 'no' ? (
                  <NoVoice detail="Install the Portuguese (Portugal) voice to hear the answers. You can keep practising meanwhile." />
                ) : (
                  <HearIt key={`${cardKey}:prompt`} text={spokenPt(item)} onSpeakingChange={setSpeaking} disabled={phase !== 'idle'} />
                )}
                {typeof voice === 'object' && <Text style={styles.error}>{voice.error}</Text>}
                <Text style={styles.hint}>Try saying it, or tap ▶︎ to hear it</Text>
              </>
            )}
            {face.note !== null && (
              <Text
                style={face.note === 'helped' ? [own.verdict, own.right] : typeof face.note === 'string' ? own.note : styles.error}
                accessibilityLiveRegion="polite"
              >
                {typeof face.note === 'string' ? noteText(face.note, prompted !== null) : face.note.error}
              </Text>
            )}
            <Problem text={takeProblem} />
            <Problem text={problem} />
            {prompted?.outcome !== 'helped' && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={HOLD_LABEL}
                accessibilityState={{ disabled: holdOff, busy: phase !== 'idle' }}
                disabled={holdOff}
                onPressIn={onPressIn}
                onPressOut={onPressOut}
                style={[own.hold, phase === 'recording' && own.holdOn, holdOff && styles.disabled]}
              >
                <Text style={own.holdText}>{holdText}</Text>
              </Pressable>
            )}
            {prompted === null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: phase !== 'idle' }}
                disabled={phase !== 'idle'}
                onPress={dontKnow}
                style={({ pressed }) => [styles.act, phase !== 'idle' && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.actText}>I don&apos;t know</Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: phase !== 'idle' }}
                disabled={phase !== 'idle'}
                onPress={() => void next()}
                style={({ pressed }) => [styles.act, phase !== 'idle' && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.actText}>Next</Text>
              </Pressable>
            )}
          </>
        ) : (
          <>
            {result.correct ? (
              <Text style={[own.verdict, own.right]} accessibilityLiveRegion="polite">
                Right
              </Text>
            ) : (
              result.heard !== null && <Text style={styles.hint}>{`You said "${result.heard}"`}</Text>
            )}
            <Text style={styles.answer} accessibilityLanguage="pt-PT">
              {displayPt(item)}
            </Text>
            {!result.correct && voice === 'no' && (
              <NoVoice detail="Install the Portuguese (Portugal) voice to hear the answers. You can keep practising meanwhile." />
            )}
            {!result.correct && voice !== 'no' && <HearIt key={cardKey} text={spokenPt(item)} autoPlay />}
            {!result.correct && typeof voice === 'object' && <Text style={styles.error}>{voice.error}</Text>}
            <Problem text={takeProblem} />
            <Problem text={problem} />
            <Pressable accessibilityRole="button" onPress={() => void next()} style={({ pressed }) => [styles.act, pressed && styles.pressed]}>
              <Text style={styles.actText}>Next</Text>
            </Pressable>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const own = StyleSheet.create({
  banner: { marginHorizontal: 16 },
  note: { fontSize: 16, color: '#7a4b00', marginTop: 14 },
  hold: { paddingVertical: 28, borderRadius: 12, backgroundColor: '#2d6cdf', alignItems: 'center', marginTop: 18 },
  holdOn: { backgroundColor: '#d62828' },
  holdText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  verdict: { fontSize: 18, fontWeight: '600', marginTop: 14 },
  right: { color: '#0a5' },
});
