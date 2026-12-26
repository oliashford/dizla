import { StyleSheet, Text, View } from 'react-native';

import { SLOW_RATE } from '../voice/voice';
import { HearIt } from './HearIt';

/**
 * Where `part` sits in `text`, ignoring case and accents, as [start, end), or null. Folded a
 * character at a time so the indexes stay those of `text`.
 */
function findPart(text: string, part: string): [number, number] | null {
  const foldChar = (c: string) => c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const folded = [...text].map(foldChar);
  if (folded.some((c) => c.length !== 1)) return null;
  const at = folded.join('').indexOf([...part].map(foldChar).join(''));
  return at < 0 || part === '' ? null : [at, at + part.length];
}

/**
 * The card every sentence step shares: ▶︎ normal and ▶︎ slow, then (each when given) the sentence,
 * with `highlight` (the card's item) in bold where it appears as written, its English, and a hint
 * line. `hearKey` keys the players, so their state never carries over to another sentence or step.
 * `autoPlay` plays the normal one on arrival; `onPlayed` is called when either plays to the end.
 * The sentence's accessible name is the whole sentence, however it is split for the highlight.
 */
export function SentenceCard({
  pt,
  showText,
  en = null,
  highlight = null,
  hint = null,
  hearKey,
  autoPlay = false,
  onPlayed,
}: {
  pt: string;
  showText: boolean;
  en?: string | null;
  highlight?: string | null;
  hint?: string | null;
  hearKey: string;
  autoPlay?: boolean;
  onPlayed?: () => void;
}) {
  const span = showText && highlight !== null ? findPart(pt, highlight) : null;
  return (
    <View>
      <View style={styles.row}>
        <View style={styles.grow}>
          <HearIt key={hearKey} text={pt} autoPlay={autoPlay} onPlayed={onPlayed} />
        </View>
        <View style={[styles.grow, styles.gap]}>
          <HearIt key={`${hearKey}:slow`} text={pt} rate={SLOW_RATE} onPlayed={onPlayed} />
        </View>
      </View>
      {showText && (
        <Text style={styles.pt} accessibilityLabel={pt} accessibilityLanguage="pt-PT">
          {span === null ? (
            pt
          ) : (
            <>
              {pt.slice(0, span[0])}
              <Text style={styles.highlight}>{pt.slice(span[0], span[1])}</Text>
              {pt.slice(span[1])}
            </>
          )}
        </Text>
      )}
      {en !== null && <Text style={styles.en}>{en}</Text>}
      {hint !== null && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  grow: { flex: 1 },
  gap: { marginLeft: 10 },
  pt: { fontSize: 24, color: '#111', marginTop: 16, lineHeight: 32 },
  highlight: { fontWeight: '700', color: '#0a5' },
  en: { fontSize: 18, color: '#333', marginTop: 8 },
  hint: { color: '#555', fontSize: 15, marginTop: 12 },
});
