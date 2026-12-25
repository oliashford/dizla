import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ITEMS, practisable, sentencesFor, TOPICS } from '../../src/content/packs';
import { getStates, lastAttempt, openLearner } from '../../src/db/learner';
import { displayEn, displayPt, spokenPt } from '../../src/learn/display';
import { topicsLine } from '../../src/learn/library';
import type { ItemStates } from '../../src/learn/types';
import { Dots, SKILL_ROWS, wrongNote } from '../../src/ui/Dots';
import { HearIt } from '../../src/ui/HearIt';
import { DB_HELP } from '../../src/ui/messages';
import { startToken } from '../../src/navigation';

/**
 * `hearHelped`: the latest Listen answer was right only with the word shown (Ruling 43).
 * `sayHelped`: the latest Speak answer was right only after I don't know showed it (Ruling 53).
 */
type EntryRecord =
  | { kind: 'loading' }
  | { kind: 'ready'; states: ItemStates; hearHelped: boolean; sayHelped: boolean }
  | { kind: 'error'; message: string };

const MAX_EXAMPLES = 5;

/**
 * Word entry: the Portuguese, its English, its topics, ▶︎ Hear it, the dots per skill with the
 * recorded mistakes (and, under Hearing it, "Last time: needed to see it written" when the latest
 * Listen answer was helped; under Saying it, "Last time: needed the prompt" when the latest Speak
 * answer was), Practise this word, and up to 5 example sentences. Opening it does not add the item to Mine.
 * A frame (not practisable) has no Hear it, dots or Practise this word: just "Practised in sentences".
 */
export default function WordEntry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const item = ITEMS.find((i) => i.id === id);
  const [record, setRecord] = useState<EntryRecord>({ kind: 'loading' });

  useFocusEffect(
    useCallback(() => {
      let live = true;
      setRecord({ kind: 'loading' });
      (async () => {
        try {
          const db = await openLearner();
          const states = (await getStates(db)).get(id) ?? {};
          const hearHelped = (await lastAttempt(db, id, 'hear'))?.helped === true;
          const sayHelped = (await lastAttempt(db, id, 'say'))?.helped === true;
          if (live) setRecord({ kind: 'ready', states, hearHelped, sayHelped });
        } catch (e) {
          if (live) setRecord({ kind: 'error', message: `${e instanceof Error ? e.message : String(e)}. ${DB_HELP}` });
        }
      })();
      return () => {
        live = false;
      };
    }, [id]),
  );

  if (item === undefined) {
    return (
      <View style={styles.screen}>
        <Text style={styles.error}>{`No word with id "${id}" in this version of dizla.`}</Text>
      </View>
    );
  }

  const examples = sentencesFor(item.id).slice(0, MAX_EXAMPLES);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.big}>{displayPt(item)}</Text>
      <Text style={styles.en}>{displayEn(item)}</Text>
      <Text style={styles.muted}>{topicsLine(item.topicIds, TOPICS)}</Text>

      {/* A frame is never spoken or practised on its own (its blank would be read out). */}
      {practisable(item) && <HearIt key={item.id} text={spokenPt(item)} />}

      {/* Nor does it have dots: it is never dealt, so it never gets a level. */}
      {!practisable(item) && <Text style={[styles.muted, styles.heading]}>Practised in sentences</Text>}
      {practisable(item) && <Text style={[styles.muted, styles.heading]}>How well you know it</Text>}
      {practisable(item) && record.kind === 'error' && <Text style={styles.error}>{record.message}</Text>}
      {practisable(item) &&
        record.kind === 'ready' &&
        SKILL_ROWS.map(({ skill, label }) => {
          const state = record.states[skill];
          const note = wrongNote(skill, state?.lastWrong);
          return (
            <View key={skill} style={styles.row}>
              <Text style={styles.rowLabel}>{label}</Text>
              <View style={styles.rowRight}>
                <Dots level={state?.level ?? 0} />
                {note !== null && <Text style={styles.note}>{note}</Text>}
                {skill === 'hear' && record.hearHelped && <Text style={styles.note}>Last time: needed to see it written</Text>}
                {skill === 'say' && record.sayHelped && <Text style={styles.note}>Last time: needed the prompt</Text>}
              </View>
            </View>
          );
        })}

      {practisable(item) && (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.navigate({ pathname: '/exercise/vocab', params: { item: item.id, go: startToken() } })}
          style={({ pressed }) => [styles.act, pressed && styles.pressed]}
        >
          <Text style={styles.actText}>Practise this word</Text>
        </Pressable>
      )}

      {examples.length > 0 && <Text style={[styles.muted, styles.heading]}>Examples</Text>}
      {examples.map((s) => (
        <View key={s.id} style={styles.example}>
          <Text style={styles.examplePt} accessibilityLanguage="pt-PT">
            {s.pt}
          </Text>
          <Text style={styles.muted}>{s.en}</Text>
          <HearIt text={s.pt} />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 16 },
  big: { fontSize: 30, fontWeight: '700', marginTop: 4, color: '#111' },
  en: { fontSize: 18, marginTop: 2, marginBottom: 10, color: '#111' },
  muted: { color: '#777', fontSize: 13 },
  heading: { marginTop: 18, marginBottom: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#eee' },
  rowLabel: { fontSize: 15, color: '#111' },
  rowRight: { alignItems: 'flex-end', flexShrink: 1, marginLeft: 12 },
  note: { color: '#777', fontSize: 13, marginTop: 2 },
  example: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#eee' },
  examplePt: { fontSize: 15, color: '#111', marginBottom: 2 },
  act: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 12, marginTop: 18 },
  pressed: { backgroundColor: '#f3faf6' },
  actText: { fontSize: 16 },
  error: { color: '#b00020', fontSize: 15, padding: 16 },
});
