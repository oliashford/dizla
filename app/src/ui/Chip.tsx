import { Pressable, StyleSheet, Text } from 'react-native';

/** A small rounded choice, filled when on (Library filters, topic chips, exercise chips). */
export function Chip({
  label,
  on = false,
  onPress,
  expanded,
  accessibilityLabel,
}: {
  label: string;
  on?: boolean;
  onPress: () => void;
  expanded?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: on, expanded }}
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { borderWidth: 1, borderColor: '#ccc', borderRadius: 14, paddingVertical: 4, paddingHorizontal: 10, marginRight: 4, marginBottom: 4 },
  chipOn: { backgroundColor: '#0a5', borderColor: '#0a5' },
  chipText: { fontSize: 13, color: '#111' },
  chipTextOn: { color: '#fff' },
});
