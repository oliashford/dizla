import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { hearing } from '../../modules/voice-lab/src/HearingModule';
import { ROUND_SIZE } from '../../src/config';
import { ITEMS, SENTENCES, practisable, type Change, type Sentence } from '../../src/content/packs';
import { formsOf, openDictionary, verbReadings } from '../../src/db/dictionary';
import { getMine, getStates, histories, openLearner, saveGrade } from '../../src/db/learner';
import { judgeSentence, type SentenceJudgement } from '../../src/hearing/judgeSentence';
import { ModelPanel } from '../../src/hearing/ModelPanel';
import { OTHER_NOTE, takeTooShort, TOO_SHORT, UNSURE_NOTE } from '../../src/hearing/take';
import { deleteTake } from '../../src/hearing/takeFile';
import { activityInfo, sentenceActivity, type ActivityInfo } from '../../src/learn/activities';
import { dictationHint, markDictation, type DictationResult } from '../../src/learn/dictation';
import { displayEn } from '../../src/learn/display';
import { findHighlight, type Span } from '../../src/learn/highlight';
import { ladderStep, pickSaySentence, pickSentence, type Step } from '../../src/learn/ladder';
import { meaningMatch } from '../../src/learn/listen';
import { meaningOptions, ptOptions } from '../../src/learn/meaningOptions';
import { blankless, firstLetterHint, readOptions } from '../../src/learn/read';
import { pickRound } from '../../src/learn/round';
import { acceptedVariants, capCandidates, creditFor, firstWordHint, lexFor, pronounFor, pronounQueries, type LemmaForms, type Pronoun } from '../../src/learn/sayTake';
import { grade, gradeHelped } from '../../src/learn/schedule';
import { fold } from '../../src/learn/search';
import { sentenceCandidates, words, type SlotCandidate } from '../../src/learn/sentenceCandidates';
import { topicItems } from '../../src/learn/topics';
import type { Item, ItemStates, SkillState } from '../../src/learn/types';
import type { Round } from '../../src/state/round';
import { dbErrorText } from '../../src/ui/errors';
import {
  badTopic,
  CardHeading,
  DoneScreen,
  exerciseStyles as styles,
  MessageScreen,
  noSentences,
  nothingToPractise,
  Problem,
  toActivities,
  UnknownCard,
  type Action,
  type Message,
} from '../../src/ui/exercise';
import { MicScreen, useMicPermission } from '../../src/ui/micGate';
import { SentenceCard } from '../../src/ui/SentenceCard';
import { useRound, type Answer, type Params } from '../../src/ui/useRound';
import { useTake, type Phase } from '../../src/ui/useTake';
import { bestPtVoice } from '../../src/voice/voice';

const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
const SENTENCE_BY_ID = new Map(SENTENCES.map((s) => [s.id, s]));
const HEAR = activityInfo('hear-sentences');
const READ = activityInfo('read-sentences');
const SAY = activityInfo('say-sentences');

/** The dictation input's accessible name (and the tests' handle on it). */
const DICTATION_LABEL = 'What you hear, in Portuguese';
/** Read's typed-meaning input's accessible name. */
const MEANING_LABEL = 'What it means, in English';

/** The sentence activities: Hear (skill hear), Read (understand) and Say (say). */
type Mode = 'hear' | 'read' | 'say';
const INFO: Record<Mode, ActivityInfo> = { hear: HEAR, read: READ, say: SAY };

/** A card of this version that the activity can play: a known item with a sentence (as loadRound skips the rest). */
const playableIn = (info: ActivityInfo) => (id: string) => {
  const item = ITEM_BY_ID.get(id);
  return item !== undefined && (info.eligible === undefined || info.eligible(item));
};

/**
 * A known topic (not Mixed) where no practisable item has a sentence the activity can play: the
 * activity has nothing to deal there, ever, so it says so before any gate (mic, model, voice).
 */
const noSentencesIn = (info: ActivityInfo, topicId: string | undefined): boolean =>
  topicId !== undefined &&
  topicId !== 'mixed' &&
  badTopic('', topicId) === null &&
  !topicItems(ITEMS, topicId).some((i) => practisable(i) && playableIn(info)(i.id));

/** How the card's answer came out: right first time, right on the retry (helped), or wrong twice. */
type Verdict = 'right' | 'helped' | 'wrong';

/**
 * The card on screen. `pending`: its step and sentence are being worked out (from its History
 * and Mine, when the card first shows). `ready`:
 * - `step`: the ladder step being answered (0 while Meet shows; Continue makes it 1);
 * - `sentenceId`: the sentence carrying the card;
 * - `played`: Hear: its audio has played to the end at least once (nothing can be answered
 *   before, as in Listen). Read waits for no audio: always true there;
 * - `typed`: the box (steps 2–3: dictation in Hear, the meaning in Read); `missed`: the first
 *   answer was wrong (the hint shows, one retry left); `hint`: the hint line; `wrongPicks`:
 *   options already picked wrongly (step 1);
 * - `result`: once answered, the verdict, what was answered, the dictation marking (Hear) or the
 *   sense a misspelling matched (Read, as Listen), and whether it is saved (it is saved the
 *   moment it shows). `answered` '' is Say's I don't know (nothing heard);
 * - Say only: `heard`, the last take on this card as shown (Meet's "Say it after me", step 1's
 *   "Now say it", or a step 2–3 take that didn't end the card); `credited`, the other items
 *   already given a say miss from this card (design call 1: once each).
 */
type Ready = {
  kind: 'ready';
  step: Step;
  sentenceId: string;
  played: boolean;
  typed: string;
  missed: boolean;
  hint: string | null;
  wrongPicks: string[];
  result: null | { verdict: Verdict; answered: string; marked: DictationResult | null; spelt: string | null; saved: boolean };
  heard: Heard | null;
  credited: string[];
};

/** What a Say take came to, as shown: the judgement, too short, or why it couldn't be scored. */
type Heard = SentenceJudgement | { kind: 'short' } | { kind: 'error'; text: string };
type Face = { kind: 'pending' } | { kind: 'failed'; text: string } | Ready;

const PENDING: Face = { kind: 'pending' };

/** What a Hear step-1 miss shows: the sentence written down, as the hint. */
const OPTIONS_HINT = 'Not that one. Here it is written down: one more try.';

/** What a Say step-1 miss shows: the sentence's first word (ruling 5). */
const sayOptionsHint = (pt: string) => `Not that one. ${firstWordHint(pt)} One more try.`;

/** What a Read step-1 miss shows: the first letter of the item's meaning. */
const readOptionsHint = (item: Item) => `Not that one. ${firstLetterHint(item)} One more try.`;

/**
 * What an answered face saves, in the card's skill, with its step and sentence (Answer.attempt). Right first
 * time: grade right. Right on the retry: helped (gradeHelped). Wrong twice: grade wrong, with
 * what was answered as the last mistake. Nothing answered (Say's I don't know: '') saves nothing heard.
 */
