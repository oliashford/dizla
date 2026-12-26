import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState, Linking, ScrollView, Text } from 'react-native';

import { ActionButtons, exerciseStyles as styles, type Action } from './exercise';

// The mic permission gate Speak and Say sentences share (moved out of Speak unchanged). Nothing
// is dealt (and no saved round replaced) until it passes.

export type Mic = { kind: 'checking' } | { kind: 'granted' } | { kind: 'denied'; canAskAgain: boolean } | { kind: 'error'; message: string };

const CHECKING: Mic = { kind: 'checking' };
const GRANTED: Mic = { kind: 'granted' };

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Mic permission: asked for when the screen first opens, then re-read (never re-asked) on every
 * return to the screen or to the app, so turning it on in Settings is picked up.
 */
export function useMicPermission() {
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

/** Why the mic is needed and how to allow it. `name`: the screen's name ("Speak"). */
export function MicScreen({ mic, ask, name }: { mic: Exclude<Mic, { kind: 'granted' } | { kind: 'checking' }>; ask: () => Promise<void>; name: string }) {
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
        {`${name} needs the microphone to hear you say the Portuguese, and dizla isn't allowed to use it.`}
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
