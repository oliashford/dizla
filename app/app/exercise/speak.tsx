import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { hearing } from '../../modules/voice-lab/src/HearingModule';
import { ROUND_SIZE } from '../../src/config';
import { ITEMS } from '../../src/content/packs';
import { formsOf, lookupLemma, openDictionary } from '../../src/db/dictionary';
import { getMine } from '../../src/db/learner';
import { ModelPanel } from '../../src/hearing/ModelPanel';
import { takeTooShort, TOO_SHORT } from '../../src/hearing/take';
import { nounsNeedingGender, speakCandidates, wrongAnswers } from '../../src/learn/candidates';
import { displayEn, displayPt, spokenPt } from '../../src/learn/display';
import { callTake, type Call } from '../../src/learn/judge';
import { heardNothing, withTranscript } from '../../src/learn/open';
import { pickRound } from '../../src/learn/round';
import { VOCAB_SAY_CAP } from '../../src/learn/vocab';
import { grade } from '../../src/learn/schedule';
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
  Problem,
  UnknownCard,
  type Action,
  type Message,
} from '../../src/ui/exercise';
import { HearIt } from '../../src/ui/HearIt';
import { NoVoice } from '../../src/ui/NoVoice';
import { isKnownCard, useRound, type Answer, type Params } from '../../src/ui/useRound';
import { bestPtVoice } from '../../src/voice/voice';

const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

/** The hold button's accessible name (and the tests' handle on it). */
const HOLD_LABEL = 'Hold to speak';

const toWord: Action = { label: 'Back to the word', onPress: () => (router.canGoBack() ? router.back() : router.navigate('/library')) };

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * The one take in flight, in the app cache. A fixed name: only one take runs at a time, and a
 * take left behind by a crash is deleted the next time Speak opens. Voice recordings never persist.
 */
const takeFile = () => new File(Paths.cache, 'speak-take.wav');

/** Deletes the take if it is there. Throws if it can't, naming why. */
function deleteTake(): void {
  const f = takeFile();
  if (!f.exists) return;
  try {
    f.delete();
  } catch (e) {
    throw new Error(`Couldn't delete your recording: ${messageOf(e)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Gates: mic permission, then the hearing model. Nothing is dealt (and no saved round replaced)
// until both pass.

type Mic = { kind: 'checking' } | { kind: 'granted' } | { kind: 'denied'; canAskAgain: boolean } | { kind: 'error'; message: string };

const CHECKING: Mic = { kind: 'checking' };
const GRANTED: Mic = { kind: 'granted' };

/**
 * Mic permission: asked for when the screen first opens, then re-read (never re-asked) on every
 * return to the screen or to the app, so turning it on in Settings is picked up.
 */
function useMicPermission() {
  const [mic, setMic] = useState<Mic>(CHECKING);
  const asked = useRef(false);

  const check = useCallback(async (ask: boolean) => {
    try {
      const r = ask ? await requestRecordingPermissionsAsync() : await getRecordingPermissionsAsync();
      setMic(r.granted ? GRANTED : { kind: 'denied', canAskAgain: r.canAskAgain });
    } catch (e) {
      setMic({ kind: 'error', message: `Couldn't check the microphone permission: ${messageOf(e)}` });
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      const first = !asked.current;
      asked.current = true;
      void check(first);
      const sub = AppState.addEventListener('change', (s) => {
        if (s === 'active') void check(false);
      });
      return () => sub.remove();
    }, [check]),
  );

  return { mic, ask: () => check(true) };
}

