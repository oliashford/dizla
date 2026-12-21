import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useLayoutEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { NotBuilt } from '../../src/components/NotBuilt';

/**
 * Placeholder (Ruling 3): Task 8 builds Vocab. Params: `topic`, or `item` for a 1-item round
 * (the word entry's "Practise this word"). Shows what it was asked for, and nothing made up.
 */
export default function Vocab() {
  const { topic, item } = useLocalSearchParams<{ topic?: string; item?: string }>();
  const navigation = useNavigation();
  useLayoutEffect(() => navigation.setOptions({ title: 'Vocab' }), [navigation]);

  return (
    <View style={styles.wrap}>
      <NotBuilt what="Vocab" />
      {item !== undefined && <Text style={styles.param}>item: {item}</Text>}
      {topic !== undefined && <Text style={styles.param}>topic: {topic}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingBottom: 48 },
  param: { textAlign: 'center', color: '#777', fontSize: 13 },
});
