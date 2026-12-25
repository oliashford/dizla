import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ITEMS, resolveTopicId, TOPICS } from '../content/packs';
import { openLearner } from '../db/learner';
import { activityInfo, topicLabel } from '../learn/activities';
import { clearRound, loadRound, type LoadedRound, type ResumedRound } from '../state/round';
import { dbErrorText } from './errors';
import { startToken } from '../navigation';

/**
 * The saved round: its activity, its topic and progress as the prototype shows it, "8 of 10"
 * (cards answered of the round's cards). Opens the exercise with `resume=1`, so the exercise
 * (Task 8+) resumes the saved round instead of dealing a new one. A round saved under an old
 * topic id (restaurant, football...) is shown and reopened as its new topic (resolveTopicId).
 * `prefix`: Activities writes "Continue · " into the card; Home has a "Continue" label above it.
 */
export function ContinueCard({ resumed, prefix = false }: { resumed: ResumedRound; prefix?: boolean }) {
  const { round, answered, total } = resumed;
  const topicId = resolveTopicId(round.topicId);
  const what = `${activityInfo(round.activity).label} · ${topicLabel(topicId, TOPICS)}`;
  const progress = `${answered} of ${total}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Continue ${what}, ${progress}`}
      onPress={() => router.navigate({ pathname: `/exercise/${round.activity}`, params: { topic: topicId, resume: '1', go: startToken() } })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <Text style={styles.what}>{prefix ? `Continue · ${what}` : what}</Text>
      <Text style={styles.muted}>{progress}</Text>
    </Pressable>
  );
}

/**
 * 'unavailable': learner.db didn't open. The slot shows nothing then: its screen opens the db for
 * its own content and shows that error once (a Discard button would be no help).
 */
export type SavedRoundState =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; loaded: LoadedRound }
  | { kind: 'error'; message: string };

/**
 * The saved round, reloaded on every visit (an exercise may have moved it on), and a way to discard it.
 * Host screens must show their own learner.db open error: this hook leaves it to them ('unavailable').
 */
export function useSavedRound(): { state: SavedRoundState; discard: () => Promise<void> } {
  const [state, setState] = useState<SavedRoundState>({ kind: 'loading' });

  const load = useCallback(async (live: () => boolean) => {
    let db;
    try {
      db = await openLearner();
    } catch {
      // Not swallowed: every host screen (Home, Activities) opens learner.db for its own content
      // and shows this same error there; the slot stays empty rather than repeat it.
      if (live()) setState({ kind: 'unavailable' });
      return;
    }
    try {
      const loaded = await loadRound(db, ITEMS);
      if (live()) setState({ kind: 'ready', loaded });
    } catch (e) {
      if (live()) setState({ kind: 'error', message: dbErrorText(e) });
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      void load(() => live);
      return () => {
        live = false;
      };
    }, [load]),
  );

  const discard = useCallback(async () => {
    try {
      await clearRound(await openLearner());
    } catch (e) {
      setState({ kind: 'error', message: dbErrorText(e) });
      return;
    }
    await load(() => true);
  }, [load]);

  return { state, discard };
}

/**
 * Where Continue goes on Home and Activities: the card, a note when cards were skipped or the
 * round was dropped, and, for a saved round that can't be read, the error with "Discard saved
 * round" (so the rest of the screen still works). `empty`: text when there's nothing to continue.
 */
export function ContinueSlot({
  state,
  onDiscard,
  prefix = false,
  empty,
}: {
  state: SavedRoundState;
  onDiscard: () => void;
  prefix?: boolean;
  empty?: string;
}) {
  if (state.kind === 'loading' || state.kind === 'unavailable') return null;
  if (state.kind === 'error') {
    return (
      <View style={styles.problem}>
        <Text style={styles.error}>{state.message}</Text>
        <Pressable accessibilityRole="button" onPress={onDiscard} style={({ pressed }) => [styles.discard, pressed && styles.pressed]}>
          <Text style={styles.discardText}>Discard saved round</Text>
        </Pressable>
      </View>
    );
  }
  const { resumed, note } = state.loaded;
  return (
    <>
      {note !== null && <Text style={styles.error}>{note}</Text>}
      {resumed !== null ? (
        <ContinueCard resumed={resumed} prefix={prefix} />
      ) : (
        empty !== undefined && <Text style={styles.nothing}>{empty}</Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginVertical: 8 },
  pressed: { backgroundColor: '#f3faf6' },
  what: { fontSize: 16, fontWeight: '600', color: '#111' },
  muted: { color: '#777', fontSize: 13, marginTop: 2 },
  nothing: { color: '#555', fontSize: 15, marginVertical: 10 },
  problem: { marginVertical: 8 },
  error: { color: '#b00020', fontSize: 14, marginVertical: 4 },
  discard: { alignSelf: 'flex-start', borderWidth: 1, borderColor: '#ddd', borderRadius: 10, paddingVertical: 6, paddingHorizontal: 10, marginTop: 6 },
  discardText: { fontSize: 14, color: '#111' },
});
