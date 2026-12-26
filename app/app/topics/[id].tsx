import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { Fragment, useCallback, useLayoutEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ITEMS, TOPICS, practisable } from '../../src/content/packs';
import { getMine, openLearner } from '../../src/db/learner';
import { ACTIVITY_SECTIONS, activityHref } from '../../src/learn/activities';
import { displayEn, displayPt } from '../../src/learn/display';
import { metCount, topicItems } from '../../src/learn/topics';
import { setCurrentTopic } from '../../src/state/currentTopic';
import { Chip } from '../../src/ui/Chip';
import { dbErrorText } from '../../src/ui/errors';
import { startToken } from '../../src/navigation';

type Data = { kind: 'loading' } | { kind: 'ready'; mine: Set<string> } | { kind: 'error'; message: string };

/**
 * A topic: its activity chips (Sentences, then Words), then every one of its words, the met ones marked ✓.
 * Frames are listed but never dealt, so they take no ✓ and don't count in "N of M met".
 * It is the topic's reference list: opening a word shows its entry but does not add it to Mine.
 * Opening the page makes this the current topic (shared with Activities).
 */
export default function TopicPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const topic = TOPICS.find((t) => t.id === id);
  const navigation = useNavigation();
  const [data, setData] = useState<Data>({ kind: 'loading' });
  const [topicError, setTopicError] = useState<string | null>(null);

  useLayoutEffect(() => navigation.setOptions({ title: topic?.name ?? '' }), [navigation, topic]);

  useFocusEffect(
    useCallback(() => {
      if (topic === undefined) return;
      let live = true;
      // Independent: failing to save the current topic must not hide the words, and vice versa.
      (async () => {
        try {
          await setCurrentTopic(await openLearner(), topic.id);
          if (live) setTopicError(null);
        } catch (e) {
          if (live) setTopicError(`Couldn't make this the current topic: ${dbErrorText(e)}`);
        }
      })();
      (async () => {
        try {
          const mine = await getMine(await openLearner());
          if (live) setData({ kind: 'ready', mine });
        } catch (e) {
          if (live) setData({ kind: 'error', message: dbErrorText(e) });
        }
      })();
      return () => {
        live = false;
      };
    }, [topic]),
  );

  if (topic === undefined) {
    return (
      <View style={styles.screen}>
        <Text style={[styles.error, styles.content]}>{`No topic "${id}" in this version of dizla.`}</Text>
      </View>
    );
  }

  const items = topicItems(ITEMS, topic.id);
  const dealt = items.filter(practisable);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.muted}>Practise this topic</Text>
      {ACTIVITY_SECTIONS.map((section) => (
        <Fragment key={section.title}>
          <Text style={[styles.muted, styles.section]}>{section.title}</Text>
          <View style={styles.chips}>
            {section.activities.map((a) => (
              <Chip
                key={a.id}
                label={a.label}
                onPress={() => router.navigate(activityHref(a.id, { topic: topic.id, go: startToken() }))}
              />
            ))}
          </View>
        </Fragment>
      ))}
      {topicError !== null && <Text style={styles.error}>{topicError}</Text>}
      {data.kind === 'error' && <Text style={styles.error}>{data.message}</Text>}
      {data.kind === 'ready' && (
        <>
          <Text style={[styles.muted, styles.heading]}>{`Words · ${metCount(dealt, data.mine)} of ${dealt.length} met`}</Text>
          {items.map((item) => {
            const dealtItem = practisable(item);
            const met = dealtItem && data.mine.has(item.id);
            const pt = displayPt(item);
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={`${pt}, ${dealtItem ? (met ? 'met' : 'not met yet') : 'practised in sentences'}`}
                onPress={() => router.navigate({ pathname: '/word/[id]', params: { id: item.id } })}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={styles.left}>
                  <Text style={styles.pt}>{pt}</Text>
                  {met && (
                    <Text style={styles.tick} accessibilityLabel="met">
                      ✓
                    </Text>
                  )}
                </View>
                <Text style={styles.en}>{displayEn(item)}</Text>
              </Pressable>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 14 },
  muted: { color: '#777', fontSize: 13 },
  heading: { marginTop: 14, marginBottom: 2 },
  section: { marginTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: '#eee' },
  pressed: { backgroundColor: '#f3faf6' },
  left: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  pt: { fontSize: 16, fontWeight: '600', color: '#111', flexShrink: 1 },
  tick: { fontSize: 14, color: '#0a5', marginLeft: 6 },
  en: { fontSize: 14, color: '#777', flexShrink: 1, textAlign: 'right', marginLeft: 12 },
  error: { color: '#b00020', fontSize: 14, marginTop: 10 },
});
