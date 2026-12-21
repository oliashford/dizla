// On-device recognition test (dizla-99w, step 3): Parakeet v3 int8 via sherpa-onnx on the Pixel.
import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { hearing, type ModelStatus } from '../modules/voice-lab/src/HearingModule';
import { PAIRS, expectedFor } from './pairs';
import { recordingsDir } from './RecordScreen';
import { wer } from './wer';

type TakeResult = { name: string; said: string; heard: string; wer: number; decodeMs: number; audioSec: number };
const THREADS = [2, 4, 6];

export function HearScreen(props: { log: (text: string) => void }) {
  const { log } = props;
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [threads, setThreads] = useState(4);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<TakeResult[]>([]);
  const [peakMb, setPeakMb] = useState<number | null>(null);
  const [live, setLive] = useState<{ text: string; ms: number; audioSec: number } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await hearing().modelStatus());
    } catch (e) {
      log(`ERROR model status: ${String(e)}`);
    }
  }, [log]);

  useEffect(() => {
    refresh();
    const sub = hearing().addListener('onDownloadProgress', (e) => {
      setProgress(e.file === 'done' ? null : `${e.file} · ${(e.bytes / 1e6).toFixed(0)} / ${(e.total / 1e6).toFixed(0)} MB`);
    });
    return () => sub.remove();
  }, [refresh]);

  const run = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setBusy(label);
      try {
        await fn();
      } catch (e) {
        log(`ERROR ${label}: ${String(e)}`);
      } finally {
        setBusy(null);
        refresh();
      }
    },
    [log, refresh],
  );

  const download = () =>
    run('download', async () => {
      const t0 = Date.now();
      await hearing().downloadModel();
      log(`model downloaded in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    });

  const load = () =>
    run('load', async () => {
      const r = await hearing().load(threads);
      setPeakMb(r.peakRssMb);
      log(`loaded (${threads} threads) in ${(r.loadMs / 1000).toFixed(1)} s · memory ${r.rssMb.toFixed(0)} MB, peak ${r.peakRssMb.toFixed(0)} MB`);
    });

  const transcribeAll = () =>
    run('transcribe', async () => {
      const wavs = recordingsDir()
        .list()
        .filter((f): f is File => f instanceof File && f.name.endsWith('.wav'))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (wavs.length === 0) throw new Error('no recorded takes: use Record test set first');
      const out: TakeResult[] = [];
      for (const wav of wavs) {
        const meta = JSON.parse(await new File(wav.uri.replace(/\.wav$/, '.json')).text()) as { said: string };
        const r = await hearing().transcribe(wav.uri);
        setPeakMb(r.peakRssMb);
        out.push({ name: wav.name.replace('.wav', ''), said: meta.said, heard: r.text, wer: wer(meta.said, r.text), decodeMs: r.decodeMs, audioSec: r.audioSec });
        setResults([...out]);
        log(`take ${out[out.length - 1].name}: WER ${(out[out.length - 1].wer * 100).toFixed(0)}% · ${r.decodeMs.toFixed(0)} ms for ${r.audioSec.toFixed(1)} s · heard: ${r.text}`);
      }
      const meanWer = out.reduce((s, r) => s + r.wer, 0) / out.length;
      const meanMs = out.reduce((s, r) => s + r.decodeMs, 0) / out.length;
      log(`${out.length} takes (${threads} threads): mean WER ${(meanWer * 100).toFixed(1)}% · mean decode ${meanMs.toFixed(0)} ms`);
    });

  // Candidate scoring (dizla-9rk): which of [correct, learner variant] does the audio match?
  const [which, setWhich] = useState<{ name: string; picked: string; expected: string | null; margin: number; ms: number }[]>([]);

  const takeWavs = () =>
    recordingsDir()
      .list()
      .filter((f): f is File => f instanceof File && f.name.endsWith('.wav'))
      .sort((a, b) => a.name.localeCompare(b.name));

  const scoreTakes = () =>
    run('score', async () => {
      const out: typeof which = [];
      let right = 0;
      let labelled = 0;
      for (const wav of takeWavs()) {
        const id = wav.name.replace('.wav', '').split('_')[1];
        const pair = PAIRS[id];
        if (!pair) continue;
        const r = await hearing().score(wav.uri, pair);
        setPeakMb(r.peakRssMb);
        const picked = r.scores[0] > r.scores[1] ? 'correct' : 'variant';
        const expected = expectedFor(id);
        const margin = Math.abs(r.scores[0] - r.scores[1]);
        if (expected) {
          labelled += 1;
          right += picked === expected ? 1 : 0;
        }
        const name = wav.name.replace('.wav', '');
        out.push({ name, picked, expected, margin, ms: r.encodeMs + r.scoreMs });
        setWhich([...out]);
        log(
          `which ${name}: picked ${picked}${expected ? ` (expected ${expected} ${picked === expected ? 'OK' : 'WRONG'})` : ''} · margin ${margin.toFixed(2)} · ` +
            `scores ${r.scores.map((x) => x.toFixed(2)).join(' / ')} · encode ${r.encodeMs.toFixed(0)} ms + score ${r.scoreMs.toFixed(0)} ms for ${r.audioSec.toFixed(1)} s`,
        );
      }
      log(`which: ${right}/${labelled} labelled takes correct (${threads} threads)`);
    });

  const parity = () =>
    run('parity', async () => {
      const wav = takeWavs().find((f) => f.name === 'oli_p22.wav');
      if (!wav) throw new Error('oli_p22.wav not recorded');
      const texts = Array.from(new Set(Object.values(PAIRS).flat()));
      const r = await hearing().parity(wav.uri, texts);
      log(`parity oli_p22: frames ${r.frames} · featSum ${r.featSum.toFixed(4)} · featAbsSum ${r.featAbsSum.toFixed(4)} · head ${r.featHead.map((x) => x.toFixed(5)).join(',')}`);
      texts.forEach((t, i) => log(`parity tokens ${JSON.stringify(t)} = ${r.tokens[i].join(',')}`));
    });

  // Live push-to-talk: latency is measured from button release to text on screen.
  const { stream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16' });
  const [recording, setRecording] = useState(false);
  const starting = useRef<Promise<void> | null>(null);

  const liveFile = () => new File(Paths.cache, 'live.wav');

  const onPressIn = () => {
    if (busy || !status?.loaded) return;
    setLive(null);
    starting.current = (async () => {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) throw new Error('microphone permission denied');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      const f = liveFile();
      if (f.exists) f.delete();
      await stream.start();
      await stream.startFileRecordingAsync({ uri: f.uri, format: 'wav' });
      setRecording(true);
    })();
    starting.current.catch((e) => {
      log(`ERROR live start: ${String(e)}`);
      if (stream.isStreaming) stream.stop();
    });
  };

  const onPressOut = () =>
    run('live', async () => {
      await starting.current;
      const released = Date.now();
      setRecording(false);
      const rec = await stream.stopFileRecordingAsync();
      stream.stop();
      const r = await hearing().transcribe(rec.uri);
      const ms = Date.now() - released;
      setLive({ text: r.text, ms, audioSec: r.audioSec });
      log(`live: ${r.audioSec.toFixed(1)} s audio -> text in ${ms} ms (decode ${r.decodeMs.toFixed(0)} ms)`);
    });

  const ready = !!status?.ready;
  const loaded = !!status?.loaded;

  return (
    <View style={styles.wrap}>
      <Text style={styles.h2}>1 · Model (Parakeet v3 int8 ONNX, ~672 MB)</Text>
      <Text style={styles.small}>
        {status == null ? 'checking…' : ready ? `downloaded${loaded ? ' · loaded' : ''}` : `not downloaded (${status.missing.length} files missing) · use Wi-Fi`}
      </Text>
      {progress && <Text style={styles.small}>{progress}</Text>}
      <View style={styles.row}>
        {!ready && <Chip label={busy === 'download' ? 'Downloading…' : 'Download model'} onPress={download} disabled={!!busy} />}
        {THREADS.map((t) => (
          <Chip key={t} label={`${t} threads`} on={t === threads} onPress={() => setThreads(t)} disabled={!!busy} />
        ))}
        <Chip label={busy === 'load' ? 'Loading…' : loaded ? 'Reload' : 'Load'} onPress={load} disabled={!ready || !!busy} />
      </View>
      {peakMb != null && <Text style={styles.small}>peak app memory {peakMb.toFixed(0)} MB</Text>}

      <Text style={styles.h2}>2 · Recorded takes</Text>
      <Chip label={busy === 'transcribe' ? 'Transcribing…' : 'Transcribe all takes'} onPress={transcribeAll} disabled={!loaded || !!busy} />
      {results.map((r) => (
        <View key={r.name} style={styles.result}>
          <Text style={styles.small}>
            {r.name} · WER {(r.wer * 100).toFixed(0)}% · {r.decodeMs.toFixed(0)} ms for {r.audioSec.toFixed(1)} s
          </Text>
          <Text>said: {r.said}</Text>
          <Text style={styles.heard}>heard: {r.heard}</Text>
        </View>
      ))}

      <Text style={styles.h2}>4 · Which did I say? (candidate scoring)</Text>
      <View style={styles.row}>
        <Chip label={busy === 'score' ? 'Scoring…' : 'Score recorded takes'} onPress={scoreTakes} disabled={!loaded || !!busy} />
        <Chip label={busy === 'parity' ? 'Checking…' : 'Parity check'} onPress={parity} disabled={!loaded || !!busy} />
      </View>
      {which.map((w) => (
        <Text key={w.name} style={styles.small}>
          {w.name}: heard {w.picked.toUpperCase()}
          {w.expected ? (w.picked === w.expected ? ' ✓' : ` ✗ (expected ${w.expected})`) : ''} · margin {w.margin.toFixed(1)} · {w.ms.toFixed(0)} ms
        </Text>
      ))}

      <Text style={styles.h2}>3 · Hold to talk (say anything)</Text>
      <Pressable
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        disabled={!loaded || (!!busy && busy !== 'live')}
        style={[styles.hold, recording && styles.holdOn, !loaded && styles.disabled]}
      >
        <Text style={styles.holdText}>{recording ? '● Listening — release when done' : busy === 'live' ? 'Thinking…' : 'Hold, wait for red, speak'}</Text>
      </Pressable>
      {live && (
        <View style={styles.result}>
          <Text style={styles.heard}>{live.text || '(nothing heard)'}</Text>
          <Text style={styles.small}>
            {live.ms} ms from release to text · {live.audioSec.toFixed(1)} s of audio
          </Text>
        </View>
      )}
    </View>
  );
}

function Chip(p: { label: string; onPress: () => void; on?: boolean; disabled?: boolean }) {
  return (
    <Pressable onPress={p.onPress} disabled={p.disabled} style={[styles.chip, p.on && styles.chipOn, p.disabled && styles.disabled]}>
      <Text style={p.on ? styles.chipOnText : undefined}>{p.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  h2: { fontSize: 15, fontWeight: '600', marginTop: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  small: { fontSize: 12, color: '#555' },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 6, backgroundColor: '#eee', alignSelf: 'flex-start' },
  chipOn: { backgroundColor: '#0a7' },
  chipOnText: { color: '#fff', fontWeight: '600' },
  disabled: { opacity: 0.4 },
  result: { padding: 8, borderWidth: 1, borderColor: '#ddd', borderRadius: 6, gap: 2 },
  heard: { fontWeight: '600' },
  hold: { paddingVertical: 28, borderRadius: 12, backgroundColor: '#2d6cdf', alignItems: 'center' },
  holdOn: { backgroundColor: '#d62828' },
  holdText: { color: '#fff', fontSize: 17, fontWeight: '600' },
});
