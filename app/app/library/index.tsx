import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ITEMS, TOPICS } from '../../src/content/packs';
import { getMine, getStates, openLearner } from '../../src/db/learner';
import { displayEn, displayPt } from '../../src/learn/display';
import { filterLibrary, isWeak, POS_FILTERS, resolveMine, type PosFilter } from '../../src/learn/library';
import type { Item, ItemStates } from '../../src/learn/types';
import { DB_HELP } from '../../src/ui/messages';

type Data =
  | { kind: 'loading' }
  | { kind: 'ready'; mine: Item[]; unknown: string[]; states: Map<string, ItemStates> }
  | { kind: 'error'; message: string };

function Chip({ label, on, onPress, expanded }: { label: string; on: boolean; onPress: () => void; expanded?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on, expanded }}
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

/** Library: the words you've met (Mine), with search, part-of-speech chips and a Topic filter. */
export default function Library() {
  const [data, setData] = useState<Data>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<PosFilter>('all');
  const [topicId, setTopicId] = useState<string | null>(null);
  const [pickingTopic, setPickingTopic] = useState(false);

  // Reload on every visit: an activity may have added words or changed levels meanwhile.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      (async () => {
        try {
          const db = await openLearner();
          const [mineIds, states] = await Promise.all([getMine(db), getStates(db)]);
          const { items, unknown } = resolveMine(ITEMS, mineIds);
          if (live) setData({ kind: 'ready', mine: items, unknown, states });
        } catch (e) {
          if (live) setData({ kind: 'error', message: `${e instanceof Error ? e.message : String(e)}. ${DB_HELP}` });
        }
      })();
      return () => {
        live = false;
      };
    }, []),
  );

  const rows = useMemo(
    () => (data.kind === 'ready' ? filterLibrary(data.mine, { pos, topicId, query }) : []),
    [data, pos, topicId, query],
  );

  const topicName = TOPICS.find((t) => t.id === topicId)?.name;

  return (
    <View style={styles.screen}>
      <TextInput
        style={styles.search}
        accessibilityLabel="Search"
        placeholder="Search English or Portuguese"
        placeholderTextColor="#999"
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      <View style={styles.chips}>
        {POS_FILTERS.map((f) => (
          <Chip key={f.id} label={f.label} on={pos === f.id} onPress={() => setPos(f.id)} />
        ))}
        <Chip
          label={topicName === undefined ? 'Topic ▾' : `${topicName} ▾`}
          on={topicId !== null}
          expanded={pickingTopic}
          onPress={() => setPickingTopic((p) => !p)}
        />
      </View>
      {pickingTopic && (
        <View style={styles.chips}>
          <Chip
            label="All topics"
            on={topicId === null}
            onPress={() => {
              setTopicId(null);
              setPickingTopic(false);
            }}
          />
          {TOPICS.map((t) => (
            <Chip
              key={t.id}
              label={t.name}
              on={topicId === t.id}
              onPress={() => {
                setTopicId(t.id);
                setPickingTopic(false);
              }}
            />
          ))}
        </View>
      )}

      {data.kind === 'error' && <Text style={styles.error}>{data.message}</Text>}
      {data.kind === 'ready' && data.unknown.length > 0 && (
        <Text style={styles.error}>
          {`${data.unknown.length} saved ${data.unknown.length === 1 ? 'word is' : 'words are'} not in this version's topics: ${data.unknown.join(', ')}`}
        </Text>
      )}
      {data.kind === 'ready' && (
        <FlatList
          data={rows}
          keyExtractor={(i) => i.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <Text style={styles.empty}>
              {data.mine.length === 0
                ? 'Nothing here yet. Words appear once an activity shows them to you.'
                : 'No words match.'}
            </Text>
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.navigate({ pathname: '/word/[id]', params: { id: item.id } })}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={styles.left}>
                <Text style={styles.pt}>{displayPt(item)}</Text>
                {isWeak(data.states.get(item.id)) && (
                  <Text style={styles.weak} accessibilityLabel="needs practice">
                    ●
                  </Text>
                )}
              </View>
              <Text style={styles.en}>{displayEn(item)}</Text>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 14, paddingTop: 8 },
  search: { borderWidth: 1, borderColor: '#ccc', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, color: '#111' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 },
  chip: { borderWidth: 1, borderColor: '#ccc', borderRadius: 14, paddingVertical: 4, paddingHorizontal: 10, marginRight: 4, marginBottom: 4 },
  chipOn: { backgroundColor: '#0a5', borderColor: '#0a5' },
  chipText: { fontSize: 13, color: '#111' },
  chipTextOn: { color: '#fff' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: '#eee' },
  pressed: { backgroundColor: '#f3faf6' },
  left: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  pt: { fontSize: 16, fontWeight: '600', color: '#111', flexShrink: 1 },
  weak: { fontSize: 9, color: '#aaa', marginLeft: 6 },
  en: { fontSize: 14, color: '#777', flexShrink: 1, textAlign: 'right', marginLeft: 12 },
  empty: { color: '#777', fontSize: 15, textAlign: 'center', marginTop: 40, paddingHorizontal: 24, lineHeight: 22 },
  error: { color: '#b00020', fontSize: 14, marginTop: 10 },
});
