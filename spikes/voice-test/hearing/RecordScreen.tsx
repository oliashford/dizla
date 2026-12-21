// Push-to-talk recorder for the hearing test set (dizla-99w, step 1).
// Hold the button, wait for it to turn red, read the phrase, release.
// Each take is saved as <documents>/recordings/<speaker>_<phraseId>.wav plus a .json sidecar
// with the reference text, so the Mac scoring script needs nothing but the pulled folder.
import { createAudioPlayer, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { SPEAKERS, TEST_SET, type Speaker } from './testSet';

const REQUESTED_RATE = 16000; // what the recognisers expect; the hardware may deliver another rate

type Phase = 'idle' | 'starting' | 'recording' | 'saving';

export function recordingsDir(): Directory {
  const dir = new Directory(Paths.document, 'recordings');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

function takeFile(speaker: Speaker, phraseId: string, ext: 'wav' | 'json'): File {
  return new File(recordingsDir(), `${speaker}_${phraseId}.${ext}`);
}

export function RecordScreen(props: { log: (text: string) => void }) {
  const { log } = props;
  const { stream } = useAudioStream({ sampleRate: REQUESTED_RATE, channels: 1, encoding: 'int16' });
  const [speaker, setSpeaker] = useState<Speaker>('oli');
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [permission, setPermission] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [done, setDone] = useState<Set<string>>(new Set());
  // The start sequence is async; a release that arrives before it finishes must wait for it.
  const starting = useRef<Promise<void> | null>(null);
  const releasedEarly = useRef(false);

  const phrase = TEST_SET[index];

  const refreshDone = useCallback(() => {
    const names = new Set(recordingsDir().list().map((f) => f.name));
    setDone(new Set(TEST_SET.filter((p) => names.has(`${speaker}_${p.id}.wav`)).map((p) => p.id)));
  }, [speaker]);

  useEffect(() => {
    refreshDone();
  }, [refreshDone]);

  useEffect(() => {
    requestRecordingPermissionsAsync().then(
      (r) => {
        setPermission(r.granted ? 'granted' : 'denied');
        log(`mic permission ${r.granted ? 'granted' : 'DENIED'}`);
      },
      (e) => log(`ERROR mic permission: ${String(e)}`),
    );
  }, [log]);

  const finish = useCallback(async () => {
    setPhase('saving');
    try {
      const result = await stream.stopFileRecordingAsync();
      stream.stop();
      const meta = {
        speaker,
        ...phrase,
        platform: Platform.OS,
        sampleRate: result.sampleRate,
        channels: result.channels,
        encoding: result.encoding,
        durationSec: result.duration,
        recordedAt: new Date().toISOString(),
      };
      takeFile(speaker, phrase.id, 'json').write(JSON.stringify(meta, null, 2));
      log(`saved ${speaker}_${phrase.id}.wav · ${result.duration.toFixed(1)} s · ${result.sampleRate} Hz`);
      if (result.sampleRate !== REQUESTED_RATE) log(`NOTE got ${result.sampleRate} Hz, asked for ${REQUESTED_RATE}`);
      if (result.duration < 0.8) log('WARNING very short take: hold until the button is red, then speak');
      refreshDone();
    } catch (e) {
      log(`ERROR saving take: ${String(e)}`);
      if (stream.isStreaming) stream.stop();
    } finally {
      setPhase('idle');
    }
  }, [stream, speaker, phrase, log, refreshDone]);

  const onPressIn = useCallback(() => {
    if (phase !== 'idle' || permission !== 'granted') return;
    releasedEarly.current = false;
    setPhase('starting');
    starting.current = (async () => {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      const target = takeFile(speaker, phrase.id, 'wav');
      if (target.exists) target.delete(); // re-recording replaces the take
      await stream.start();
      await stream.startFileRecordingAsync({ uri: target.uri, format: 'wav' });
      setPhase('recording');
    })();
    starting.current.then(
      () => {
        if (releasedEarly.current) finish();
      },
      (e) => {
        log(`ERROR starting recording: ${String(e)}`);
        if (stream.isStreaming) stream.stop();
        setPhase('idle');
      },
    );
  }, [phase, permission, speaker, phrase, stream, finish, log]);

  const onPressOut = useCallback(() => {
    if (phase === 'starting') {
      releasedEarly.current = true; // finish() runs once the start sequence completes
      return;
    }
    if (phase === 'recording') finish();
  }, [phase, finish]);

  const playTake = useCallback(async () => {
    const f = takeFile(speaker, phrase.id, 'wav');
    if (!f.exists) {
      log(`no take yet for ${speaker}_${phrase.id}`);
      return;
    }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    const player = createAudioPlayer(f.uri);
    player.play();
  }, [speaker, phrase, log]);

  const holdLabel =
    phase === 'recording' ? '● Recording — release when done' : phase === 'starting' ? 'Wait…' : phase === 'saving' ? 'Saving…' : 'Hold to record';

  return (
    <View style={styles.wrap}>
      {permission === 'denied' && <Text style={styles.error}>Microphone permission denied: enable it in Settings.</Text>}

      <View style={styles.row}>
        {SPEAKERS.map((s) => (
          <Pressable key={s} onPress={() => setSpeaker(s)} style={[styles.chip, s === speaker && styles.chipOn]}>
            <Text style={s === speaker ? styles.chipOnText : undefined}>{s === 'oli' ? 'Oli' : 'Jo'}</Text>
          </Pressable>
        ))}
        <Text style={styles.small}>
          {done.size}/{TEST_SET.length} recorded
        </Text>
      </View>

      <View style={styles.row}>
        {TEST_SET.map((p, i) => (
          <Pressable
            key={p.id}
            onPress={() => setIndex(i)}
            style={[styles.num, done.has(p.id) && styles.numDone, i === index && styles.numCurrent]}
          >
            <Text style={styles.numText}>{i + 1}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.phrase}>{phrase.said}</Text>
      {phrase.kind === 'learner-error' && (
        <Text style={styles.small}>
          Deliberate mistake ({phrase.note}). Say it exactly as written. Correct: {phrase.correctForm}
        </Text>
      )}

      <Pressable
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        disabled={permission !== 'granted'}
        style={[styles.hold, phase === 'recording' && styles.holdOn, permission !== 'granted' && styles.disabled]}
      >
        <Text style={styles.holdText}>{holdLabel}</Text>
      </Pressable>

      <View style={styles.row}>
        <Pressable style={styles.chip} onPress={() => setIndex((i) => Math.max(0, i - 1))}>
          <Text>‹ Prev</Text>
        </Pressable>
        <Pressable style={styles.chip} onPress={playTake}>
          <Text>▶ Play take</Text>
        </Pressable>
        <Pressable style={styles.chip} onPress={() => setIndex((i) => Math.min(TEST_SET.length - 1, i + 1))}>
          <Text>Next ›</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  small: { fontSize: 12, color: '#555' },
  error: { color: '#b00020' },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 6, backgroundColor: '#eee' },
  chipOn: { backgroundColor: '#0a7' },
  chipOnText: { color: '#fff', fontWeight: '600' },
  num: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eee' },
  numDone: { backgroundColor: '#bfe8d9' },
  numCurrent: { borderWidth: 2, borderColor: '#0a7' },
  numText: { fontSize: 13 },
  phrase: { fontSize: 22, lineHeight: 32, marginVertical: 8 },
  hold: { paddingVertical: 28, borderRadius: 12, backgroundColor: '#2d6cdf', alignItems: 'center' },
  holdOn: { backgroundColor: '#d62828' },
  holdText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  disabled: { opacity: 0.4 },
});