function answerOf(face: Ready): (now: number, previous: SkillState | undefined) => Answer {
  const { result, step, sentenceId } = face;
  if (result === null) throw new Error('answerOf: the card is not answered');
  if (step === 0) throw new Error('answerOf: Meet is never saved');
  const base = { heard: result.answered === '' ? null : result.answered, step, sentenceId };
  if (result.verdict === 'helped') return (now, previous) => ({ state: gradeHelped(previous, now), attempt: { ...base, correct: false, helped: true } });
  return (now, previous) => {
    const right = result.verdict === 'right';
    const state = grade(previous, right, now);
    if (!right && result.answered !== '') state.lastWrong = result.answered;
    return { state, attempt: { ...base, correct: right } };
  };
}

/** Hear sentences can't work without an offline pt-PT voice: with none, the No pt-PT voice panel. */
async function voiceCheck(key: string, again: Action): Promise<Message | null> {
  try {
    if ((await bestPtVoice()) !== null) return null;
    return {
      kind: 'message',
      key,
      noVoice: true,
      text: 'Hear sentences plays Portuguese for you to understand, so it needs the Portuguese (Portugal) voice. Install it, then tap Check again.',
      actions: [again],
    };
  } catch (e) {
    return { kind: 'message', key, text: `Couldn't check for a pt-PT voice: ${e instanceof Error ? e.message : String(e)}`, actions: [again], error: true };
  }
}

/** A new round of `info`: up to ROUND_SIZE items due or new in its skill that have a sentence (pickRound). */
const dealFor =
  (info: ActivityInfo) =>
  async (db: SQLiteDatabase, p: Params, key: string, states: Map<string, ItemStates>, now: number): Promise<Round | Message> => {
    const bad = badTopic(key, p.topic);
    if (bad !== null) return bad;
    const skill = info.sentenceSkill;
    if (skill === undefined) throw new Error(`dealFor: ${info.id} is not a sentence activity`);
    const topicId = p.topic as string;
    const mine = await getMine(db);
    const items = pickRound({ skill, topicId, items: ITEMS, states, mine, now, size: ROUND_SIZE, eligible: info.eligible });
    if (items.length === 0) {
      // A topic with nothing playable at all is not one that is merely all practised.
      if (noSentencesIn(info, topicId)) return noSentences(key);
      return nothingToPractise(key, topicId, ITEMS.some((i) => mine.has(i.id)));
    }
    return { activity: info.id, topicId, itemIds: items.map((i) => i.id), startedAt: now };
  };

/**
 * Where the card's item is in its sentence, for the bold (findHighlight), and what the question
 * calls it: the bold text, or (not found) the item's own pt, blankless.
 */
function itemIn(sentence: Sentence, item: Item): { span: Span | null; shown: string } {
  const span = findHighlight(sentence.pt, item);
  return { span, shown: span === null ? blankless(item.pt) : sentence.pt.slice(span.start, span.end) };
}

/**
 * /exercise/sentence?skill=…&topic=… (plus `resume=1` and `go`, as the word exercises): Hear,
 * Read (skill=understand) and Say.
 */
export default function SentenceExercise() {
  const params = useLocalSearchParams<Params & { skill?: string }>();
  const navigation = useNavigation();
  const info = sentenceActivity(params.skill);
  useLayoutEffect(() => navigation.setOptions({ title: info?.label ?? 'Sentences' }), [navigation, info]);
  if (info === undefined) {
    return (
      <MessageScreen
        message={{ kind: 'message', key: '', text: `No sentence activity for "${params.skill ?? ''}" in this version of dizla.`, actions: [toActivities], error: true }}
      />
    );
  }
  // Nothing to play in this topic: said at once, not after the mic, model or voice gates.
  if (noSentencesIn(info, params.topic)) return <MessageScreen message={noSentences('')} />;
  // Keyed: switching activity starts a fresh round hook.
  if (info.id === 'say-sentences') return <SayGate key={info.id} params={params} />;
  return <SentenceRound key={info.id} mode={info.id === 'hear-sentences' ? 'hear' : 'read'} params={params} />;
}

/** Say on a phone without the speech recogniser (iOS: ruling 8). */
const SAY_IOS = 'Say sentences needs the speech recogniser, which runs on Android only in this version of dizla.';

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Say sentences' gates, before any round is dealt: iOS or no Hearing module -> the not-available
 * message; then the microphone permission, then the hearing model (ModelPanel), as Speak. A take
 * left behind (the app killed mid-take) is deleted on opening, as Speak does.
 */
function SayGate({ params }: { params: Params }) {
  if (Platform.OS === 'ios') return <MessageScreen message={{ kind: 'message', key: '', text: SAY_IOS, actions: [toActivities] }} />;
  let unavailable: string | null = null;
  try {
    hearing();
  } catch (e) {
    unavailable = `Say sentences can't hear you on this phone: the speech recogniser isn't available (${messageOf(e)}).`;
  }
  if (unavailable !== null) return <MessageScreen message={{ kind: 'message', key: '', text: unavailable, actions: [toActivities], error: true }} />;
  return <SayGates params={params} />;
}

function SayGates({ params }: { params: Params }) {
  const { mic, ask } = useMicPermission();
  const [modelReady, setModelReady] = useState(false);
  const onModelReady = useCallback(() => setModelReady(true), []);
  const [leftover, setLeftover] = useState<string | null>(null);
  useEffect(() => {
    try {
      deleteTake();
    } catch (e) {
      setLeftover(messageOf(e));
    }
  }, []);
  let body: ReactNode;
  if (mic.kind === 'checking') body = <View style={styles.screen} />;
  else if (mic.kind !== 'granted') body = <MicScreen mic={mic} ask={ask} name="Say sentences" />;
  else if (!modelReady) {
    body = (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <ModelPanel onReady={onModelReady} />
      </ScrollView>
    );
  } else body = <SentenceRound mode="say" params={params} />;
  if (leftover === null) return body;
  return (
    <View style={styles.screen}>
      <Text style={styles.error} accessibilityLiveRegion="polite">
        {leftover}
      </Text>
      {body}
    </View>
  );
}

/** What Say asks for at a step (ruling 6): at step 3, a carrying sentence's change (its pt and English); otherwise the sentence itself. */
function sayTarget(sentence: Sentence, step: Step): { pt: string; en: string; change: Change | null } {
  if (step === 3 && sentence.change !== undefined) return { pt: sentence.change.pt, en: sentence.change.en, change: sentence.change };
  return { pt: sentence.pt, en: sentence.en, change: null };
}

/**
 * What a Say take is scored against: the wrong versions of `target` (sentenceCandidates, with the
 * card item's verb or adjective forms from the dictionary: lexFor) and its accepted variants
 * (acceptedVariants, the first words' persons from the dictionary). A candidate equal to a
 * variant is dropped: a variant is never a mistake (ruling 2).
 */
