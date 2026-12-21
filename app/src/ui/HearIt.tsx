import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { NoVoiceError, openInstallVoice, say } from '../voice/voice';

type State = { kind: 'idle' } | { kind: 'speaking' } | { kind: 'noVoice' } | { kind: 'error'; message: string };

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * ▶︎ Hear it: speaks `text` with the offline pt-PT voice. With no such voice it says so and offers
 * the engine's install screen; any other failure is shown with its reason. Never silent.
 */
export function HearIt({ text }: { text: string }) {
  const [state, setState] = useState<State>({ kind: 'idle' });

  const play = async () => {
    setState({ kind: 'speaking' });
    try {
      await say(text);
      setState({ kind: 'idle' });
    } catch (e) {
      setState(e instanceof NoVoiceError ? { kind: 'noVoice' } : { kind: 'error', message: `Couldn't play it: ${message(e)}` });
    }
  };

  const install = async () => {
    try {
      await openInstallVoice();
    } catch (e) {
      setState({ kind: 'error', message: `Couldn't open the voice settings: ${message(e)}` });
    }
  };

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        disabled={state.kind === 'speaking'}
        onPress={play}
        style={({ pressed }) => [styles.act, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>▶︎ Hear it</Text>
      </Pressable>
      {state.kind === 'noVoice' && (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>No pt-PT voice installed</Text>
          <Text style={styles.muted}>Install the Portuguese (Portugal) voice, then tap ▶︎ again.</Text>
          <Pressable accessibilityRole="button" onPress={install} style={styles.install}>
            <Text style={styles.installText}>Install voice</Text>
          </Pressable>
        </View>
      )}
      {state.kind === 'error' && <Text style={styles.error}>{state.message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginTop: 14 },
  pressed: { backgroundColor: '#f3faf6' },
  actText: { fontSize: 16 },
  notice: { marginTop: 8, padding: 12, borderRadius: 12, backgroundColor: '#fff6e5' },
  noticeText: { fontSize: 15, fontWeight: '600', color: '#7a4b00' },
  muted: { color: '#777', fontSize: 13, marginTop: 2 },
  install: { alignSelf: 'flex-start', marginTop: 8, borderWidth: 1, borderColor: '#0a5', borderRadius: 14, paddingVertical: 6, paddingHorizontal: 12 },
  installText: { color: '#0a5', fontWeight: '600' },
  error: { marginTop: 8, color: '#b00020', fontSize: 14 },
});
