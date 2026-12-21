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
 * so a screen can tell the learner has heard it (Listen, Ruling 41).
 */
export function HearIt({ text, autoPlay = false, onPlayed }: { text: string; autoPlay?: boolean; onPlayed?: () => void }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  // Guards a double tap before the disabled state renders.
  const busy = useRef(false);
  // The latest onPlayed, for a play that started before a re-render.
  const onPlayedRef = useRef(onPlayed);
  onPlayedRef.current = onPlayed;

  useFocusEffect(
    useCallback(
      () => () => {
        if (!busy.current) return;
        stopSpeech().catch((e: unknown) => console.warn(`[dizla] stopping speech on leaving the screen failed: ${message(e)}`));
      },
      [],
    ),
  );

  const play = async () => {
    if (busy.current) return;
    busy.current = true;
    setState({ kind: 'speaking' });
    try {
      const { interrupted } = await say(text);
      setState({ kind: 'idle' });
      if (!interrupted) onPlayedRef.current?.();
    } catch (e) {
      setState(e instanceof NoVoiceError ? { kind: 'noVoice' } : { kind: 'error', message: `Couldn't play it: ${message(e)}` });
    } finally {
      busy.current = false;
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
        accessibilityLabel="Hear it"
        accessibilityState={{ disabled: state.kind === 'speaking', busy: state.kind === 'speaking' }}
        disabled={state.kind === 'speaking'}
        // play() handles every outcome itself; the press doesn't wait for the speech to end.
        onPress={() => void play()}
        style={({ pressed }) => [styles.act, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>▶︎ Hear it</Text>
      </Pressable>
      {state.kind === 'noVoice' && <NoVoice detail="Install the Portuguese (Portugal) voice, then tap ▶︎ again." />}
      {state.kind === 'error' && <Text style={styles.error}>{state.message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginTop: 14 },
  pressed: { backgroundColor: '#f3faf6' },
  actText: { fontSize: 16 },
  error: { marginTop: 8, color: '#b00020', fontSize: 14 },
});
