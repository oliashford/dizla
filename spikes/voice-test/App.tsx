import * as Speech from 'expo-speech';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HearScreen } from './hearing/HearScreen';
import { RecordScreen } from './hearing/RecordScreen';
import VoiceLab from './modules/voice-lab/src/VoiceLabModule';
import type { VoiceDetail } from './modules/voice-lab/src/VoiceLab.types';

// Spike for dizla-d83: can both phones speak pt-PT clearly, with word gaps and word timings?

const SENTENCES = [
  'Podemos encontrar-nos no centro comercial mais tarde?',
  'Vou precisar de mais tempo para terminar este trabalho.',
  'Vou deitar-me cedo esta noite porque estou cansado.',
  'Onde é que estacionaste o carro?',
  'Bom dia, queria meio quilo de carne picada, por favor.',
];
const RATES = [0.6, 0.8, 1.0, 1.2];
const GAPS_MS = [0, 150, 300, 500, 800];

type Mode = 'plain' | 'ssml' | 'chunked';
type LogLine = { t: number; text: string };

type Word = { text: string; plainStart: number; ssmlStart: number; ssmlEnd: number };

function buildUtterance(sentence: string, gapMs: number): { ssml: string; words: Word[] } {
  const tokens = sentence.split(' ');
  const words: Word[] = [];
  let ssml = '<speak>';
  let plainPos = 0;
  tokens.forEach((token, i) => {
    if (i > 0) ssml += gapMs > 0 ? ` <break time="${gapMs}ms"/> ` : ' ';
    const ssmlStart = ssml.length;
    // Escape XML specials so the SSML stays valid; offsets track the escaped text.
    ssml += token.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    words.push({ text: token, plainStart: plainPos, ssmlStart, ssmlEnd: ssml.length });
    plainPos += token.length + 1;
  });
  ssml += '</speak>';
  return { ssml, words };
}

/** Which word a boundary event points at. Engines may index the SSML source or the stripped text. */
function wordIndexFor(charIndex: number, words: Word[], mode: Mode): { index: number; basis: string } {
  if (mode === 'ssml') {
    const bySsml = words.findIndex((w) => charIndex >= w.ssmlStart && charIndex < w.ssmlEnd);
    if (bySsml >= 0) return { index: bySsml, basis: 'ssml-offset' };
  }
  const byPlain = words.findIndex((w, i) => {
    const next = words[i + 1]?.plainStart ?? Number.MAX_SAFE_INTEGER;
    return charIndex >= w.plainStart && charIndex < next;
  });
  return { index: byPlain, basis: byPlain >= 0 ? 'plain-offset' : 'unmatched' };
}

function isPortugal(language: string) {
  return /^pt[-_]PT/i.test(language);
}

