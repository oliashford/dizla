// Same normalisation as spikes/hearing-eval/score.py, so phone and Mac numbers compare:
// lower-case, hyphens -> spaces, punctuation removed, accents KEPT.
const PUNCTUATION = /[.,!?;:"'«»“”‘’()\[\]¿¡…—–]/g;

export function normalise(text: string): string[] {
  return text.toLowerCase().replace(/-/g, ' ').replace(PUNCTUATION, ' ').split(/\s+/).filter(Boolean);
}

/** Word error rate: word-level edit distance divided by the reference length. */
export function wer(reference: string, heard: string): number {
  const r = normalise(reference);
  const h = normalise(heard);
  if (r.length === 0) throw new Error('empty reference');
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[h.length] / r.length;
}
