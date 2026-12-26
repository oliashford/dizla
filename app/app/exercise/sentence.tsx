import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useEffect, useLayoutEffect, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ROUND_SIZE } from '../../src/config';
import { ITEMS, SENTENCES, type Sentence } from '../../src/content/packs';
import { getMine, histories, openLearner } from '../../src/db/learner';
import { activityInfo, sentenceActivity, type ActivityInfo } from '../../src/learn/activities';
import { dictationHint, markDictation, type DictationResult } from '../../src/learn/dictation';
import { displayEn } from '../../src/learn/display';
import { findHighlight, type Span } from '../../src/learn/highlight';
import { ladderStep, pickSentence, type Step } from '../../src/learn/ladder';
import { meaningMatch } from '../../src/learn/listen';
import { meaningOptions } from '../../src/learn/meaningOptions';
import { blankless, firstLetterHint, readOptions } from '../../src/learn/read';
import { pickRound } from '../../src/learn/round';
import { grade, gradeHelped } from '../../src/learn/schedule';
import type { Item, ItemStates, SkillState } from '../../src/learn/types';
import type { Round } from '../../src/state/round';
import { dbErrorText } from '../../src/ui/errors';
import {
  badTopic,
  CardHeading,
  DoneScreen,
  exerciseStyles as styles,
  MessageScreen,
  nothingToPractise,
  Problem,
  toActivities,
  UnknownCard,
  type Action,
  type Message,
} from '../../src/ui/exercise';
import { SentenceCard } from '../../src/ui/SentenceCard';
import { useRound, type Answer, type Params } from '../../src/ui/useRound';
import { bestPtVoice } from '../../src/voice/voice';

const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
const SENTENCE_BY_ID = new Map(SENTENCES.map((s) => [s.id, s]));
const HEAR = activityInfo('hear-sentences');
const READ = activityInfo('read-sentences');

/** The dictation input's accessible name (and the tests' handle on it). */
const DICTATION_LABEL = 'What you hear, in Portuguese';
/** Read's typed-meaning input's accessible name. */
const MEANING_LABEL = 'What it means, in English';

/** The sentence activities built so far, and the skill each grades. */
type Mode = 'hear' | 'read';

/** A card of this version that the activity can play: a known item with a sentence (as loadRound skips the rest). */
const playableIn = (info: ActivityInfo) => (id: string) => {
  const item = ITEM_BY_ID.get(id);
  return item !== undefined && (info.eligible === undefined || info.eligible(item));
};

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
 *   moment it shows).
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
};
type Face = { kind: 'pending' } | { kind: 'failed'; text: string } | Ready;

const PENDING: Face = { kind: 'pending' };

/** What a Hear step-1 miss shows: the sentence written down, as the hint. */
const OPTIONS_HINT = 'Not that one. Here it is written down: one more try.';

/** What a Read step-1 miss shows: the first letter of the item's meaning. */
const readOptionsHint = (item: Item) => `Not that one. ${firstLetterHint(item)} One more try.`;

/**
 * What an answered face saves, in the card's skill, with its step and sentence (Answer.attempt). Right first
 * time: grade right. Right on the retry: helped (gradeHelped). Wrong twice: grade wrong, with
 * what was answered as the last mistake.
 */
function answerOf(face: Ready): (now: number, previous: SkillState | undefined) => Answer {
  const { result, step, sentenceId } = face;
  if (result === null) throw new Error('answerOf: the card is not answered');
  if (step === 0) throw new Error('answerOf: Meet is never saved');
  const base = { heard: result.answered, step, sentenceId };
  if (result.verdict === 'helped') return (now, previous) => ({ state: gradeHelped(previous, now), attempt: { ...base, correct: false, helped: true } });
  return (now, previous) => {
    const right = result.verdict === 'right';
    const state = grade(previous, right, now);
    if (!right) state.lastWrong = result.answered;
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
    if (items.length === 0) return nothingToPractise(key, topicId, ITEMS.some((i) => mine.has(i.id)));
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
 * /exercise/sentence?skill=…&topic=… (plus `resume=1` and `go`, as the word exercises). Hear and
 * Read (skill=understand) are built; Say shows "coming next" until its task lands.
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
  if (info.id !== 'hear-sentences' && info.id !== 'read-sentences') {
    return (
      <MessageScreen
        message={{ kind: 'message', key: '', text: `${info.label}: coming next.`, hint: 'It is not in this version of dizla yet.', actions: [toActivities] }}
      />
    );
  }
  // Keyed: switching activity starts a fresh round hook.
  return <SentenceRound key={info.id} mode={info.id === 'hear-sentences' ? 'hear' : 'read'} params={params} />;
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
 * The answer is saved the moment it shows, with its step and sentence (useRound's save with
 * `stay`); Next moves on (or retries a failed save). No answer is changed afterwards (no resave).
 */
function SentenceRound({ mode, params }: { mode: Mode; params: Params }) {
  const headerHeight = useHeaderHeight();
  const info = mode === 'hear' ? HEAR : READ;
  const isPlayable = playableIn(info);
  const { session, tappedCard, cardNow, setFace, save, advance } = useRound<Face>({
    activity: info.id,
    name: info.label,
    params: { topic: params.topic, item: params.item, resume: params.resume, go: params.go },
    blankFace: PENDING,
    precheck: mode === 'hear' ? voiceCheck : undefined,
    deal: dealFor(info),
    guardOf: (f) =>
      f.kind !== 'ready' ? f.kind : `${f.step}:${f.missed}:${f.wrongPicks.length}:${f.result === null ? '' : f.result.verdict}`,
  });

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
        const sentence = pickSentence(item, step, mine, history?.lastSentence ?? null);
        if (sentence !== null && mode === 'read' && findHighlight(sentence.pt, item) === null && __DEV__) {
          console.warn(`[dizla] read-highlight: "${item.pt}" not found in "${sentence.pt}"; shown without a highlight`, { item: item.id, sentence: sentence.id });
        }
        face =
          sentence === null
            ? { kind: 'failed', text: `"${item.pt}" has no sentence in this version of dizla.` }
            : { kind: 'ready', step, sentenceId: sentence.id, played: mode === 'read', typed: '', missed: false, hint: null, wrongPicks: [], result: null };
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

  /** The card on screen with a ready face, if a tap counts now. */
  const tappedReady = () => {
    const s = tappedCard();
    return s !== null && s.face.kind === 'ready' ? { s, face: s.face } : null;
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
    setFace(t.s, { ...t.face, step: 1, played: mode === 'read' });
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
    return <DoneScreen {...session} verb="understood" extra={session.helped > 0 ? `${session.helped} with a hint` : undefined} />;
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

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={headerHeight}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {heading}
        <View testID="sentence-card" style={styles.card}>
          {face.step === 0 ? (
            <Meet sentence={sentence} highlight={found.span} hearKey={hearKey} onContinue={meetDone} />
          ) : face.result !== null ? (
            <Result mode={mode} sentence={sentence} item={item} found={found} face={face} hearKey={hearKey} problem={problem} onNext={() => void next()} />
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

function Meet({ sentence, highlight, hearKey, onContinue }: { sentence: Sentence; highlight: Span | null; hearKey: string; onContinue: () => void }) {
  return (
    <>
      <Text style={own.label}>Meet</Text>
      <SentenceCard pt={sentence.pt} showText en={sentence.en} highlight={highlight} hearKey={hearKey} autoPlay />
      <Pressable accessibilityRole="button" onPress={onContinue} style={({ pressed }) => [styles.act, pressed && styles.pressed]}>
        <Text style={styles.actText}>Continue</Text>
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
});