function MicScreen({ mic, ask }: { mic: Exclude<Mic, { kind: 'granted' } | { kind: 'checking' }>; ask: () => Promise<void> }) {
  const [openError, setOpenError] = useState<string | null>(null);
  const openSettings = async () => {
    setOpenError(null);
    try {
      await Linking.openSettings();
    } catch (e) {
      setOpenError(`Couldn't open the settings: ${messageOf(e)}`);
    }
  };
  if (mic.kind === 'error') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {mic.message}
        </Text>
        <ActionButtons actions={[{ label: 'Try again', onPress: () => void ask() }]} />
      </ScrollView>
    );
  }
  const actions: Action[] = [{ label: 'Open settings', onPress: () => void openSettings() }];
  if (mic.canAskAgain) actions.unshift({ label: 'Allow microphone', onPress: () => void ask() });
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.message} accessibilityLiveRegion="polite">
        Speak needs the microphone to hear you say the Portuguese, and dizla isn&apos;t allowed to use it.
      </Text>
      <Text style={styles.hint}>
        Turn it on in Settings (Permissions › Microphone), then come back. Nothing you say is kept: each recording is deleted once
        it is scored.
      </Text>
      <ActionButtons actions={actions} />
      {openError !== null && <Text style={styles.error}>{openError}</Text>}
    </ScrollView>
  );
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
  else if (mic.kind !== 'granted') body = <MicScreen mic={mic} ask={ask} />;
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
 */
type Face = {
  misses: number;
  note: null | 'mistake' | 'unsure' | 'other' | 'short' | { error: string };
  /**
   * `heard`: what was heard; null for I don't know (Ruling 42). `saved`: the attempt is in the
   * database already (a shown answer is saved at once, Ruling 44), so Next only moves on.
   */
  result: null | { correct: boolean; heard: string | null; saved: boolean };
};

const BLANK: Face = { misses: 0, note: null, result: null };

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
    const { scores: all } = await hearing().score(uri, texts);
    if (all.length !== texts.length) throw new Error(`score() gave ${all.length} scores for ${texts.length} texts`);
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

/** What a scored take does to the card: a second clear mistake ends it with the answer. */
function outcomeOf(v: Call): (f: Face) => Face {
  if (v.kind === 'unsure') return (f) => ({ ...f, note: 'unsure' });
  if (v.kind === 'other') return (f) => ({ ...f, note: 'other' });
  const heard = v.heard as string;
  if (v.kind === 'correct') return (f) => ({ ...f, note: null, result: { correct: true, heard, saved: false } });
  return (f) =>
    f.misses >= 1 ? { ...f, note: null, result: { correct: false, heard, saved: false } } : { ...f, misses: f.misses + 1, note: 'mistake' };
}

/** What saving a result writes: say graded, the attempt with what was heard, a heard variant as the last mistake. */
function gradeOf(r: { correct: boolean; heard: string | null }): (now: number, previous: SkillState | undefined) => Answer {
  return (now, previous) => {
    const state = grade(previous, r.correct, now, 4, { earlyUpTo: SPEAK_EARLY_UP_TO });
    if (!r.correct && r.heard !== null) state.lastWrong = r.heard;
    return { state, attempt: { correct: r.correct, heard: r.heard } };
  };
}

type Phase = 'idle' | 'starting' | 'recording' | 'scoring';

const NOTE_TEXT = {
  mistake: 'Not quite, try again',
  unsure: "Didn't catch that clearly, try again",
  other: "That didn't sound like it, try again",
  short: TOO_SHORT,
} as const;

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
 * - I don't know (Ruling 42; not while a take runs): the answer is shown and spoken, and say is
 *   saved wrong at once with nothing heard and no last mistake.
 * - Leaving or the app going to the background mid-take abandons it (stopped, deleted, ungraded).
 * One attempt row per card. Rounds, resume and the end are as in Vocab and Listen (useRound).
 */