async function sayPrep(item: Item, sentence: Sentence, target: string): Promise<{ cands: SlotCandidate[]; variants: string[] }> {
  const dict = await openDictionary();
  const lemma = async (pos: 'verb' | 'adj'): Promise<LemmaForms | null> => {
    if (item.pos !== pos) return null;
    const forms = await formsOf(dict, item.pt, pos);
    return forms.length > 0 ? { lemma: item.pt, forms } : null;
  };
  const lex = lexFor(item, { verb: await lemma('verb'), adj: await lemma('adj') });
  const pronouns = new Map<string, Pronoun | null>();
  for (const w of pronounQueries(target)) {
    const r = await verbReadings(dict, w);
    pronouns.set(w, pronounFor(r.rows, r.otherWord));
  }
  const variants = acceptedVariants(target, { pronounOf: (w) => pronouns.get(w) ?? null });
  const taken = new Set(variants.map(fold));
  const cands = capCandidates(
    sentenceCandidates({ ...sentence, pt: target }, item, lex).filter((c) => !taken.has(fold(c.text))),
    variants.length,
  );
  return { cands, variants };
}

/**
 * Hear and Read sentences: each card is an item carried by a sentence (pickSentence), on its
 * ladder step in the activity's skill (ladderStep), worked out when the card first shows.
 *
 * Hear:
 * - Step 0 (Meet): the sentence, its English, ▶︎ normal and slow. Continue goes on to step 1 on
 *   the same card. Meet saves nothing.
 * - Step 1: the sentence plays (text hidden); four meanings (meaningOptions). A wrong pick shows
 *   the sentence written down and allows one more: right then is helped, wrong again is wrong.
 * - Steps 2 and 3: dictation of the sentence (step 3: a long one when the item has one), marked by
 *   markDictation. A wrong first answer shows the hint (dictationHint) and allows one retry; right
 *   then is helped, wrong again is wrong. The answer shows each word with its status, then the English.
 *
 * Read (skill 'understand', labelled Read): no audio to wait for and no voice needed (▶︎ is there
 * to hear it, never required).
 * - Step 0 (Meet): the same panel as Hear.
 * - Step 1: the sentence shown with the item in bold (findHighlight; not found: no bold, a dev
 *   warning, and the question names the item's pt), and four meanings (readOptions). A wrong pick
 *   shows the first-letter hint and allows one more: right then is helped, wrong again is wrong.
 * - Steps 2 and 3 (a long sentence when the item has one): type the meaning, marked by
 *   meaningMatch (a misspelling is right, with the spelling shown, as Listen). A wrong first
 *   answer shows the first-letter hint and allows one retry, as step 1.
 * - The answer shows the sentence with the bold, the item's gloss, and the sentence's English.
 *
 * Say (skill 'say'; behind SayGate): each take is held to talk (useTake via HoldToSay), judged
 * by judgeSentence against the target, its accepted variants and its wrong versions, and deleted.
 * No take starts while ▶︎ speaks (the mic would hear the phone).
 * - Step 0 (Meet): the Hear panel plus "Say it after me": a take is judged and shown, never saved.
 * - Step 1: the English, and four Portuguese sentences (ptOptions). A wrong pick shows the
 *   first-word hint and allows one more: right then is helped, wrong again is wrong. After a
 *   right pick, "Now say it" judges a take and shows it, never saved.
 * - Step 2: the English only; hold to say it. Correct: right (helped after a mistake). A mistake:
 *   the word heard wrong is shown in what was heard, with the first-word hint and one retry; a
 *   second mistake is wrong, the variant heard saved as the last mistake. Unclear, something else,
 *   too short or a failure: the note, nothing saved, try again. I don't know: wrong, nothing heard.
 *   A mistake whose word belongs to another item the sentence teaches gives that item a say miss
 *   too (design call 1; creditFor), once per card. Weak words of a correct take are listed, never
 *   a mistake, never saved.
 * - Step 3: the carrying sentence is one with a change when there is one (pickSaySentence, P18).
 *   When it has a change, the sentence and its cue, "Say it changed":
 *   the target is the change, saved with the carrying sentence's id. Otherwise step 2's behaviour
 *   with the (long) step-3 sentence.
 *
 * The answer is saved the moment it shows, with its step and sentence (useRound's save with
 * `stay`); Next moves on (or retries a failed save). No answer is changed afterwards (no resave).
 */