export default function App() {
  const [screen, setScreen] = useState<'speak' | 'record' | 'hear'>('speak');
  const [voices, setVoices] = useState<VoiceDetail[]>([]);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [sentenceIndex, setSentenceIndex] = useState(0);
  const [rate, setRate] = useState(1.0);
  const [gapMs, setGapMs] = useState(300);
  const [activeWord, setActiveWord] = useState(-1);
  const [speaking, setSpeaking] = useState<Mode | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const startedAt = useRef(0);
  const chunkCancelled = useRef(false);
  const current = useRef<{ id: string; words: Word[]; mode: Mode } | null>(null);

  const sentence = SENTENCES[sentenceIndex];
  const utterance = useMemo(() => buildUtterance(sentence, gapMs), [sentence, gapMs]);

  const addLog = useCallback((text: string) => {
    const t = startedAt.current ? Date.now() - startedAt.current : 0;
    console.log(`[voicetest] ${text}`); // mirrored to Metro's terminal, so results reach the Mac without adb
    setLog((prev) => [{ t, text }, ...prev].slice(0, 60));
  }, []);

  const loadVoices = useCallback(async () => {
    try {
      const all = await VoiceLab.getVoiceDetails();
      // Only offline European Portuguese voices: the app must work without a network.
      const pt = all
        .filter((v) => isPortugal(v.language) && !v.networkRequired)
        .sort((a, b) => b.quality - a.quality || a.name.localeCompare(b.name));
      setVoices(pt);
      setVoiceError(pt.length === 0 ? `No offline pt-PT voices among ${all.length} voices` : null);
      setVoiceId((prev) => prev ?? pt.find((v) => !v.notInstalled)?.id ?? null);
    } catch (e) {
      setVoiceError(`getVoiceDetails failed: ${String(e)}`);
    }
  }, []);

  useEffect(() => {
    VoiceLab.configureAudio().catch((e) => setVoiceError(`configureAudio failed: ${String(e)}`));
    loadVoices();
    const subs = [
      VoiceLab.addListener('onWord', (e) => {
        const cur = current.current;
        if (!cur || cur.id !== e.id) return;
        const { index, basis } = wordIndexFor(e.charIndex, cur.words, cur.mode);
        setActiveWord(index);
        const frame = e.frame != null ? ` frame ${e.frame}` : '';
        addLog(`word ${index >= 0 ? `"${cur.words[index].text}"` : '?'} [${e.charIndex},+${e.charLength}] ${basis}${frame}`);
      }),
      VoiceLab.addListener('onDone', (e) => {
        if (current.current?.id !== e.id) return;
        addLog(e.interrupted ? 'stopped' : 'done');
        setSpeaking(null);
        setActiveWord(-1);
      }),
      VoiceLab.addListener('onError', (e) => {
        addLog(`ERROR code ${e.code}`);
        setSpeaking(null);
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [addLog, loadVoices]);

  const begin = (mode: Mode) => {
    setLog([]);
    startedAt.current = Date.now();
    setSpeaking(mode);
    setActiveWord(-1);
  };

  const playPlain = () => {
    begin('plain');
    const id = `plain-${Date.now()}`;
    current.current = { id, words: utterance.words, mode: 'plain' };
    addLog(`expo-speech plain, rate ${rate}`);
    Speech.speak(sentence, {
      voice: voiceId ?? undefined,
      language: voiceId ? undefined : 'pt-PT',
      rate,
      onBoundary: (e: { charIndex: number; charLength: number }) => {
        const { index } = wordIndexFor(e.charIndex, utterance.words, 'plain');
        setActiveWord(index);
        addLog(`word ${index >= 0 ? `"${utterance.words[index].text}"` : '?'} [${e.charIndex},+${e.charLength}]`);
      },
      onDone: () => {
        addLog('done');
        setSpeaking(null);
        setActiveWord(-1);
      },
      onError: (err) => {
        addLog(`ERROR ${String(err)}`);
        setSpeaking(null);
      },
    });
  };

  const playSsml = async () => {
    begin('ssml');
    const id = `ssml-${Date.now()}`;
    current.current = { id, words: utterance.words, mode: 'ssml' };
    addLog(`native SSML, gap ${gapMs}ms, rate ${rate}`);
    addLog(utterance.ssml);
    try {
      await VoiceLab.speakSsml(id, utterance.ssml, voiceId, rate);
    } catch (e) {
      addLog(`ERROR ${String(e)}`);
      setSpeaking(null);
    }
  };

  const playChunked = async () => {
    begin('chunked');
    chunkCancelled.current = false;
    current.current = null;
    addLog(`expo-speech word by word, gap ${gapMs}ms, rate ${rate}`);
    for (let i = 0; i < utterance.words.length; i++) {
      if (chunkCancelled.current) break;
      setActiveWord(i);
      addLog(`word "${utterance.words[i].text}"`);
      await new Promise<void>((resolve) => {
        Speech.speak(utterance.words[i].text, {
          voice: voiceId ?? undefined,
          language: voiceId ? undefined : 'pt-PT',
          rate,
          onDone: () => resolve(),
          onStopped: () => resolve(),
          onError: (err) => {
            addLog(`ERROR ${String(err)}`);
            resolve();
          },
        });
      });
      if (gapMs > 0 && i < utterance.words.length - 1) await new Promise((r) => setTimeout(r, gapMs));
    }
    addLog(chunkCancelled.current ? 'stopped' : 'done');
    setSpeaking(null);
    setActiveWord(-1);
  };

  const stop = async () => {
    chunkCancelled.current = true;
    Speech.stop();
    try {
      await VoiceLab.stop();
    } catch (e) {
      addLog(`ERROR stop: ${String(e)}`);
    }
  };

  const openInstall = async () => {
    try {
      await VoiceLab.openInstallVoiceData();
    } catch (e) {
      addLog(`ERROR ${String(e)}`);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="auto" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.h1}>pt-PT voice test · {Platform.OS} · v5</Text>
        <View style={styles.row}>
          <Button label="Speak" active={screen === 'speak'} onPress={() => setScreen('speak')} />
          <Button label="Record test set" active={screen === 'record'} onPress={() => setScreen('record')} />
          {Platform.OS === 'android' && <Button label="Hear" active={screen === 'hear'} onPress={() => setScreen('hear')} />}
        </View>

        {screen === 'hear' ? (
          <HearScreen log={addLog} />
        ) : screen === 'record' ? (
          <RecordScreen log={addLog} />
        ) : (
          <>

        <Text style={styles.h2}>Voices</Text>
        {voiceError && <Text style={styles.error}>{voiceError}</Text>}
        {voices.map((v) => (
          <Pressable key={v.id} onPress={() => setVoiceId(v.id)} style={[styles.voice, v.id === voiceId && styles.selected]}>
            <Text style={styles.voiceName}>
              {v.name} · {v.language}
            </Text>
            <Text style={styles.small}>
              quality {v.quality}
              {v.latency != null ? ` · latency ${v.latency}` : ''}
              {v.networkRequired ? ' · NEEDS NETWORK' : ' · offline'}
              {v.notInstalled ? ' · NOT INSTALLED' : ''}
            </Text>
          </Pressable>
        ))}
        <View style={styles.row}>
          <Button label="Reload voices" onPress={loadVoices} />
          {Platform.OS === 'android' && <Button label="Install voice data" onPress={openInstall} />}
        </View>

        <Text style={styles.h2}>Sentence</Text>
        <View style={styles.row}>
          {SENTENCES.map((_, i) => (
            <Button key={i} label={String(i + 1)} active={i === sentenceIndex} onPress={() => setSentenceIndex(i)} />
          ))}
        </View>
        <Text style={styles.sentence}>
          {utterance.words.map((w, i) => (
            <Text key={i} style={i === activeWord ? styles.wordActive : undefined}>
              {w.text}{' '}
            </Text>
          ))}
        </Text>

        <Text style={styles.h2}>Speed</Text>
        <View style={styles.row}>
          {RATES.map((r) => (
            <Button key={r} label={`${r}×`} active={r === rate} onPress={() => setRate(r)} />
          ))}
        </View>

        <Text style={styles.h2}>Gap between words</Text>
        <View style={styles.row}>
          {GAPS_MS.map((g) => (
            <Button key={g} label={`${g} ms`} active={g === gapMs} onPress={() => setGapMs(g)} />
          ))}
        </View>

        <Text style={styles.h2}>Play</Text>
        <View style={styles.row}>
          <Button label="A · Plain" onPress={playPlain} disabled={!!speaking} />
          <Button label="B · SSML gaps" onPress={playSsml} disabled={!!speaking} />
          <Button label="C · Word by word" onPress={playChunked} disabled={!!speaking} />
          <Button label="Stop" onPress={stop} />
        </View>
          </>
        )}

        <Text style={styles.h2}>Log (ms since start)</Text>
        {log.map((l, i) => (
          <Text key={i} style={styles.log}>
            {String(l.t).padStart(5, ' ')} {l.text}
          </Text>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

function Button(props: { label: string; onPress: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      style={[styles.button, props.active && styles.buttonActive, props.disabled && styles.buttonDisabled]}
    >
      <Text style={[styles.buttonText, props.active && styles.buttonTextActive]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 16, paddingTop: 48, gap: 8 },
  h1: { fontSize: 20, fontWeight: '700' },
  h2: { fontSize: 15, fontWeight: '600', marginTop: 12 },
  small: { fontSize: 12, color: '#555' },
  error: { color: '#b00020' },
  voice: { padding: 8, borderWidth: 1, borderColor: '#ddd', borderRadius: 6 },
  selected: { borderColor: '#0a7', backgroundColor: '#e9f8f3' },
  voiceName: { fontSize: 13, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sentence: { fontSize: 20, lineHeight: 30 },
  wordActive: { backgroundColor: '#ffe066' },
  button: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 6, backgroundColor: '#eee' },
  buttonActive: { backgroundColor: '#0a7' },
  buttonDisabled: { opacity: 0.4 },
  buttonText: { fontSize: 14 },
  buttonTextActive: { color: '#fff', fontWeight: '600' },
  log: { fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace' }), fontSize: 11 },
});
