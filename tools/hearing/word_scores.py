"""Per-word scores from the best (Viterbi) TDT alignment of a target sentence.

This is the reference for Parakeet.kt `logProbWithWords` / `viterbiWords`: the Kotlin code
must run the same loops, in the same order, with the same tie rule and the same word split.

Input is `lp` [T, U+1, 7] from joint_lp.onnx (see README.md):
  lp[t, u, 0] = log P(blank), lp[t, u, 1] = log P(ys[u]), lp[t, u, 2 + di] = log P(duration di).

Transitions from state (t, u), for each duration index di (durations 0..4), nt = min(t + d, T):
  - blank, only if d > 0:  (t, u) -> (nt, u),     score lp[t, u, 0] + lp[t, u, 2 + di]
  - token, only if u < U:  (t, u) -> (nt, u + 1), score lp[t, u, 1] + lp[t, u, 2 + di]
States are visited t ascending, then u ascending; for each, di ascending, blank before token.
Tie rule: a state's best is replaced only by a strictly greater score, so the first path
found in that visiting order wins a tie.

Word score: along the best path, each token step (emission plus its duration log-prob) is
added to the word its token belongs to. Blank steps are not counted. A word starts at a
piece beginning with "▁" (the first token always starts a word, whatever its piece); the
word's text is its pieces joined with "▁" removed.
"""

import numpy as np

DURATIONS = [0, 1, 2, 3, 4]
WORD_START = "\u2581"  # ▁


def viterbi(lp: np.ndarray, U: int) -> tuple[float, list[tuple[int, int, int, bool]]]:
    """Best path score and its steps [(t, u, di, is_token)] from (0, 0) to (T, U), in order."""
    T = lp.shape[0]
    if lp.shape != (T, U + 1, 7):
        raise ValueError(f"lp shape {lp.shape}, expected ({T}, {U + 1}, 7)")
    if T < 1:
        raise ValueError("no encoder frames")
    lp = lp.astype(np.float64)
    delta = np.full((T + 1, U + 1), -np.inf)
    back: list[list[tuple[int, int, int, bool] | None]] = [[None] * (U + 1) for _ in range(T + 1)]
    delta[0, 0] = 0.0
    for t in range(T):
        for u in range(U + 1):
            a = delta[t, u]
            if a == -np.inf:
                continue
            for di, d in enumerate(DURATIONS):
                nt = min(t + d, T)
                if d > 0:
                    s = a + lp[t, u, 0] + lp[t, u, 2 + di]
                    if s > delta[nt, u]:
                        delta[nt, u] = s
                        back[nt][u] = (t, u, di, False)
                if u < U:
                    s = a + lp[t, u, 1] + lp[t, u, 2 + di]
                    if s > delta[nt, u + 1]:
                        delta[nt, u + 1] = s
                        back[nt][u + 1] = (t, u, di, True)
    best = float(delta[T, U])
    if not np.isfinite(best):
        raise ValueError(f"no finite path to ({T}, {U})")
    steps = []
    t, u = T, U
    while (t, u) != (0, 0):
        step = back[t][u]
        if step is None:
            raise AssertionError(f"broken back-pointer at ({t}, {u})")
        steps.append(step)
        t, u = step[0], step[1]
    steps.reverse()
    return best, steps


def word_of_token(pieces: list[str]) -> list[int]:
    """Word index of each token: a new word starts at a piece beginning with ▁ (and at token 0)."""
    out, w = [], -1
    for i, p in enumerate(pieces):
        if i == 0 or p.startswith(WORD_START):
            w += 1
        out.append(w)
    return out


def word_scores(lp: np.ndarray, pieces: list[str]) -> list[tuple[str, float]]:
    """[(word text, summed token emission + duration log-prob)] along the Viterbi path."""
    U = len(pieces)
    if U == 0:
        raise ValueError("no tokens")
    _, steps = viterbi(lp, U)
    words = word_of_token(pieces)
    n = words[-1] + 1
    texts = [""] * n
    for p, w in zip(pieces, words):
        texts[w] += p.replace(WORD_START, "")
    scores = [0.0] * n
    lp64 = lp.astype(np.float64)
    for t, u, di, is_token in steps:
        if is_token:
            scores[words[u]] += lp64[t, u, 1] + lp64[t, u, 2 + di]
    return [(w, float(s)) for w, s in zip(texts, scores)]
