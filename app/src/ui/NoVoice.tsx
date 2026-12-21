import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { openInstallVoice } from '../voice/voice';

/**
 * "No pt-PT voice installed", what to do (`detail`), and Install voice, which opens the engine's
 * voice-data screen. A failure to open it is shown here, never swallowed. Used by HearIt and by
 * Listen, which can't run without a voice.
 */
export function NoVoice({ detail }: { detail: string }) {
  const [error, setError] = useState<string | null>(null);
  const install = async () => {
    setError(null);
    try {
      await openInstallVoice();
    } catch (e) {
      setError(`Couldn't open the voice settings: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeText} accessibilityLiveRegion="polite">
        No pt-PT voice installed
      </Text>
      <Text style={styles.muted}>{detail}</Text>
      <Pressable accessibilityRole="button" onPress={() => void install()} style={styles.install}>
        <Text style={styles.installText}>Install voice</Text>
      </Pressable>
      {error !== null && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { marginTop: 8, padding: 12, borderRadius: 12, backgroundColor: '#fff6e5' },
  noticeText: { fontSize: 15, fontWeight: '600', color: '#7a4b00' },
  muted: { color: '#777', fontSize: 13, marginTop: 2 },
  install: { alignSelf: 'flex-start', marginTop: 8, borderWidth: 1, borderColor: '#0a5', borderRadius: 14, paddingVertical: 6, paddingHorizontal: 12 },
  installText: { color: '#0a5', fontWeight: '600' },
  error: { marginTop: 8, color: '#b00020', fontSize: 14 },
});
