import { useFocusEffect } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ITEMS } from '../content/packs';
import { attemptsSince, getStates, markMet, openLearner, saveGrade, updateGrade, type Attempt } from '../db/learner';
import { activityInfo, type Activity } from '../learn/activities';
import type { ItemStates, SkillState, Skill } from '../learn/types';
import { helpedInRound, tallyRound } from '../learn/vocab';
import { cardSkills, clearRound, loadRound, startRound, type Round } from '../state/round';
import { dbErrorText } from './errors';
import { toActivities, type Action, type Message } from './exercise';

/**
 * The round logic Vocab and Listen share (plan, "Exercise design"; Rulings 20, 26, 31): resume
 * or deal, carry on after leaving, mark a card met when first shown, save each answer at once,
 * and close the round with its numbers. Each screen supplies how it deals and what its card
 * shows (`face`, reset to `blankFace` on every new card).
 */

/**
 * Route params of an exercise. `go`: a fresh token on every explicit start (Activities, Topics,
 * Mixed, Practise, Continue: see navigation.ts startToken); not part of the session key.
 */
export type Params = { topic?: string; item?: string; resume?: string; go?: string };


export type Card<F> = {
  kind: 'card';
  /** The params this session was set up for. */
  key: string;
  round: Round;
  /** The skill each card of the round grades, parallel to round.itemIds (Ruling 34). */
  skills: Skill[];
  /** Card ids still to play, in order; the first is on screen. */
  remaining: string[];
  states: Map<string, ItemStates>;
  /** What the screen shows of the card on screen (Vocab: revealed; Listen: typed, checked). */
  face: F;
  /** Cards of a resumed round that this version lacks (from loadRound); shown on the first card only. */
  note: string | null;
  /** A failed save or markMet, shown with the card still there. */
  problem: string | null;
};

/** `helped`: cards last answered right only with the word shown (Listen, Ruling 43), not among `known`. */
export type Done = { kind: 'done'; key: string; round: Round; known: number; answered: number; helped: number };

export type Session<F> = { kind: 'loading' } | Message | Card<F> | Done;

/**
 * A tap that lands this soon after the card's buttons changed is the second half of a double tap
 * and is ignored (no false grade, no reveal).
 */
export const TAP_GUARD_MS = 400;

const ITEM_IDS = new Set(ITEMS.map((i) => i.id));

export const keyOf = (p: Params) => `${p.topic ?? ''}|${p.item ?? ''}|${p.resume ?? ''}`;

export type RoundOptions<F> = {
  activity: Activity;
  /** Its name in "There is no saved <name> round to continue." */
  name: string;
  params: Params;
  blankFace: F;
  /**
   * Run before resuming or dealing: a reason the exercise can't run now (Listen: no pt-PT voice),
   * or null. `again` starts over the same way. Must not throw.
   */
  precheck?: (key: string, again: Action) => Promise<Message | null>;
  /** A new round for the params (not yet saved), or why there is none. */
  deal: (db: SQLiteDatabase, p: Params, key: string, states: Map<string, ItemStates>, now: number) => Promise<Round | Message>;
  /** A string that changes whenever the card's buttons change (arming the double-tap guard), and only then. */
  guardOf: (face: F) => string;
};

/** What an answer saves: the skill's new state and the attempt row. `now` is the answer's time. */
export type Answer = { state: SkillState; attempt: Omit<Attempt, 'at'> };

