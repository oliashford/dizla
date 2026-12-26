import { StyleSheet, Text, View } from 'react-native';

import type { Span } from '../learn/highlight';
import { SLOW_RATE } from '../voice/voice';
import { HearIt } from './HearIt';

/**
 * The card every sentence step shares: ▶︎ normal and ▶︎ slow, then (each when given) the sentence,
 * with `highlight` (where the card's item is in it: findHighlight) in bold, its English, and a hint
 * line. `hearKey` keys the players, so their state never carries over to another sentence or step.
 * `autoPlay` plays the normal one on arrival; `onPlayed` is called when either plays to the end.
 * `onSpeakingChange` and `disabled` go to both players (Say: no take while the phone speaks, and
 * no ▶︎ while the mic is on).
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
  onSpeakingChange,
  disabled = false,
}: {
  pt: string;
  showText: boolean;
  en?: string | null;
  highlight?: Span | null;
  hint?: string | null;
  hearKey: string;
  autoPlay?: boolean;
  onPlayed?: () => void;
  onSpeakingChange?: (speaking: boolean) => void;
  disabled?: boolean;
}) {
  if (highlight !== null && (highlight.start < 0 || highlight.end > pt.length || highlight.start >= highlight.end)) {
    throw new Error(`SentenceCard: highlight ${highlight.start}–${highlight.end} is outside "${pt}"`);
  }
  const span = showText ? highlight : null;
  return (
    <View>
      <View style={styles.row}>
        <View style={styles.grow}>
          <HearIt key={hearKey} text={pt} autoPlay={autoPlay} onPlayed={onPlayed} onSpeakingChange={onSpeakingChange} disabled={disabled} />
        </View>
        <View style={[styles.grow, styles.gap]}>
          <HearIt key={`${hearKey}:slow`} text={pt} rate={SLOW_RATE} onPlayed={onPlayed} onSpeakingChange={onSpeakingChange} disabled={disabled} />
        </View>
      </View>
      {showText && (
        <Text style={styles.pt} accessibilityLabel={pt} accessibilityLanguage="pt-PT">
          {span === null ? (
            pt
          ) : (
            <>
              {pt.slice(0, span.start)}
              <Text style={styles.highlight}>{pt.slice(span.start, span.end)}</Text>
              {pt.slice(span.end)}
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
