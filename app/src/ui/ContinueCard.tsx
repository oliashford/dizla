import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { TOPICS } from '../content/packs';
import { activityInfo, topicLabel } from '../learn/activities';
import type { ResumedRound } from '../state/round';

/**
 * The saved round: its activity, its topic and the cards left. Opens the exercise with
 * `resume=1`, so the exercise (Task 8+) resumes the saved round instead of dealing a new one.
 * `prefix`: Activities writes "Continue · " into the card; Home has a "Continue" label above it.
 */
export function ContinueCard({ resumed, prefix = false }: { resumed: ResumedRound; prefix?: boolean }) {
  const { round, remaining } = resumed;
  const what = `${activityInfo(round.activity).label} · ${topicLabel(round.topicId, TOPICS)}`;
  const left = `${remaining.length} left`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Continue ${what}, ${left}`}
      onPress={() => router.navigate({ pathname: `/exercise/${round.activity}`, params: { topic: round.topicId, resume: '1' } })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <Text style={styles.what}>{prefix ? `Continue · ${what}` : what}</Text>
      <Text style={styles.muted}>{left}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginVertical: 8 },
  pressed: { backgroundColor: '#f3faf6' },
  what: { fontSize: 16, fontWeight: '600', color: '#111' },
  muted: { color: '#777', fontSize: 13, marginTop: 2 },
});