function SentenceRound({ mode, params }: { mode: Mode; params: Params }) {
  const headerHeight = useHeaderHeight();
  const info = INFO[mode];
  const isPlayable = playableIn(info);
  const { session, tappedCard, cardNow, setFace, save, advance, patchState } = useRound<Face>({
    activity: info.id,
    name: info.label,
    params: { topic: params.topic, item: params.item, resume: params.resume, go: params.go },
    blankFace: PENDING,
    precheck: mode === 'hear' ? voiceCheck : undefined,
    deal: dealFor(info),
    guardOf: (f) =>
      f.kind !== 'ready' ? f.kind : `${f.step}:${f.missed}:${f.wrongPicks.length}:${f.result === null ? '' : f.result.verdict}`,
  });

  // Say: the take's phase (HoldToSay reports it), ▶︎ speaking, and a take or credit problem.
  const takePhase = useRef<Phase>('idle');
  const [phase, setPhaseState] = useState<Phase>('idle');
  const onPhase = useCallback((p: Phase) => {
    takePhase.current = p;
    setPhaseState(p);
  }, []);
  const speakingRef = useRef(false);
  const [speaking, setSpeakingState] = useState(false);
  const onSpeaking = useCallback((on: boolean) => {
    speakingRef.current = on;
    setSpeakingState(on);
  }, []);
  const [sayProblem, setSayProblem] = useState<string | null>(null);
  // A take's or a credit's problem belongs to its card (P21).
  const cardKey = session.kind === 'card' ? `${session.round.startedAt}:${session.remaining[0]}` : null;
  useEffect(() => setSayProblem(null), [cardKey]);

  // Works out the card's step and sentence when it first shows (and again after a resume).
  const pendingKey = session.kind === 'card' && session.face.kind === 'pending' ? `${session.round.startedAt}:${session.remaining[0]}` : null;
  useEffect(() => {
    const s = cardNow();
    if (pendingKey === null || s === null) return;
    const id = s.remaining[0];
    let live = true;
    void (async () => {
      let face: Face;
      try {
        const item = ITEM_BY_ID.get(id);
        if (item === undefined) throw new Error(`no item ${id}`);
        const skill = s.skills[s.round.itemIds.indexOf(id)];
        const db = await openLearner();
        const [h, mine] = await Promise.all([histories(db, skill, [id]), getMine(db)]);
        const history = h.get(id);
        const step = ladderStep(s.states.get(id)?.[skill], history);
        const sentence = (mode === 'say' ? pickSaySentence : pickSentence)(item, step, mine, history?.lastSentence ?? null);
        if (sentence !== null && mode === 'read' && findHighlight(sentence.pt, item) === null && __DEV__) {
          console.warn(`[dizla] read-highlight: "${item.pt}" not found in "${sentence.pt}"; shown without a highlight`, { item: item.id, sentence: sentence.id });
        }
        face =
          sentence === null
            ? { kind: 'failed', text: `"${item.pt}" has no sentence in this version of dizla.` }
            : {
                kind: 'ready',
                step,
                sentenceId: sentence.id,
                played: mode !== 'hear',
                typed: '',
                missed: false,
                hint: null,
                wrongPicks: [],
                result: null,
                heard: null,
                credited: [],
              };
      } catch (e) {
        face = { kind: 'failed', text: `Couldn't set up this card: ${dbErrorText(e)}` };
      }
      const now = cardNow();
      if (live && now !== null && now.remaining[0] === id && now.round.startedAt === s.round.startedAt && now.face.kind === 'pending') {
        setFace(now, face);
      }
    })();
    return () => {
      live = false;
    };
  }, [pendingKey, cardNow, setFace, mode]);

  /** The card on screen with a ready face, if a tap counts now (not while a Say take runs). */
  const tappedReady = () => {
    const s = tappedCard();
    return s !== null && s.face.kind === 'ready' && takePhase.current === 'idle' ? { s, face: s.face } : null;
  };

  // The audio played to the end. Not a tap: no guard.
  const played = (id: string) => {
    const s = cardNow();
    if (s === null || s.remaining[0] !== id || s.face.kind !== 'ready' || s.face.played) return;
    setFace(s, { ...s.face, played: true });
  };

  const meetDone = () => {
    const t = tappedReady();
    if (t === null || t.face.step !== 0) return;
    setFace(t.s, { ...t.face, step: 1, played: mode !== 'hear', heard: null });
  };

  const type = (typed: string) => {
    const s = cardNow();
    if (s === null || s.face.kind !== 'ready' || s.face.result !== null) return;
    setFace(s, { ...s.face, typed });
  };

  /** Shows the answered face and saves it at once (a failure is shown; Next retries it). */
  const reveal = (s: NonNullable<ReturnType<typeof tappedCard>>, face: Ready) => {
    setFace(s, face);
    void save({ ...s, face }, answerOf(face), { stay: { ...face, result: { ...face.result!, saved: true } } });
  };

  const pick = (sentence: Sentence, en: string) => {
    const t = tappedReady();
    if (t === null || t.face.step !== 1 || t.face.result !== null || !t.face.played || t.face.wrongPicks.includes(en)) return;
    const { s, face } = t;
    const right = en === sentence.en;
    if (!right && !face.missed) {
      setFace(s, { ...face, missed: true, hint: OPTIONS_HINT, wrongPicks: [en] });
      return;
    }
    const verdict: Verdict = right ? (face.missed ? 'helped' : 'right') : 'wrong';
    reveal(s, { ...face, wrongPicks: right ? face.wrongPicks : [...face.wrongPicks, en], result: { verdict, answered: en, marked: null, spelt: null, saved: false } });
  };

  /** Read step 1: `en` is one of readOptions, shown blankless. */
  const pickMeaning = (item: Item, en: string) => {
    const t = tappedReady();
    if (t === null || t.face.step !== 1 || t.face.result !== null || t.face.wrongPicks.includes(en)) return;
    const { s, face } = t;
    const right = en === blankless(item.en[0]);
    if (!right && !face.missed) {
      setFace(s, { ...face, missed: true, hint: readOptionsHint(item), wrongPicks: [en] });
      return;
    }
    const verdict: Verdict = right ? (face.missed ? 'helped' : 'right') : 'wrong';
    reveal(s, { ...face, wrongPicks: right ? face.wrongPicks : [...face.wrongPicks, en], result: { verdict, answered: en, marked: null, spelt: null, saved: false } });
  };

  /** Read steps 2–3: the typed meaning, marked by meaningMatch. */
  const checkMeaning = (item: Item) => {
    const t = tappedReady();
    if (t === null || t.face.step < 2 || t.face.result !== null) return;
    const { s, face } = t;
    const typed = face.typed.trim();
    if (typed === '') return;
    const match = meaningMatch(typed, item);
    if (!match.ok && !face.missed) {
      setFace(s, { ...face, typed, missed: true, hint: firstLetterHint(item) });
      return;
    }
    const verdict: Verdict = match.ok ? (face.missed ? 'helped' : 'right') : 'wrong';
    reveal(s, { ...face, typed, result: { verdict, answered: typed, marked: null, spelt: match.typo ? match.spelt : null, saved: false } });
  };

  const check = (sentence: Sentence) => {
    const t = tappedReady();
    if (t === null || t.face.step < 2 || t.face.result !== null || !t.face.played) return;
    const { s, face } = t;
    const typed = face.typed.trim();
    if (typed === '') return;
    const marked = markDictation(sentence.pt, typed);
    if (!marked.ok && !face.missed) {
      setFace(s, { ...face, typed, missed: true, hint: `Hint: ${dictationHint(marked)}` });
      return;
    }
    const verdict: Verdict = marked.ok ? (face.missed ? 'helped' : 'right') : 'wrong';
    reveal(s, { ...face, typed, result: { verdict, answered: typed, marked, spelt: null, saved: false } });
  };

  /** Say step 1: `pt` is one of ptOptions. */
  const pickPt = (sentence: Sentence, pt: string) => {
    const t = tappedReady();
    if (t === null || t.face.step !== 1 || t.face.result !== null || t.face.wrongPicks.includes(pt)) return;
    const { s, face } = t;
    const right = pt === sentence.pt;
    if (!right && !face.missed) {
      setFace(s, { ...face, missed: true, hint: sayOptionsHint(sentence.pt), wrongPicks: [pt] });
      return;
    }
    const verdict: Verdict = right ? (face.missed ? 'helped' : 'right') : 'wrong';
    reveal(s, { ...face, wrongPicks: right ? face.wrongPicks : [...face.wrongPicks, pt], result: { verdict, answered: pt, marked: null, spelt: null, saved: false } });
  };

  /** Say steps 2–3: I don't know shows the target and saves wrong, nothing heard. */
  const dontKnow = () => {
    const t = tappedReady();
    if (t === null || t.face.step < 2 || t.face.result !== null) return;
    reveal(t.s, { ...t.face, result: { verdict: 'wrong', answered: '', marked: null, spelt: null, saved: false } });
  };

  /**
   * Design call 1: a say miss for each of `ids` (other items the sentence teaches) that is met (in
   * Mine, P20: an unmet item keeps its Meet), graded from its stored state, with the variant heard
   * as the attempt's heard and the last mistake. The attempt has no step (P22: so resume never
   * counts it as that item's card answered) but keeps the sentence. Each saved state goes into the round's states
   * (patchState, I1), so a later card of that item is graded from it. Returns the ids saved; a
   * failure is shown, never dropped (the rest are then not saved, and a later mistake retries them).
   */
  const saveCredit = async (ids: string[], heard: string, sentenceId: string, startedAt: number): Promise<string[]> => {
    const saved: string[] = [];
    let todo = ids;
    try {
      const db = await openLearner();
      const [states, mine] = await Promise.all([getStates(db), getMine(db)]);
      todo = ids.filter((id) => mine.has(id));
      const now = Math.max(Date.now(), startedAt);
      for (const id of todo) {
        const state = grade(states.get(id)?.say, false, now);
        state.lastWrong = heard;
        await saveGrade(db, id, 'say', state, { at: now, correct: false, heard, sentenceId });
        patchState(id, 'say', state);
        saved.push(id);
      }
    } catch (e) {
      setSayProblem(`Couldn't save the miss for ${todo.filter((id) => !saved.includes(id)).join(', ')}: ${dbErrorText(e)}`);
    }
    return saved;
  };

  /** The card the take was for with its ready face, if it is still on screen at the same step and unanswered (or at steps 0–1). */
  const takeCard = (cardId: string, startedAt: number, step: Step) => {
    const s = cardNow();
    if (s === null || s.remaining[0] !== cardId || s.round.startedAt !== startedAt || s.face.kind !== 'ready' || s.face.step !== step) return null;
    return { s, face: s.face };
  };

  /**
   * What a Say take does to the card it was for, if that card is still on screen at the same step.
   * A mistake's credit is saved first (and patched into the round's states), then the card's face
   * is changed and, when answered, saved: so the card's save never starts from states the credit
   * hasn't reached.
   */
  const applyTake = async (cardId: string, startedAt: number, step: Step, heard: Heard) => {
    const found = takeCard(cardId, startedAt, step);
    if (found === null) return;
    const { s, face } = found;
    const item = ITEM_BY_ID.get(cardId);
    const sentence = SENTENCE_BY_ID.get(face.sentenceId);
    if (item === undefined || sentence === undefined) throw new Error(`applyTake: no item ${cardId} or sentence ${face.sentenceId}`);
    const graded = face.step >= 2 && face.result === null;
    if (!graded || (heard.kind !== 'correct' && heard.kind !== 'mistake')) {
      setFace(s, { ...face, heard });
      return;
    }
    if (heard.kind === 'correct') {
      reveal(s, { ...face, heard, result: { verdict: face.missed ? 'helped' : 'right', answered: heard.said, marked: null, spelt: null, saved: false } });
      return;
    }
    const target = sayTarget(sentence, face.step).pt;
    const credit = creditFor(target, heard.slot, item, sentence.teaches).filter((id) => !face.credited.includes(id));
    const credited = credit.length > 0 ? await saveCredit(credit, heard.heard, sentence.id, startedAt) : [];
    const now = takeCard(cardId, startedAt, step);
    if (now === null || now.face.result !== null) return;
    const next: Ready = { ...now.face, heard, credited: [...now.face.credited, ...credited] };
    if (!now.face.missed) setFace(now.s, { ...next, missed: true, hint: firstWordHint(target) });
    else reveal(now.s, { ...next, result: { verdict: 'wrong', answered: heard.heard, marked: null, spelt: null, saved: false } });
  };

  /**
   * On a hold: the take for the card on screen, or null when none may start now (a tap guard, ▶︎
   * speaking, or a face with no hold button). Clears the last take's note.
   */
  const prepareTake = (): TakeFor | null => {
    const t = tappedReady();
    if (t === null || speakingRef.current) return null;
    const { s, face } = t;
    const open = face.step === 0 || (face.step === 1 && face.result !== null && face.result.verdict !== 'wrong') || (face.step >= 2 && face.result === null);
    if (!open) return null;
    const cardId = s.remaining[0];
    const item = ITEM_BY_ID.get(cardId);
    const sentence = SENTENCE_BY_ID.get(face.sentenceId);
    if (item === undefined || sentence === undefined) return null;
    const { startedAt } = s.round;
    const step = face.step;
    const target = sayTarget(sentence, step).pt;
    setSayProblem(null);
    setFace(s, { ...face, heard: null });
    return {
      score: async (uri) => {
        const { cands, variants } = await sayPrep(item, sentence, target);
        return judgeSentence(uri, target, variants, cands, { item: item.id, sentence: sentence.id, step });
      },
      done: (heard, problem) => {
        setSayProblem(problem);
        void applyTake(cardId, startedAt, step, heard);
      },
    };
  };

  /** Moves on: an answer saved when shown is not saved again (one attempt row per card). */
  const next = async () => {
    const t = tappedReady();
    if (t === null || t.face.result === null) return;
    if (t.face.result.saved) await advance(t.s);
    else await save(t.s, answerOf(t.face));
  };

  if (session.kind === 'loading') return <View style={styles.screen} />;
  if (session.kind === 'message') return <MessageScreen message={session} />;
  if (session.kind === 'done') {
    return <DoneScreen {...session} verb={mode === 'say' ? 'said right' : 'understood'} extra={session.helped > 0 ? `${session.helped} with a hint` : undefined} />;
  }

  const { round, remaining, face, note, problem } = session;
  const id = remaining[0];
  const item = ITEM_BY_ID.get(id);
  if (item === undefined) return <UnknownCard id={id} />;
  const heading = <CardHeading round={round} id={id} isKnown={isPlayable} note={note} />;

  if (face.kind !== 'ready') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {heading}
        {face.kind === 'failed' && (
          <>
            <Text style={styles.error}>{face.text}</Text>
            <Pressable accessibilityRole="button" onPress={() => setFace(session, PENDING)} style={({ pressed }) => [styles.act, pressed && styles.pressed]}>
              <Text style={styles.actText}>Try again</Text>
            </Pressable>
          </>
        )}
        <Problem text={problem} />
      </ScrollView>
    );
  }

  const sentence = SENTENCE_BY_ID.get(face.sentenceId);
  if (sentence === undefined) throw new Error(`SentenceRound: no sentence ${face.sentenceId}`);
  const hearKey = `${round.startedAt}:${id}:${face.step}`;
  const found = itemIn(sentence, item);
  // Say: the hold button is off while ▶︎ speaks; ▶︎ is off while the mic is on.
  const hold = (label: string) => (
    <HoldToSay key={`${hearKey}:${label}`} label={label} disabled={speaking && phase === 'idle'} prepare={prepareTake} onPhase={onPhase} />
  );
  const sayExtras = { onSpeakingChange: onSpeaking, disabled: phase !== 'idle' };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={headerHeight}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {heading}
        <View testID="sentence-card" style={styles.card}>
          {face.step === 0 ? (
            <Meet sentence={sentence} highlight={found.span} hearKey={hearKey} onContinue={meetDone} card={mode === 'say' ? sayExtras : undefined}>
              {mode === 'say' && (
                <>
                  <HeardLine heard={face.heard} target={sentence.pt} />
                  <Problem text={sayProblem} />
                  {hold('Say it after me')}
                </>
              )}
            </Meet>
          ) : mode === 'say' && face.result !== null ? (
            <SayResult
              sentence={sentence}
              face={face}
              hearKey={hearKey}
              card={sayExtras}
              problems={[sayProblem, problem]}
              nowSay={face.step === 1 && face.result.verdict !== 'wrong' ? hold('Now say it') : null}
              onNext={() => void next()}
            />
          ) : face.result !== null ? (
            <Result mode={mode} sentence={sentence} item={item} found={found} face={face} hearKey={hearKey} problem={problem} onNext={() => void next()} />
          ) : mode === 'say' ? (
            <SayAsk
              sentence={sentence}
              item={item}
              topicId={round.topicId}
              face={face}
              hearKey={hearKey}
              card={sayExtras}
              problems={[sayProblem, problem]}
              hold={hold('Hold to say it')}
              busy={phase !== 'idle'}
              onPick={(pt) => pickPt(sentence, pt)}
              onDontKnow={dontKnow}
            />
          ) : mode === 'read' ? (
            <>
              <SentenceCard pt={sentence.pt} showText highlight={found.span} hint={face.hint} hearKey={hearKey} />
              <Text style={styles.hint}>{`What does "${found.shown}" mean here?`}</Text>
              {face.step === 1 ? (
                <MeaningOptions item={item} sentenceId={sentence.id} topicId={round.topicId} face={face} onPick={(en) => pickMeaning(item, en)} />
              ) : (
                <MeaningInput face={face} onType={type} onCheck={() => checkMeaning(item)} />
              )}
              <Problem text={problem} />
            </>
          ) : (
            <>
              <SentenceCard
                pt={sentence.pt}
                showText={face.step === 1 && face.missed}
                hint={face.hint}
                hearKey={hearKey}
                autoPlay
                onPlayed={() => played(id)}
              />
              {!face.played && <Text style={styles.hint}>Play it first</Text>}
              {face.step === 1 ? (
                <Options sentence={sentence} item={item} topicId={round.topicId} face={face} onPick={(en) => pick(sentence, en)} />
              ) : (
                <Dictation face={face} onType={type} onCheck={() => check(sentence)} />
              )}
              <Problem text={problem} />
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Say's extras for a SentenceCard: ▶︎ speaking is reported (no take meanwhile), and ▶︎ is off while the mic is on. */
type CardExtras = { onSpeakingChange: (speaking: boolean) => void; disabled: boolean };

/** Step 0. `children` (Say: the take's note and "Say it after me") go above Continue. */
function Meet({
  sentence,
  highlight,
  hearKey,
  onContinue,
  card,
  children,
}: {
  sentence: Sentence;
  highlight: Span | null;
  hearKey: string;
  onContinue: () => void;
  card?: CardExtras;
  children?: ReactNode;
}) {
  return (
    <>
      <Text style={own.label}>Meet</Text>
      <SentenceCard pt={sentence.pt} showText en={sentence.en} highlight={highlight} hearKey={hearKey} autoPlay {...card} />
      {children}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: card?.disabled === true }}
        disabled={card?.disabled === true}
        onPress={onContinue}
        style={({ pressed }) => [styles.act, card?.disabled === true && styles.disabled, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>Continue</Text>
      </Pressable>
    </>
  );
}

/** A Say take, bound to the card it was started on: how to judge it, and what to do with what it came to. */
type TakeFor = { score: (uri: string) => Promise<SentenceJudgement>; done: (heard: Heard, problem: string | null) => void };

const HOLD_TEXT: Record<Phase, string | null> = { idle: null, starting: 'Wait…', recording: '● Listening… release when done', scoring: 'Checking…' };

/**
 * Say's hold-to-talk button (useTake): a take starts on press (when `prepare` gives one) and is
 * judged on release; too short is not scored. Reports its phase to `onPhase`. Off while
 * `disabled` (▶︎ speaking) and while a take is scored.
 */
function HoldToSay({ label, disabled, prepare, onPhase }: { label: string; disabled: boolean; prepare: () => TakeFor | null; onPhase: (p: Phase) => void }) {
  const { phase, phaseNow, start, stop } = useTake('Say sentences');
  const current = useRef<TakeFor | null>(null);
  useEffect(() => onPhase(phase), [phase, onPhase]);
  useEffect(() => () => onPhase('idle'), [onPhase]);

  const onPressIn = () => {
    if (phaseNow() !== 'idle' || disabled) return;
    const t = prepare();
    if (t === null) return;
    current.current = t;
    void start().then((text) => {
      if (text !== null) t.done({ kind: 'error', text }, null);
    });
  };

  const onPressOut = async () => {
    const t = current.current;
    const p = phaseNow();
    if (t === null || (p !== 'starting' && p !== 'recording')) return;
    const scored = await stop<Heard>(async (take) => (takeTooShort(take.durationMs) ? { kind: 'short' } : await t.score(take.uri)));
    if (scored === null) return;
    t.done(scored.outcome.ok ? scored.outcome.value : { kind: 'error', text: scored.outcome.error }, scored.problem);
  };

  const off = phase === 'scoring' || (phase === 'idle' && disabled);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: phase !== 'idle' }}
      disabled={off}
      onPressIn={onPressIn}
      onPressOut={() => void onPressOut()}
      style={[own.hold, phase === 'recording' && own.holdOn, off && styles.disabled]}
    >
      <Text style={own.holdText}>{HOLD_TEXT[phase] ?? label}</Text>
    </Pressable>
  );
}