export function useRound<F>(opts: RoundOptions<F>) {
  const { params } = opts;
  const key = keyOf(params);
  // Screens pass fresh functions each render; the callbacks below read the latest through this
  // (updated before any effect or handler runs).
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  });

  const [session, setSessionState] = useState<Session<F>>({ kind: 'loading' });
  const sessionRef = useRef<Session<F>>(session);
  const setSession = useCallback((s: Session<F>) => {
    sessionRef.current = s;
    setSessionState(s);
  }, []);
  // Held while an answer is being saved.
  const busy = useRef(false);
  // Card taps before this time (performance.now()) are ignored: see TAP_GUARD_MS.
  const tapsFrom = useRef(0);
  // markMet per card shown (`startedAt:id`): run once when first shown, awaited before grading.
  const met = useRef(new Map<string, Promise<void>>());
  // The `go` token last acted on, and whether the screen has been focused before (final review M3).
  const handledGo = useRef<string | undefined>(undefined);
  const focusedBefore = useRef(false);
  // Answers saved with `stay` (`startedAt:id`): the attempt row, its time, and the skill's state
  // before the card, so `resave` can replace that answer instead of adding one.
  const stayed = useRef(new Map<string, { attemptId: number; at: number; previous: SkillState | undefined }>());

  const card = useCallback(
    (k: string, round: Round, states: Map<string, ItemStates>, remaining: string[], note: string | null): Card<F> => ({
      kind: 'card',
      key: k,
      round,
      skills: cardSkills(round),
      remaining,
      states,
      face: optsRef.current.blankFace,
      note,
      problem: null,
    }),
    [],
  );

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
      const { activity, name, precheck, deal } = optsRef.current;
      setSession({ kind: 'loading' });
      const startNew: Action = { label: 'Start a new round', onPress: () => void begin(p, k, () => true, 'new') };
      let next: Session<F> | null = null;
      if (precheck !== undefined) {
        next = await precheck(k, { label: 'Check again', onPress: () => void begin(p, k, () => true, mode) });
      }
      if (next === null) {
        try {
          const db = await openLearner();
          if (mode === 'params' && p.resume === '1') {
            const loaded = await loadRound(db, ITEMS);
            if (loaded.resumed === null || loaded.resumed.round.activity !== activity) {
              next = {
                kind: 'message',
                key: k,
                text: `There is no saved ${name} round to continue.`,
                hint: loaded.note ?? 'It was finished, or a newer round took its place.',
                actions: p.topic ? [startNew] : [toActivities],
              };
            } else {
              const { round, remaining } = loaded.resumed;
              next = card(k, round, await getStates(db), remaining, loaded.note);
            }
          } else {
            const states = await getStates(db);
            const dealt = await deal(db, { topic: p.topic, item: p.item }, k, states, Date.now());
            if ('kind' in dealt) next = dealt;
            else {
              // Saved before the first card, replacing any saved round (Ruling 26).
              await startRound(db, dealt);
              next = card(k, dealt, states, dealt.itemIds, null);
            }
          }
        } catch (e) {
          next = { kind: 'message', key: k, text: dbErrorText(e), actions: p.resume === '1' && p.topic ? [startNew] : [], error: true };
        }
      }
      if (live()) setSession(next);
    },
    [setSession, card],
  );

  // On each visit. The screen stays mounted when left (tabs), so (Ruling 31): a round in progress
  // for these params carries on where the saved round says it is. The params are acted on afresh
  // (resume or deal) only on an explicit start: the first visit, new params, or a new `go` token.
  // Back onto a round that is finished or that another round replaced never deals (final review
  // M3): it offers Start a new round, leaving the saved round alone. A message stays as it is.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const p: Params = { topic: params.topic, item: params.item, resume: params.resume };
      const cur = sessionRef.current;
      const explicit = !focusedBefore.current || cur.kind === 'loading' || cur.key !== key || (params.go !== undefined && params.go !== handledGo.current);
      focusedBefore.current = true;
      handledGo.current = params.go;
      const offerNew = (hint: string) =>
        setSession({
          kind: 'message',
          key,
          text: `There is no ${optsRef.current.name} round in progress here.`,
          hint,
          actions: [{ label: 'Start a new round', onPress: () => void begin(p, key, () => true, 'new') }],
        });
      (async () => {
        if (cur.kind === 'card' && cur.key === key) {
          try {
            const loaded = await loadRound(await openLearner(), ITEMS);
            const saved = loaded.resumed;
            if (saved !== null && saved.round.activity === optsRef.current.activity && saved.round.startedAt === cur.round.startedAt) {
              if (live && saved.remaining.join() !== cur.remaining.join()) {
                setSession({ ...cur, remaining: saved.remaining, face: optsRef.current.blankFace });
              }
              return;
            }
          } catch (e) {
            if (live) setSession({ ...cur, problem: dbErrorText(e) });
            return;
          }
          if (!explicit) {
            if (live) offerNew('A newer round took its place, and it is kept.');
            return;
          }
        }
        if (!explicit) {
          if (live && cur.kind === 'done') offerNew('That round is finished.');
          return;
        }
        await begin(p, key, () => live);
      })();
      return () => {
        live = false;
      };
    }, [key, params.topic, params.item, params.resume, params.go, begin, setSession]),
  );

  const current = session.kind === 'card' ? session.remaining[0] : null;
  const startedAt = session.kind === 'card' ? session.round.startedAt : null;
  const guard = session.kind === 'card' ? opts.guardOf(session.face) : '';

  // A new card, or the card's buttons changed under the finger.
  useEffect(() => {
    tapsFrom.current = performance.now() + TAP_GUARD_MS;
  }, [current, startedAt, guard]);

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

  /** Whether a card tap counts: not while saving, nor as the second half of a double tap. */
  const tapAllowed = useCallback(() => !busy.current && performance.now() >= tapsFrom.current, []);

  /** The card on screen, if a tap on it counts now. */
  const tappedCard = useCallback((): Card<F> | null => {
    const s = sessionRef.current;
    return tapAllowed() && s.kind === 'card' ? s : null;
  }, [tapAllowed]);

  /** The card on screen, for input that isn't a tap (typing): no double-tap guard. */
  const cardNow = useCallback((): Card<F> | null => {
    const s = sessionRef.current;
    return s.kind === 'card' ? s : null;
  }, []);

  /** Changes what the card on screen shows. */
  const setFace = useCallback(
    (s: Card<F>, face: F) => {
      setSession({ ...s, face });
    },
    [setSession],
  );

  /**
   * After the card on screen is saved (`s.states` already updated): the next card, or the round's
   * end with its numbers. `db` is the learner database if already open.
   */
  const moveOn = useCallback(
    async (s: Card<F>, db: SQLiteDatabase | null) => {
      const remaining = s.remaining.slice(1);
      if (remaining.length > 0) {
        setSession({ ...s, remaining, face: optsRef.current.blankFace, note: null, problem: null });
        return;
      }
      try {
        const learner = db ?? (await openLearner());
        // Each card counts by answers in its own skill (Ruling 34); in a sentence round, only by
        // answers with a ladder step (P22: a Say credit, step NULL, is no answer to a card).
        const skillOf = new Map(s.round.itemIds.map((cardId, i) => [cardId, s.skills[i]]));
        const info = activityInfo(s.round.activity);
        const stepped = info.sentenceSkill !== undefined;
        const answers = (await attemptsSince(learner, info.skills, s.round.itemIds, s.round.startedAt, { stepped })).filter(
          (a) => skillOf.get(a.itemId) === a.skill,
        );
        const { known, answered } = tallyRound(s.round.itemIds, answers);
        const helped = helpedInRound(s.round.itemIds, answers);
        await clearRound(learner);
        setSession({ kind: 'done', key: s.key, round: s.round, known, answered, helped });
      } catch (e) {
        setSession({
          kind: 'message',
          key: s.key,
          text: `Your answers are saved, but the round couldn't be closed: ${dbErrorText(e)}`,
          actions: [toActivities],
          error: true,
        });
      }
    },
    [setSession],
  );

  /**
   * Saves the answer to the card on screen (attempt + new state, at once, so the round can be
   * resumed from any card), then moves to the next card or closes the round. The card is in Mine
   * before it is graded; a failure leaves the card on screen with the problem shown.
   * `answer(now, previous)` gives what to save, from the time and the card skill's state.
   * `then.stay` (Speak, Ruling 44): once saved, keep the card on screen showing this face instead
   * of moving on; `advance` moves on later without saving again.
   */
  const save = useCallback(
    async (s: Card<F>, answer: (now: number, previous: SkillState | undefined) => Answer, then?: { stay: F }) => {
      if (busy.current) return;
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
        const previous = s.states.get(id)?.[skill];
        const { state, attempt } = answer(now, previous);
        let db: SQLiteDatabase;
        let attemptId: number;
        try {
          db = await openLearner();
          attemptId = await saveGrade(db, id, skill, state, { ...attempt, at: now });
        } catch (e) {
          setSession({ ...s, problem: `Couldn't save your answer: ${dbErrorText(e)}` });
          return;
        }
        const states = new Map(s.states).set(id, { ...s.states.get(id), [skill]: state });
        if (then !== undefined) {
          stayed.current.set(mark, { attemptId, at: now, previous });
          setSession({ ...s, states, face: then.stay, problem: null });
          return;
        }
        await moveOn({ ...s, states }, db);
      } finally {
        busy.current = false;
      }
    },
    [ensureMet, setSession, moveOn],
  );

  /**
   * Replaces the answer saved with `save(…, { stay })` for the card on screen (Listen's flip): the
   * same attempt row is updated, never a second added, and the state is recomputed by `answer`
   * from the skill's state before the card, at the first save's time. Then shows `then.stay`.
   * A failure leaves the saved answer and the face as they were, with the problem shown.
   */
  const resave = useCallback(
    async (s: Card<F>, answer: (now: number, previous: SkillState | undefined) => Answer, then: { stay: F }) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const id = s.remaining[0];
        const skill = s.skills[s.round.itemIds.indexOf(id)];
        const first = stayed.current.get(`${s.round.startedAt}:${id}`);
        if (first === undefined) {
          setSession({ ...s, problem: `Couldn't change your answer: it was not saved yet (${id}). Tap Next to save it.` });
          return;
        }
        const { state, attempt } = answer(first.at, first.previous);
        try {
          await updateGrade(await openLearner(), first.attemptId, id, skill, state, { ...attempt, at: first.at });
        } catch (e) {
          setSession({ ...s, problem: `Couldn't change your answer: ${dbErrorText(e)}` });
          return;
        }
        const states = new Map(s.states).set(id, { ...s.states.get(id), [skill]: state });
        setSession({ ...s, states, face: then.stay, problem: null });
      } finally {
        busy.current = false;
      }
    },
    [setSession],
  );

  /**
   * Records a skill state saved outside `save` (Say's credit miss for another item, design call 1)
   * in the session's states, so a later card of that item is graded from it, not from the state
   * before. Call it with no save in flight (a save in flight would set the states it started from).
   * A resumed round reads states from the database, so it sees the saved state anyway.
   */
  const patchState = useCallback(
    (itemId: string, skill: Skill, state: SkillState) => {
      const s = sessionRef.current;
      if (s.kind !== 'card') return;
      setSession({ ...s, states: new Map(s.states).set(itemId, { ...s.states.get(itemId), [skill]: state }) });
    },
    [setSession],
  );

  /** Moves on from a card already saved with `save(…, { stay })`, saving nothing. */
  const advance = useCallback(
    async (s: Card<F>) => {
      if (busy.current) return;
      busy.current = true;
      try {
        await moveOn(s, null);
      } finally {
        busy.current = false;
      }
    },
    [moveOn],
  );

  return { session, tappedCard, cardNow, setFace, save, resave, advance, patchState };
}

/** Whether this version has a card with this id (for CardHeading). */
export const isKnownCard = (id: string) => ITEM_IDS.has(id);
