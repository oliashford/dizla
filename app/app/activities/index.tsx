import { router, useFocusEffect } from 'expo-router';
import { Fragment, useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TOPICS } from '../../src/content/packs';
import { openLearner } from '../../src/db/learner';
import { ACTIVITY_SECTIONS, activityHref } from '../../src/learn/activities';
import { getCurrentTopic, setCurrentTopic } from '../../src/state/currentTopic';
import { Chip } from '../../src/ui/Chip';
import { ContinueSlot, useSavedRound } from '../../src/ui/ContinueCard';
import { dbErrorText } from '../../src/ui/errors';
import { startToken } from '../../src/navigation';

type Data = { kind: 'loading' } | { kind: 'ready'; topic: string } | { kind: 'error'; message: string };

const TOPIC_CHIPS = [...TOPICS, { id: 'mixed', name: 'Mixed' }];

/**
 * Activities: Continue (if a round is saved), the topic chips plus Mixed (the app-wide current
 * topic), then the Sentences activities above the Words ones, each opening that exercise for the
 * current topic.
 */
export default function Activities() {
  const [data, setData] = useState<Data>({ kind: 'loading' });
  const [saveError, setSaveError] = useState<string | null>(null);
  // Loaded on its own: an unreadable saved round must not hide the chips and rows. If learner.db
  // fails to open, the slot stays empty: this screen shows that error from its own load.
  const saved = useSavedRound();

  // Reload on every visit: Topics may have changed the current topic.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      (async () => {
        try {
          const topic = await getCurrentTopic(await openLearner());
          if (live) setData({ kind: 'ready', topic });
        } catch (e) {
          if (live) setData({ kind: 'error', message: dbErrorText(e) });
        }
      })();
      return () => {
        live = false;
      };
    }, []),
  );

  const pick = async (topic: string) => {
    setData((d) => (d.kind === 'ready' ? { ...d, topic } : d));
    try {
      await setCurrentTopic(await openLearner(), topic);
      setSaveError(null);
    } catch (e) {
      setSaveError(dbErrorText(e));
    }
  };

  const slot = <ContinueSlot state={saved.state} onDiscard={() => void saved.discard()} prefix />;

  if (data.kind !== 'ready') {
    return (
      <View style={[styles.screen, styles.content]}>
        {slot}
        {data.kind === 'error' && <Text style={styles.error}>{data.message}</Text>}
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {slot}

      <Text style={[styles.muted, styles.heading]}>Topic</Text>
      <View style={styles.chips}>
        {TOPIC_CHIPS.map((t) => (
          <Chip
            key={t.id}
            label={t.name}
            accessibilityLabel={`Topic: ${t.name}`}
            on={data.topic === t.id}
            onPress={() => void pick(t.id)}
          />
        ))}
      </View>
      {saveError !== null && <Text style={styles.error}>{saveError}</Text>}

      {ACTIVITY_SECTIONS.map((section) => (
        <Fragment key={section.title}>
          <Text style={[styles.muted, styles.heading]}>{section.title}</Text>
          {section.activities.map((act) => (
            <Pressable
              key={act.id}
              accessibilityRole="button"
              onPress={() => router.navigate(activityHref(act.id, { topic: data.topic, go: startToken() }))}
              style={({ pressed }) => [styles.act, pressed && styles.pressed]}
            >
              <Text style={styles.actLabel}>{act.label}</Text>
              <Text style={styles.muted}>{act.blurb}</Text>
            </Pressable>
          ))}
        </Fragment>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 14 },
  muted: { color: '#777', fontSize: 13 },
  heading: { marginTop: 6, marginBottom: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4, marginBottom: 6 },
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginVertical: 6 },
  pressed: { backgroundColor: '#f3faf6' },
  actLabel: { fontSize: 16, fontWeight: '700', color: '#111', marginBottom: 2 },
  error: { color: '#b00020', fontSize: 14, marginTop: 6 },
});