function SpeakRound() {
  const params = useLocalSearchParams<Params>();
  const { stream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16' });
  const { session, tappedCard, cardNow, setFace, save, advance } = useRound<Face>({
    activity: 'speak',
    name: 'Speak',
    params,
    blankFace: BLANK,
    deal,
    // The hold button stays through notes; the outcome swaps it for Next.
    guardOf: (f) => (f.result === null ? 'hold' : 'result'),
  });

  const [phase, setPhaseState] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);
  // Bumped by every take and by leaving: a take whose number is stale was abandoned.
  const takeNo = useRef(0);
  const releasedEarly = useRef(false);
  const streamRef = useRef(stream);
  useLayoutEffect(() => {
    streamRef.current = stream;
  });

  const [voice, setVoice] = useState<'yes' | 'no' | { error: string }>('yes');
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

  /** Stops the mic if it is running and deletes the take; any failure is returned, never dropped. */
  const discard = useCallback((): string | null => {
    const problems: string[] = [];
    try {
      if (streamRef.current.isStreaming) streamRef.current.stop();
    } catch (e) {
      problems.push(`Couldn't stop the microphone: ${messageOf(e)}`);
    }
    try {
      deleteTake();
    } catch (e) {
      problems.push(messageOf(e));
    }
    return problems.length > 0 ? problems.join(' ') : null;
  }, []);

  /**
   * Ends the take in progress, if any, without grading it. Starting or recording: stopped and
   * deleted now. Being scored: finish() still deletes it, but its result is dropped (the stale
   * take number), so nothing is graded after leaving.
   */
  const abandon = useCallback(
    (why: string) => {
      const p = phaseRef.current;
      if (p === 'idle') return;
      takeNo.current += 1;
      if (p === 'scoring') return; // finish() owns the file and the phase until it ends
      const problem = discard();
      if (problem !== null) console.warn(`[dizla] ending a take on ${why}: ${problem}`);
      setPhase('idle');
    },
    [discard, setPhase],
  );

  // Leaving the screen (blur or unmount) ends a take in progress without scoring it; the voice is
  // checked again on each visit (it may have been installed meanwhile).
  useFocusEffect(
    useCallback(() => {
      let live = true;
      bestPtVoice().then(
        (v) => live && setVoice(v !== null ? 'yes' : 'no'),
        (e: unknown) => live && setVoice({ error: `Couldn't check for a pt-PT voice: ${messageOf(e)}` }),
      );
      return () => {
        live = false;
        abandon('leaving Speak');
      };
    }, [abandon]),
  );

  // The app going to the background (or inactive) ends a take in progress the same way.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') abandon('the app going to the background');
    });
    return () => sub.remove();
  }, [abandon]);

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
      if (r === null || r.saved) return;
      await save(s, gradeOf(r), { stay: { ...s.face, result: { ...r, saved: true } } });
    },
    [cardNow, save],
  );

  const finish = useCallback(
    async (t: number, item: Item, cardId: string, startedAt: number) => {
      setPhase('scoring');
      let change: ((f: Face) => Face) | null = null;
      try {
        const rec = await streamRef.current.stopFileRecordingAsync();
        streamRef.current.stop();
        if (takeNo.current !== t) return;
        if (takeTooShort(rec.duration * 1000)) change = (f) => ({ ...f, note: 'short' });
        else change = outcomeOf(await judge(item, rec.uri));
      } catch (e) {
        const text = `Couldn't score your take: ${messageOf(e)}`;
        change = (f) => ({ ...f, note: { error: text } });
      } finally {
        // Whatever happened, the recording goes.
        const problem = discard();
        // finish() owns the phase from 'scoring' until here, abandoned or not.
        setPhase('idle');
        if (takeNo.current === t) {
          if (change !== null) {
            const c = change;
            update(cardId, startedAt, c);
            void saveShown(cardId, startedAt);
          }
          setTakeProblem(problem);
        } else if (problem !== null) {
          console.warn(`[dizla] ending an abandoned take: ${problem}`);
        }
      }
    },
    [discard, setPhase, update, saveShown],
  );

  const onPressIn = () => {
    const s = tappedCard();
    if (s === null || s.face.result !== null || phaseRef.current !== 'idle') return;
    const item = ITEM_BY_ID.get(s.remaining[0]);
    if (item === undefined) return;
    const cardId = s.remaining[0];
    const { startedAt } = s.round;
    takeNo.current += 1;
    const t = takeNo.current;
    releasedEarly.current = false;
    setPhase('starting');
    setTakeProblem(null);
    setFace(s, { ...s.face, note: null });
    void (async () => {
      try {
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        deleteTake();
        await streamRef.current.start();
        await streamRef.current.startFileRecordingAsync({ uri: takeFile().uri, format: 'wav' });
      } catch (e) {
        const problem = discard();
        if (takeNo.current !== t) return;
        const text = `Couldn't record: ${messageOf(e)}${problem !== null ? ` ${problem}` : ''}`;
        update(cardId, startedAt, (f) => ({ ...f, note: { error: text } }));
        setPhase('idle');
        return;
      }
      if (takeNo.current !== t) {
        // Left the screen while the mic was starting.
        const problem = discard();
        if (problem !== null) console.warn(`[dizla] ending a take on leaving Speak: ${problem}`);
        return;
      }
      setPhase('recording');
      if (releasedEarly.current) await finish(t, item, cardId, startedAt);
    })();
  };

  const dontKnow = () => {
    const s = tappedCard();
    if (s === null || s.face.result !== null || phaseRef.current !== 'idle') return;
    setFace(s, { ...s.face, note: null, result: { correct: false, heard: null, saved: false } });
    void saveShown(s.remaining[0], s.round.startedAt);
  };

  const onPressOut = () => {
    const s = cardNow();
    const item = s === null ? undefined : ITEM_BY_ID.get(s.remaining[0]);
    if (s === null || item === undefined) return;
    if (phaseRef.current === 'starting') releasedEarly.current = true;
    else if (phaseRef.current === 'recording') void finish(takeNo.current, item, s.remaining[0], s.round.startedAt);
  };

  /** Moves on: a result already saved is not saved again (one attempt row per card). */
  const next = async () => {
    const s = tappedCard();
    if (s === null || s.face.result === null) return;
    if (s.face.result.saved) await advance(s);
    else await save(s, gradeOf(s.face.result));
  };

  if (session.kind === 'loading') return <View style={styles.screen} />;
  if (session.kind === 'message') return <MessageScreen message={session} />;
  if (session.kind === 'done') {
    const { round, known, answered } = session;
    return <DoneScreen round={round} known={known} answered={answered} verb="said right" first={params.item !== undefined ? toWord : undefined} />;
  }

  const { round, remaining, face, note, problem } = session;
  const id = remaining[0];
  const item = ITEM_BY_ID.get(id);
  if (item === undefined) return <UnknownCard id={id} />;
  const { result } = face;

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
            {face.note !== null && (
              <Text style={typeof face.note === 'string' ? own.note : styles.error} accessibilityLiveRegion="polite">
                {typeof face.note === 'string' ? NOTE_TEXT[face.note] : face.note.error}
              </Text>
            )}
            <Problem text={takeProblem} />
            <Problem text={problem} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={HOLD_LABEL}
              accessibilityState={{ disabled: phase === 'scoring', busy: phase !== 'idle' }}
              disabled={phase === 'scoring'}
              onPressIn={onPressIn}
              onPressOut={onPressOut}
              style={[own.hold, phase === 'recording' && own.holdOn, phase === 'scoring' && styles.disabled]}
            >
              <Text style={own.holdText}>{holdText}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: phase !== 'idle' }}
              disabled={phase !== 'idle'}
              onPress={dontKnow}
              style={({ pressed }) => [styles.act, phase !== 'idle' && styles.disabled, pressed && styles.pressed]}
            >
              <Text style={styles.actText}>I don&apos;t know</Text>
            </Pressable>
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
            {!result.correct && voice !== 'no' && <HearIt key={`${round.startedAt}:${id}`} text={spokenPt(item)} autoPlay />}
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
