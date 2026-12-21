import { StyleSheet, Text, View } from 'react-native';

/** Unbuilt screens say so, rather than showing made-up learning content. */
export function NotBuilt({ what }: { what: string }) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.text}>{what} isn't built yet.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  text: { fontSize: 16, color: '#555', textAlign: 'center' },
});
