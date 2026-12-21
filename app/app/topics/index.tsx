import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ITEMS, TOPICS } from '../../src/content/packs';
import { getMine, openLearner } from '../../src/db/learner';
import { metCount, topicItems } from '../../src/learn/topics';
import { dbErrorText } from '../../src/ui/errors';

type Data = { kind: 'loading' } | { kind: 'ready'; mine: Set<string> } | { kind: 'error'; message: string };

/** Topics: a tile per topic with how many of its words you've met. */
export default function Topics() {
  const [data, setData] = useState<Data>({ kind: 'loading' });

  // Reload on every visit: an activity may have added words meanwhile.
  useFocusEffect(
    useCallback(() => {
      let live = true;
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
    }, []),
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {data.kind === 'error' && <Text style={styles.error}>{data.message}</Text>}
      {data.kind === 'ready' && (
        <View style={styles.tiles}>
          {TOPICS.map((t) => {
            const items = topicItems(ITEMS, t.id);
            const met = `${metCount(items, data.mine)} of ${items.length} met`;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="button"
                accessibilityLabel={`${t.name}, ${met}`}
                onPress={() => router.navigate({ pathname: '/topics/[id]', params: { id: t.id } })}
                style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
              >
                <Text style={styles.name}>{t.name}</Text>
                <Text style={styles.muted}>{met}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 14 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  tile: { width: '48.5%', borderWidth: 1, borderColor: '#ddd', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 10, marginBottom: 8, minHeight: 72 },
  pressed: { backgroundColor: '#f3faf6' },
  name: { fontSize: 15, fontWeight: '700', color: '#111' },
  muted: { color: '#777', fontSize: 13, marginTop: 4 },
  error: { color: '#b00020', fontSize: 14 },
});
