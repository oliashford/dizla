import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ITEMS } from '../src/content/packs';
import { openLearner } from '../src/db/learner';
import { findOrphans, orphanNotice, warnOrphans } from '../src/state/integrity';
import { ContinueSlot, useSavedRound } from '../src/ui/ContinueCard';
import { dbErrorText } from '../src/ui/errors';

type Integrity = { kind: 'loading' } | { kind: 'ready'; orphans: string[] } | { kind: 'error'; message: string };

/**
 * Home, where the app opens: Olá, Continue (the saved round), the Tonight placeholder, and a small
 * link to Back up my progress. No doors to the tabs: the tab bar is the way in. It also runs the
 * startup integrity check (Ruling 19) and shows any learner data this version can't place.
 */
export default function Home() {
  const [data, setData] = useState<Integrity>({ kind: 'loading' });
  // If learner.db fails to open, the slot stays empty: this screen shows that error from its own load.
  const saved = useSavedRound();

  useFocusEffect(
    useCallback(() => {
      let live = true;
      (async () => {
        try {
          const orphans = await findOrphans(await openLearner(), ITEMS);
          warnOrphans(orphans);
          if (live) setData({ kind: 'ready', orphans });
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
      <Text style={styles.title}>Olá</Text>

      {data.kind === 'error' && <Text style={styles.error}>{data.message}</Text>}
      {data.kind === 'ready' && data.orphans.length > 0 && <Text style={styles.error}>{orphanNotice(data.orphans)}</Text>}

      <Text style={styles.muted}>Continue</Text>
      <ContinueSlot
        state={saved.state}
        onDiscard={() => void saved.discard()}
        empty="Nothing to continue. Start something in Activities."
      />

      <Text style={[styles.muted, styles.section]}>Tonight (later)</Text>
      <View style={styles.later}>
        <Text style={styles.muted}>What's due, how you're doing, one suggested next step. Designed later.</Text>
      </View>

      <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.navigate('/backup')} style={styles.backup}>
        <Text style={styles.link}>Back up my progress</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 16 },
  title: { fontSize: 24, fontWeight: '700', color: '#111', marginBottom: 14 },
  muted: { color: '#777', fontSize: 13 },
  section: { marginTop: 18 },
  later: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#ccc', borderRadius: 12, padding: 12, marginVertical: 8 },
  backup: { marginTop: 28, alignSelf: 'flex-start' },
  link: { color: '#0a5', fontSize: 14 },
  error: { color: '#b00020', fontSize: 14, marginBottom: 12 },
});
