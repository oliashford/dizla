import { useNavigation } from 'expo-router';
import { useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  backupSummary,
  discardBackup,
  exportLearner,
  pickBackup,
  restoreBackup,
  RestoreError,
  shareSafetyCopy,
  type PickedBackup,
} from '../src/data/backup';

type Status =
  | { kind: 'idle' }
  | { kind: 'busy'; what: string }
  | { kind: 'done'; message: string }
  | { kind: 'error'; message: string };

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Back up my progress (reached from Home). Your learning record lives only on this phone, so:
 * save a copy (share sheet), or restore one, which replaces what's here after an explicit confirm.
 */
export default function Backup() {
  const navigation = useNavigation();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [shareError, setShareError] = useState<string | null>(null);
  // The last restore's safety copy: offered until a later restore makes a new one (a later failed
  // or cancelled pick doesn't hide it).
  const [safetyCopy, setSafetyCopy] = useState<string | null>(null);

  useLayoutEffect(() => navigation.setOptions({ title: 'Back up my progress' }), [navigation]);

  const save = async () => {
    setStatus({ kind: 'busy', what: 'Preparing a copy…' });
    try {
      await exportLearner();
      setStatus({ kind: 'idle' });
    } catch (e) {
      setStatus({ kind: 'error', message: `Couldn't save a copy: ${errorText(e)}` });
    }
  };

  const restore = async (picked: PickedBackup) => {
    setStatus({ kind: 'busy', what: 'Restoring…' });
    try {
      const result = await restoreBackup(picked);
      setSafetyCopy(result.safetyCopy);
      setStatus({
        kind: 'done',
        message: `Restored from "${picked.name}". Your progress from before is kept on this phone as "${result.safetyCopy}".`,
      });
    } catch (e) {
      if (e instanceof RestoreError && e.safetyCopy !== null) setSafetyCopy(e.safetyCopy);
      setStatus({ kind: 'error', message: `Couldn't restore: ${errorText(e)}` });
    }
  };

  const discard = async (picked: PickedBackup) => {
    setStatus({ kind: 'idle' });
    try {
      await discardBackup(picked);
    } catch (e) {
      console.warn(`[dizla] discarding the picked backup failed: ${errorText(e)}`);
    }
  };

  const pick = async () => {
    setShareError(null);
    setStatus({ kind: 'busy', what: 'Checking the copy…' });
    let picked: PickedBackup | null;
    try {
      picked = await pickBackup();
    } catch (e) {
      setStatus({ kind: 'error', message: `${errorText(e)} Your progress on this phone is unchanged.` });
      return;
    }
    if (picked === null) {
      setStatus({ kind: 'idle' });
      return;
    }
    const chosen = picked;
    Alert.alert(
      'Replace your progress?',
      `This replaces all the learning data on this phone with the copy "${chosen.name}". A safety copy of what is on this phone now is kept first.\n\nThe copy holds: ${backupSummary(chosen)}.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => void discard(chosen) },
        { text: 'Replace', style: 'destructive', onPress: () => void restore(chosen) },
      ],
      { cancelable: true, onDismiss: () => void discard(chosen) },
    );
  };

  const saveSafetyCopy = async (name: string) => {
    setShareError(null);
    try {
      await shareSafetyCopy(name);
    } catch (e) {
      setShareError(`Couldn't save the copy from before: ${errorText(e)}`);
    }
  };

  const busy = status.kind === 'busy';

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.body}>
        Your progress is kept only on this phone. Save a copy somewhere safe, such as Drive or an email to yourself, so a
        reinstall or a new phone doesn't lose it.
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void save()}
        style={({ pressed }) => [styles.act, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>Save a copy</Text>
      </Pressable>

      <Text style={[styles.body, styles.section]}>
        Restoring a copy replaces the progress on this phone with the copy's. You'll be asked first.
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void pick()}
        style={({ pressed }) => [styles.act, pressed && styles.pressed]}
      >
        <Text style={styles.actText}>Restore from a copy</Text>
      </Pressable>

      {status.kind === 'busy' && (
        <View style={styles.row}>
          <ActivityIndicator />
          <Text style={styles.muted}>{status.what}</Text>
        </View>
      )}
      {status.kind === 'done' && <Text style={styles.done}>{status.message}</Text>}
      {status.kind === 'error' && <Text style={styles.error}>{status.message}</Text>}
      {safetyCopy !== null && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void saveSafetyCopy(safetyCopy)}
          style={({ pressed }) => [styles.act, pressed && styles.pressed]}
        >
          <Text style={styles.actText}>Save the copy from before</Text>
        </Pressable>
      )}
      {shareError !== null && <Text style={styles.error}>{shareError}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 16 },
  body: { fontSize: 15, color: '#333', lineHeight: 21 },
  section: { marginTop: 22 },
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginTop: 10 },
  pressed: { backgroundColor: '#f3faf6' },
  actText: { fontSize: 16, color: '#111' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16 },
  muted: { color: '#777', fontSize: 13 },
  done: { color: '#0a5', fontSize: 15, marginTop: 16 },
  error: { color: '#b00020', fontSize: 15, marginTop: 16 },
});
