import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { hearing, type ModelStatus } from '../../modules/voice-lab/src/HearingModule';

/** Encoder threads for load(): the spike's measured default on the Pixel. */
const LOAD_THREADS = 4;

const mb = (bytes: number) => Math.round(bytes / 1e6);

/** A download with no progress event for this long is flagged (the native side sends ~2/s). */
export const STALL_MS = 30_000;

const STALLED = 'No progress for a while — Check again';

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function codeOf(e: unknown): string | undefined {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

function downloadError(e: unknown): string {
  const msg = messageOf(e);
  switch (codeOf(e)) {
    case 'ChecksumMismatch':
      return `The download was damaged (${msg}). The damaged file was deleted. Tap Download to try again.`;
    case 'DownloadFailed':
      return `The download failed (${msg}). Check you're online, then tap Download again: finished files are kept.`;
    default:
      return `The download failed (${msg}). Tap Download to try again. If it keeps happening, tell Oli.`;
  }
}

function loadError(e: unknown): string {
  const msg = messageOf(e);
  return codeOf(e) === 'ModelMissing'
    ? `Some model files are missing or damaged (${msg}). Tap Download to fetch them again.`
    : `Couldn't load the speech model (${msg}). Close other apps and tap Load again. If it keeps happening, tell Oli.`;
}

/**
 * The hearing model's status, download (with progress) and load, shown where Speak would be
 * until the model is on the phone and loaded; then calls `onReady()` once.
 * Logic follows the spike's HearScreen. The native module has no cancel, so none is offered.
 * Every failure is shown in red with what to do next.
 */
export function ModelPanel({ onReady }: { onReady: () => void }) {
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'download' | 'load' | null>(null);
  const [progress, setProgress] = useState<{ bytes: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** downloadModel said Busy: a download this panel didn't start is running (or was). */
  const [elsewhere, setElsewhere] = useState(false);
  const [stalled, setStalled] = useState(false);
  const mounted = useRef(true);
  const readyCalled = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const s = await hearing().modelStatus();
      if (!mounted.current) return;
      setStatus(s);
      setStatusError(null);
    } catch (e) {
      if (!mounted.current) return;
      setStatusError(`Couldn't check the speech model (${messageOf(e)}). Tap Try again. If it keeps happening, tell Oli.`);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    let sub: { remove: () => void } | null = null;
    try {
      sub = hearing().addListener('onDownloadProgress', (e) => {
        if (!mounted.current) return;
        if (e.file === 'done') {
          // Also ends a download this panel didn't start (Busy): back to the real status.
          setBusy((b) => (b === 'download' ? null : b));
          setProgress(null);
          setElsewhere(false);
          setStalled(false);
          void refresh();
        } else {
          // Progress means a download is running, whoever started it: show it.
          setBusy((b) => b ?? 'download');
          setProgress({ bytes: e.bytes, total: e.total });
          setStalled(false);
        }
      });
    } catch (e) {
      setStatusError(`Couldn't check the speech model (${messageOf(e)}). Tap Try again. If it keeps happening, tell Oli.`);
    }
    return () => {
      mounted.current = false;
      sub?.remove();
    };
  }, [refresh]);

  // Restarted by every progress event (progress changes) and by starting a download.
  useEffect(() => {
    if (busy !== 'download') return;
    const t = setTimeout(() => setStalled(true), STALL_MS);
    return () => clearTimeout(t);
  }, [busy, progress]);

  const ready = status !== null && status.ready && status.loaded;

  useEffect(() => {
    if (ready && !readyCalled.current) {
      readyCalled.current = true;
      onReady();
    }
  }, [ready, onReady]);

  const download = async () => {
    setError(null);
    setProgress(null);
    setElsewhere(false);
    setStalled(false);
    setBusy('download');
    try {
      await hearing().downloadModel();
    } catch (e) {
      // A download already running (e.g. started before this screen opened): keep showing its
      // progress; its "done" event ends the wait.
      if (codeOf(e) === 'Busy') {
        if (mounted.current) setElsewhere(true);
        return;
      }
      if (mounted.current) setError(downloadError(e));
    }
    if (!mounted.current) return;
    setBusy(null);
    setProgress(null);
    await refresh();
  };

  /**
   * Leaves the download wait and re-reads the real status: ready -> Load; still missing ->
   * Download again (which says Busy again if one really is running). A later progress event
   * brings the progress view back.
   */
  const checkAgain = async () => {
    setElsewhere(false);
    setStalled(false);
    setProgress(null);
    setBusy((b) => (b === 'download' ? null : b));
    await refresh();
  };

  const load = async () => {
    setError(null);
    setBusy('load');
    try {
      await hearing().load(LOAD_THREADS);
    } catch (e) {
      if (mounted.current) setError(loadError(e));
    }
    if (!mounted.current) return;
    setBusy(null);
    await refresh();
  };

  let body: React.ReactNode;
  if (statusError !== null) {
    body = (
      <>
        <Text style={styles.error}>{statusError}</Text>
        <Action label="Try again" onPress={refresh} />
      </>
    );
  } else if (status === null) {
    body = <Text style={styles.text}>Checking the speech model…</Text>;
  } else if (ready) {
    body = <Text style={styles.text}>Speech model ready.</Text>;
  } else if (busy === 'download') {
    const pct = progress && progress.total > 0 ? Math.round((progress.bytes / progress.total) * 100) : 0;
    body = (
      <>
        <Text style={styles.text}>Downloading…</Text>
        <View
          accessible
          accessibilityLabel="Download progress"
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: pct }}
          style={styles.track}
        >
          <View style={[styles.fill, { width: `${pct}%` }]} />
        </View>
        {progress && (
          <Text style={styles.muted}>
            {mb(progress.bytes)} of {mb(progress.total)} MB
          </Text>
        )}
        <Text style={styles.muted}>Keep dizla open until it finishes. If it stops, tap Download again: finished files are kept.</Text>
        {elsewhere && <Text style={styles.text}>A download is already running.</Text>}
        {stalled && <Text style={styles.error}>{STALLED}</Text>}
        {(elsewhere || stalled) && <Action label="Check again" onPress={checkAgain} />}
      </>
    );
  } else if (busy === 'load') {
    body = <Text style={styles.text}>Loading the speech model…</Text>;
  } else if (!status.ready) {
    body = (
      <>
        <Text style={styles.text}>Speak needs the speech model. It is downloaded once and stays on this phone.</Text>
        <Action label={`Download (${mb(status.totalBytes)} MB)`} onPress={download} />
        <Text style={styles.muted}>It is large: use Wi-Fi if you can.</Text>
      </>
    );
  } else {
    body = (
      <>
        <Text style={styles.text}>The speech model is on this phone. Load it to start speaking.</Text>
        <Action label="Load" onPress={load} />
      </>
    );
  }

  return (
    <View style={styles.panel}>
      {body}
      {error !== null && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

function Action({ label, onPress }: { label: string; onPress: () => Promise<void> }) {
  return (
    // onPress handles every outcome itself (errors land in the panel's state).
    <Pressable accessibilityRole="button" onPress={() => void onPress()} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { padding: 16, gap: 10 },
  text: { fontSize: 16 },
  muted: { color: '#777', fontSize: 13 },
  track: { height: 8, borderRadius: 4, backgroundColor: '#eee', overflow: 'hidden' },
  fill: { height: 8, backgroundColor: '#0a5' },
  action: { alignSelf: 'flex-start', borderWidth: 1, borderColor: '#0a5', borderRadius: 14, paddingVertical: 8, paddingHorizontal: 14 },
  pressed: { backgroundColor: '#f3faf6' },
  actionText: { color: '#0a5', fontWeight: '600', fontSize: 15 },
  error: { color: '#b00020', fontSize: 14 },
});
