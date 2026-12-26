import { setAudioModeAsync, useAudioStream } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { deleteTake, takeFile } from '../hearing/takeFile';

/** Where the hold-to-talk take is: none, the mic starting, recording, or the take being scored. */
export type Phase = 'idle' | 'starting' | 'recording' | 'scoring';

/** A stopped recording, still on disk while it is scored. */
export type Take = { uri: string; durationMs: number };

/** What scoring a take came to: the scorer's value, or why it failed; `problem`: the take couldn't be stopped or deleted. */
export type Scored<T> = { outcome: { ok: true; value: T } | { ok: false; error: string }; problem: string | null };

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * The hold-to-talk take Speak and Say sentences share (moved out of Speak unchanged): one take at
 * a time, recorded to takeFile() from the 16 kHz mono stream.
 * - `start()`: on press. Resolves null once recording (or once the take was abandoned meanwhile),
 *   or the text to show when it couldn't record (the take is discarded first).
 * - `stop(score)`: on release. Stops the recording and calls `score` with it, then, whatever
 *   happened, stops the mic and deletes the file, and goes back to idle. Released while the mic is
 *   still starting: waits for it, then stops. Resolves null when there was nothing to stop or the
 *   take was abandoned (leaving the screen, the app going to the background) before it ended; an
 *   abandoned take's result is dropped, so nothing is graded after leaving.
 * - `abandon(why)`: ends a take in progress without scoring it (also run on blur and on the app
 *   going to the background, with `where` in the warning).
 * - `phaseNow()`: the phase as of now, for tap handlers (state lags a render).
 * Audio is never kept: the file is deleted after every take, scored or not.
 */
export function useTake(where: string) {
  const { stream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16' });
  const [phase, setPhaseState] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);
  // Bumped by every take and by leaving: a take whose number is stale was abandoned.
  const takeNo = useRef(0);
  /** Released while the mic was starting: the stop to run once it is recording. */
  const pendingStop = useRef<(() => void) | null>(null);
  /** Runs (once) the stop waiting for the mic to start, if any. */
  const runPending = useCallback(() => {
    const pending = pendingStop.current;
    pendingStop.current = null;
    pending?.();
  }, []);
  const streamRef = useRef(stream);
  useLayoutEffect(() => {
    streamRef.current = stream;
  });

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
   * deleted now. Being scored: stop() still deletes it, but its result is dropped (the stale
   * take number), so nothing is graded after leaving.
   */
  const abandon = useCallback(
    (why: string) => {
      const p = phaseRef.current;
      if (p === 'idle') return;
      takeNo.current += 1;
      if (p === 'scoring') return; // stop() owns the file and the phase until it ends
      const problem = discard();
      if (problem !== null) console.warn(`[dizla] ending a take on ${why}: ${problem}`);
      setPhase('idle');
      runPending();
    },
    [discard, setPhase, runPending],
  );

  // Leaving the screen (blur or unmount) ends a take in progress without scoring it.
  useFocusEffect(
    useCallback(() => {
      return () => abandon(`leaving ${where}`);
    }, [abandon, where]),
  );

  // The app going to the background (or inactive) ends a take in progress the same way.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') abandon('the app going to the background');
    });
    return () => sub.remove();
  }, [abandon]);

  /** Stops take `t` and scores it; see stop(). */
  const finish = useCallback(
    async <T>(t: number, score: (take: Take) => Promise<T>): Promise<Scored<T> | null> => {
      setPhase('scoring');
      let outcome: Scored<T>['outcome'] | null = null;
      try {
        const rec = await streamRef.current.stopFileRecordingAsync();
        streamRef.current.stop();
        if (takeNo.current === t) outcome = { ok: true, value: await score({ uri: rec.uri, durationMs: rec.duration * 1000 }) };
      } catch (e) {
        outcome = { ok: false, error: `Couldn't score your take: ${messageOf(e)}` };
      }
      // Whatever happened, the recording goes (every error above is caught, so this always runs).
      const problem = discard();
      // finish() owns the phase from 'scoring' until here, abandoned or not.
      setPhase('idle');
      if (takeNo.current !== t) {
        if (problem !== null) console.warn(`[dizla] ending an abandoned take: ${problem}`);
        return null;
      }
      return outcome === null ? null : { outcome, problem };
    },
    [discard, setPhase],
  );

  const start = useCallback(async (): Promise<string | null> => {
    if (phaseRef.current !== 'idle') return null;
    takeNo.current += 1;
    const t = takeNo.current;
    pendingStop.current = null;
    setPhase('starting');
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      deleteTake();
      await streamRef.current.start();
      await streamRef.current.startFileRecordingAsync({ uri: takeFile().uri, format: 'wav' });
    } catch (e) {
      const problem = discard();
      if (takeNo.current !== t) return null;
      setPhase('idle');
      runPending();
      return `Couldn't record: ${messageOf(e)}${problem !== null ? ` ${problem}` : ''}`;
    }
    if (takeNo.current !== t) {
      // Left the screen while the mic was starting.
      const problem = discard();
      if (problem !== null) console.warn(`[dizla] ending a take on leaving ${where}: ${problem}`);
      return null;
    }
    setPhase('recording');
    runPending();
    return null;
  }, [discard, setPhase, where, runPending]);

  const stop = useCallback(
    <T>(score: (take: Take) => Promise<T>): Promise<Scored<T> | null> => {
      const p = phaseRef.current;
      if (p === 'recording') return finish(takeNo.current, score);
      if (p !== 'starting') return Promise.resolve(null);
      const t = takeNo.current;
      return new Promise((resolve) => {
        pendingStop.current = () => {
          if (takeNo.current !== t || phaseRef.current !== 'recording') resolve(null);
          else void finish(t, score).then(resolve);
        };
      });
    },
    [finish],
  );

  const phaseNow = useCallback(() => phaseRef.current, []);

  return { phase, phaseNow, start, stop, abandon };
}
