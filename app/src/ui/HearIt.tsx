import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { NoVoiceError, say, stopSpeech } from '../voice/voice';
import { NoVoice } from './NoVoice';

type State = { kind: 'idle' } | { kind: 'speaking' } | { kind: 'noVoice' } | { kind: 'error'; message: string };

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * ▶︎ Hear it: speaks `text` with the offline pt-PT voice. With no such voice it says so and offers
 * the engine's install screen; any other failure is shown with its reason. Never silent.
 * Leaving the screen (blur or unmount) stops speech it started. Give it `key={item id}` so its
 * state never carries over from one word to another.
 * `autoPlay`: speak once as soon as it appears (Vocab's EN→PT Show, each Listen card), with the same notices.
 * `onPlayed`: called each time the speech plays to the end (not when cut off, nor on a failure),
 * so a screen can tell the learner has heard it (Listen, Ruling 41). It runs after the speech has
 * settled: an error it throws is the screen's, logged with console.error, not shown as "Couldn't play it".
 * `onSpeakingChange`: true when speech starts, false when it ends however it ends.
 * `disabled`: ▶︎ is off and plays nothing (Speak, while the mic is on: it would hear the phone).
 * `rate`: the speech rate (say's default when absent). Below 1 it is the slow ▶︎, labelled
 * "Hear it slowly" ("▶︎ Slowly") so it can sit beside the normal one.
 */
export function HearIt({
  text,
  autoPlay = false,
  onPlayed,
  onSpeakingChange,
  disabled = false,
  rate,
}: {
  text: string;
  autoPlay?: boolean;
  onPlayed?: () => void;
  onSpeakingChange?: (speaking: boolean) => void;
  disabled?: boolean;
  rate?: number;
}) {
  const slow = rate !== undefined && rate < 1;
  const [state, setState] = useState<State>({ kind: 'idle' });
  // Guards a double tap before the disabled state renders.
  const busy = useRef(false);
  // The latest onPlayed, for a play that started before a re-render.
  const onPlayedRef = useRef(onPlayed);
  onPlayedRef.current = onPlayed;
  const onSpeakingRef = useRef(onSpeakingChange);
  onSpeakingRef.current = onSpeakingChange;

  useFocusEffect(
    useCallback(
      () => () => {
        if (!busy.current) return;
        stopSpeech().catch((e: unknown) => console.warn(`[dizla] stopping speech on leaving the screen failed: ${message(e)}`));
      },
      [],
    ),
  );

  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const play = async () => {
    if (busy.current || disabledRef.current) return;
    busy.current = true;
    setState({ kind: 'speaking' });
    onSpeakingRef.current?.(true);
    let playedThrough = false;
    try {
      const { interrupted } = await say(text, rate);
      setState({ kind: 'idle' });
      playedThrough = !interrupted;
    } catch (e) {
      setState(e instanceof NoVoiceError ? { kind: 'noVoice' } : { kind: 'error', message: `Couldn't play it: ${message(e)}` });
    } finally {
      busy.current = false;
      onSpeakingRef.current?.(false);
    }
    // After the speech has settled, outside its try: a throw here is a bug in the screen, logged
    // as one (console.error: LogBox in development), never shown as a speech failure.
    if (playedThrough) {
      try {
        onPlayedRef.current?.();
      } catch (e) {
        console.error(`[dizla] HearIt's onPlayed failed: ${message(e)}`);
      }
    }
  };

  // Once per mount (a new text gets a new HearIt via key). The ref keeps StrictMode's mount ->
  // cleanup -> mount from speaking twice; the cleanup leaves it set and play() unblocked, so ▶︎
  // replays as normal, and leaving the screen still stops speech (the focus effect above).
  const autoPlayed = useRef(false);
  useEffect(() => {
    if (!autoPlay || autoPlayed.current) return;
    autoPlayed.current = true;
    void play();
  }, []);

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={slow ? 'Hear it slowly' : 'Hear it'}
        accessibilityState={{ disabled: disabled || state.kind === 'speaking', busy: state.kind === 'speaking' }}
        disabled={disabled || state.kind === 'speaking'}
        // play() handles every outcome itself; the press doesn't wait for the speech to end.
        onPress={() => void play()}
        style={({ pressed }) => [styles.act, disabled && styles.off, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>{slow ? '▶︎ Slowly' : '▶︎ Hear it'}</Text>
      </Pressable>
      {state.kind === 'noVoice' && <NoVoice detail="Install the Portuguese (Portugal) voice, then tap ▶︎ again." />}
      {state.kind === 'error' && <Text style={styles.error}>{state.message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginTop: 14 },
  pressed: { backgroundColor: '#f3faf6' },
  off: { opacity: 0.4 },
  actText: { fontSize: 16 },
  error: { marginTop: 8, color: '#b00020', fontSize: 14 },
});
