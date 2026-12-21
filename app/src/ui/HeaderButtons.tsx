import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

/** ⌂ at the top left of each tab's main screen and of detail screens: back to Home. */
export function HomeButton() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Home"
      hitSlop={12}
      onPress={() => router.navigate('/')}
      style={styles.button}
    >
      <Text style={styles.home}>⌂</Text>
    </Pressable>
  );
}

/**
 * Detail screens (word entry, exercises): ‹ Back to where they were opened from, then ⌂.
 * Opened with nothing to go back to (a deep link), Back goes Home instead.
 */
export function DetailNav() {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={12}
        onPress={() => (router.canGoBack() ? router.back() : router.navigate('/'))}
        style={styles.button}
      >
        <Text style={styles.back}>‹ Back</Text>
      </Pressable>
      <HomeButton />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  button: { paddingHorizontal: 16 },
  home: { fontSize: 24 },
  back: { fontSize: 16, color: '#0a5', fontWeight: '500' },
});