/** What was heard, with the word got wrong marked (a dropped word: where it is missing). */
function HeardMistake({ heard, slot, dropped }: { heard: string; slot: number; dropped: boolean }) {
  const ws = words(heard);
  const bare = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  return (
    <>
      <Text style={own.heard} accessibilityLanguage="pt-PT">
        {ws.map((w, i) => (
          <Text key={i}>
            {i > 0 ? ' ' : ''}
            {dropped && i === slot ? <Text style={own.slot}>‸ </Text> : null}
            {!dropped && i === slot ? <Text style={own.slot}>{w}</Text> : w}
          </Text>
        ))}
        {dropped && slot >= ws.length ? <Text style={own.slot}> ‸</Text> : null}
      </Text>
      <Text style={own.note}>{dropped ? 'Something is missing here' : `You said "${bare(ws[slot] ?? '')}" here`}</Text>
    </>
  );
}

/** Weak words of a correct take: listed, never a mistake. */
function WeakWords({ target, weak }: { target: string; weak: number[] }) {
  if (weak.length === 0) return null;
  const ws = words(target);
  return (
    <>
      <Text style={styles.hint}>These words didn&apos;t come through clearly</Text>
      <View style={own.words}>
        {weak.map((i) => (
          <Text key={i} style={[own.wordText, own.weak]} accessibilityLanguage="pt-PT">
            {ws[i].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')}
          </Text>
        ))}
      </View>
    </>
  );
}

/** The last take on a card as shown where it isn't graded (Meet, step 1's "Now say it") or didn't end it (notes, a first mistake). */
function HeardLine({ heard, target }: { heard: Heard | null; target?: string }) {
  if (heard === null) return null;
  switch (heard.kind) {
    case 'correct':
      return (
        <>
          <Text style={[own.verdict, own.right]} accessibilityLiveRegion="polite">
            You said it right
          </Text>
          {target !== undefined && <WeakWords target={target} weak={heard.weak} />}
        </>
      );
    case 'mistake':
      return <HeardMistake heard={heard.heard} slot={heard.slot} dropped={heard.dropped} />;
    case 'unsure':
      return <Text style={own.note}>{UNSURE_NOTE}</Text>;
    case 'other':
      return <Text style={own.note}>{OTHER_NOTE}</Text>;
    case 'short':
      return <Text style={own.note}>{TOO_SHORT}</Text>;
    case 'error':
      return <Text style={styles.error}>{heard.text}</Text>;
  }
}

/** Say steps 1–3 before the answer: the options (step 1), or what to say and the hold button (steps 2–3). */
function SayAsk({
  sentence,
  item,
  topicId,
  face,
  hearKey,
  card,
  problems,
  hold,
  busy,
  onPick,
  onDontKnow,
}: {
  sentence: Sentence;
  item: Item;
  topicId: string;
  face: Ready;
  hearKey: string;
  card: CardExtras;
  problems: (string | null)[];
  hold: ReactNode;
  busy: boolean;
  onPick: (pt: string) => void;
  onDontKnow: () => void;
}) {
  const target = sayTarget(sentence, face.step);
  const shown = problems.map((p, i) => <Problem key={i} text={p} />);
  if (face.step === 1) {
    return (
      <>
        <Text style={styles.hint}>Say it in Portuguese:</Text>
        <Text style={own.en}>{sentence.en}</Text>
        <Text style={styles.hint}>Which is how you say it?</Text>
        {ptOptions(sentence, item, topicId).map((pt) => {
          const off = face.wrongPicks.includes(pt);
          return (
            <Pressable
              key={pt}
              accessibilityRole="button"
              accessibilityLabel={pt}
              accessibilityLanguage="pt-PT"
              accessibilityState={{ disabled: off }}
              disabled={off}
              onPress={() => onPick(pt)}
              style={({ pressed }) => [styles.act, off && styles.disabled, pressed && styles.pressed]}
            >
              <Text style={[styles.actText, off && own.struck]}>{pt}</Text>
            </Pressable>
          );
        })}
        {face.hint !== null && <Text style={styles.hint}>{face.hint}</Text>}
        {shown}
      </>
    );
  }
  return (
    <>
      {target.change !== null ? (
        <>
          <Text style={own.label}>Say it changed</Text>
          <SentenceCard pt={sentence.pt} showText en={sentence.en} hearKey={hearKey} {...card} />
          <Text style={styles.hint}>Change it:</Text>
          <Text style={own.en}>{target.change.cue}</Text>
        </>
      ) : (
        <>
          <Text style={styles.hint}>Say it in Portuguese:</Text>
          <Text style={own.en}>{target.en}</Text>
        </>
      )}
      {face.hint !== null && <Text style={styles.hint}>{face.hint}</Text>}
      <HeardLine heard={face.heard} />
      {shown}
      {hold}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onDontKnow}
        style={({ pressed }) => [styles.act, busy && styles.disabled, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>I don&apos;t know</Text>
      </Pressable>
    </>
  );
}

/**
 * Say's answer: the verdict; a wrong take's word marked in what was heard; a correct take's weak
 * words; the target with its English and ▶︎. Step 1: what was picked when wrong, and after a
 * right pick "Now say it" (`nowSay`) with its take shown, never saved.
 */
function SayResult({
  sentence,
  face,
  hearKey,
  card,
  problems,
  nowSay,
  onNext,
}: {
  sentence: Sentence;
  face: Ready;
  hearKey: string;
  card: CardExtras;
  problems: (string | null)[];
  nowSay: ReactNode;
  onNext: () => void;
}) {
  const result = face.result!;
  const target = sayTarget(sentence, face.step);
  const heard = face.heard;
  return (
    <>
      <Text style={[own.verdict, result.verdict === 'wrong' ? own.wrong : own.right]} accessibilityLiveRegion="polite">
        {VERDICT_TEXT[result.verdict]}
      </Text>
      {face.step >= 2 && heard?.kind === 'mistake' && result.verdict === 'wrong' && <HeardMistake heard={heard.heard} slot={heard.slot} dropped={heard.dropped} />}
      {face.step >= 2 && heard?.kind === 'correct' && <WeakWords target={target.pt} weak={heard.weak} />}
      <SentenceCard pt={target.pt} showText en={target.en} hearKey={`${hearKey}:result`} autoPlay={result.verdict === 'wrong'} {...card} />
      {face.step === 1 && result.verdict === 'wrong' && <Text style={styles.hint}>{`You picked "${result.answered}"`}</Text>}
      {nowSay !== null && (
        <>
          <HeardLine heard={heard} target={target.pt} />
          {nowSay}
        </>
      )}
      {problems.map((p, i) => (
        <Problem key={i} text={p} />
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: card.disabled }}
        disabled={card.disabled}
        onPress={onNext}
        style={({ pressed }) => [styles.act, card.disabled && styles.disabled, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>Next</Text>
      </Pressable>
    </>
  );
}

function Options({ sentence, item, topicId, face, onPick }: { sentence: Sentence; item: Item; topicId: string; face: Ready; onPick: (en: string) => void }) {
  const options = meaningOptions(sentence, item, topicId);
  return (
    <>
      <Text style={styles.hint}>What does it mean?</Text>
      {options.map((en) => {
        const off = !face.played || face.wrongPicks.includes(en);
        return (
          <Pressable
            key={en}
            accessibilityRole="button"
            accessibilityLabel={en}
            accessibilityState={{ disabled: off }}
            disabled={off}
            onPress={() => onPick(en)}
            style={({ pressed }) => [styles.act, off && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={[styles.actText, face.wrongPicks.includes(en) && own.struck]}>{en}</Text>
          </Pressable>
        );
      })}
    </>
  );
}

/** Read step 1: the item's meaning and 3 others (readOptions); a wrong pick is struck and off. */
function MeaningOptions({ item, sentenceId, topicId, face, onPick }: { item: Item; sentenceId: string; topicId: string; face: Ready; onPick: (en: string) => void }) {
  return (
    <>
      {readOptions(item, topicId, sentenceId).map((en) => {
        const off = face.wrongPicks.includes(en);
        return (
          <Pressable
            key={en}
            accessibilityRole="button"
            accessibilityLabel={en}
            accessibilityState={{ disabled: off }}
            disabled={off}
            onPress={() => onPick(en)}
            style={({ pressed }) => [styles.act, off && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={[styles.actText, off && own.struck]}>{en}</Text>
          </Pressable>
        );
      })}
    </>
  );
}

/** Read steps 2–3: the meaning, typed in English. */
function MeaningInput({ face, onType, onCheck }: { face: Ready; onType: (typed: string) => void; onCheck: () => void }) {
  const cantCheck = face.typed.trim() === '';
  return (
    <>
      <Text style={styles.hint}>{face.missed ? 'One more try: type it again, then tap Check.' : 'Type it in English, then tap Check.'}</Text>
      <TextInput
        accessibilityLabel={MEANING_LABEL}
        value={face.typed}
        onChangeText={onType}
        onSubmitEditing={onCheck}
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
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: cantCheck }}
        disabled={cantCheck}
        onPress={onCheck}
        style={({ pressed }) => [styles.act, cantCheck && styles.disabled, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>Check</Text>
      </Pressable>
    </>
  );
}

function Dictation({ face, onType, onCheck }: { face: Ready; onType: (typed: string) => void; onCheck: () => void }) {
  const cantCheck = !face.played || face.typed.trim() === '';
  return (
    <>
      <Text style={styles.hint}>{face.missed ? 'One more try: fix what you typed, then tap Check.' : 'Type what you hear, then tap Check.'}</Text>
      <TextInput
        accessibilityLabel={DICTATION_LABEL}
        value={face.typed}
        onChangeText={onType}
        onSubmitEditing={onCheck}
        placeholder="Em português"
        placeholderTextColor="#999"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        autoComplete="off"
        returnKeyType="done"
        submitBehavior="blurAndSubmit"
        style={own.input}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: cantCheck }}
        disabled={cantCheck}
        onPress={onCheck}
        style={({ pressed }) => [styles.act, cantCheck && styles.disabled, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>Check</Text>
      </Pressable>
    </>
  );
}

const VERDICT_TEXT: Record<Verdict, string> = { right: 'Right', helped: 'Right, with a hint', wrong: 'Not quite' };

/** One dictated word as marked: its accessible name says its status (and, for a typo or a wrong word, what was typed). */
function wordLabel(w: DictationResult['words'][number]): string {
  if (w.status === 'right') return `${w.said}: right`;
  if (w.status === 'typo') return `${w.said}: right word, spelt ${w.said}, you typed ${w.typed}`;
  if (w.status === 'wrong') return `${w.said}: wrong, you typed ${w.typed}`;
  return `${w.said}: missing`;
}

/** The dictated words as marked, with each word typed that the sentence lacks shown in place, struck through. */
function MarkedWords({ marked }: { marked: DictationResult }) {
  const nodes: ReactNode[] = [];
  for (let i = 0; i <= marked.words.length; i++) {
    marked.extra
      .filter((e) => e.before === i)
      .forEach((e, k) =>
        nodes.push(
          <View key={`extra:${i}:${k}`} style={own.word} accessible accessibilityLabel={`${e.typed}: not in the sentence`}>
            <Text style={[own.wordText, own.extra]}>{e.typed}</Text>
            <Text style={own.typed}>extra</Text>
          </View>,
        ),
      );
    const w = marked.words[i];
    if (w === undefined) continue;
    nodes.push(
      <View key={`${i}:${w.said}`} style={own.word} accessible accessibilityLabel={wordLabel(w)}>
        <Text style={[own.wordText, w.status === 'typo' && own.typo, (w.status === 'wrong' || w.status === 'missing') && own.wrong]}>{w.said}</Text>
        {w.status !== 'right' && <Text style={own.typed}>{w.typed ?? '—'}</Text>}
      </View>,
    );
  }
  return <>{nodes}</>;
}

function Result({
  mode,
  sentence,
  item,
  found,
  face,
  hearKey,
  problem,
  onNext,
}: {
  mode: Mode;
  sentence: Sentence;
  item: Item;
  found: { span: Span | null; shown: string };
  face: Ready;
  hearKey: string;
  problem: string | null;
  onNext: () => void;
}) {
  const result = face.result!;
  const verdictText = result.spelt !== null && result.verdict !== 'wrong' ? `${VERDICT_TEXT[result.verdict]} — spelt: ${result.spelt}` : VERDICT_TEXT[result.verdict];
  return (
    <>
      <Text style={[own.verdict, result.verdict === 'wrong' ? own.wrong : own.right]} accessibilityLiveRegion="polite">
        {verdictText}
      </Text>
      {mode === 'read' ? (
        <>
          <SentenceCard pt={sentence.pt} showText en={sentence.en} highlight={found.span} hearKey={`${hearKey}:result`} />
          <Text style={own.gloss}>{`"${found.shown}": ${blankless(displayEn(item))}`}</Text>
          {result.verdict === 'wrong' && <Text style={styles.hint}>{`You ${face.step === 1 ? 'picked' : 'typed'} "${result.answered}"`}</Text>}
        </>
      ) : result.marked !== null ? (
        <>
          <View style={own.words}>
            <MarkedWords marked={result.marked} />
          </View>
          <SentenceCard pt={sentence.pt} showText={false} en={sentence.en} hearKey={`${hearKey}:result`} />
        </>
      ) : (
        <>
          <SentenceCard pt={sentence.pt} showText en={sentence.en} highlight={found.span} hearKey={`${hearKey}:result`} />
          {result.verdict === 'wrong' && <Text style={styles.hint}>{`You picked "${result.answered}"`}</Text>}
        </>
      )}
      <Problem text={problem} />
      <Pressable accessibilityRole="button" onPress={onNext} style={({ pressed }) => [styles.act, pressed && styles.pressed]}>
        <Text style={styles.actText}>Next</Text>
      </Pressable>
    </>
  );
}

const own = StyleSheet.create({
  label: { color: '#0a5', fontSize: 13, fontWeight: '700', textTransform: 'uppercase' },
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 12, padding: 12, fontSize: 18, color: '#111', marginTop: 10 },
  verdict: { fontSize: 18, fontWeight: '600', marginTop: 4, color: '#333' },
  right: { color: '#0a5' },
  wrong: { color: '#b00020' },
  typo: { color: '#a60', textDecorationLine: 'underline' },
  struck: { textDecorationLine: 'line-through', color: '#999' },
  extra: { textDecorationLine: 'line-through', color: '#b00020' },
  words: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 },
  word: { marginRight: 8, marginBottom: 6 },
  wordText: { fontSize: 22, color: '#111' },
  typed: { fontSize: 12, color: '#777' },
  gloss: { fontSize: 16, color: '#333', marginTop: 10 },
  en: { fontSize: 24, fontWeight: '600', color: '#111', marginTop: 4 },
  hold: { paddingVertical: 28, borderRadius: 12, backgroundColor: '#2d6cdf', alignItems: 'center', marginTop: 18 },
  holdOn: { backgroundColor: '#d62828' },
  holdText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  note: { fontSize: 16, color: '#7a4b00', marginTop: 14 },
  heard: { fontSize: 20, color: '#111', marginTop: 12 },
  slot: { color: '#b00020', fontWeight: '700', textDecorationLine: 'underline' },
  weak: { color: '#a60' },
});
