"""dizla-9rk: stop Parakeet "correcting" learners and drifting to other languages.

Two techniques, tested on the recorded takes (Mac, parakeet-mlx, same v3 weights as the phone):

1. Portuguese-script greedy decoding: the normal greedy TDT decoder, but every vocabulary
   piece containing non-Latin letters (Cyrillic, Greek, ...) is masked out, so the output
   can only be written in Latin script.

2. Candidate scoring: instead of asking "what was said?", compute the exact log-probability
   of each candidate sentence given the audio (TDT forward algorithm over all timings),
   and pick the best. Per-word verdicts come from scoring variants that differ only in
   one word slot.

Usage: .venv/bin/python candidates.py
"""

import difflib
import json
import math
import unicodedata
from pathlib import Path

import mlx.core as mx
import numpy as np
import sentencepiece as spm
from huggingface_hub import hf_hub_download
from parakeet_mlx import from_pretrained
from parakeet_mlx.audio import get_logmel, load_audio

ROOT = Path(__file__).parent
REPO = "mlx-community/parakeet-tdt-0.6b-v3"

# Minimal pairs per phrase: (correct sentence, likely learner variant).
# p16-p20 are the deliberate-error recordings, p21-p25 the same sentences said correctly.
PAIRS = {
    "p02": ("Vou precisar de mais tempo para terminar este trabalho.", "Vou precisa de mais tempo para terminar este trabalho."),
    "p03": ("Vou deitar-me cedo esta noite porque estou cansado.", "Vou deixar-me cedo esta noite porque estou cansado."),
    "p04": ("Onde é que estacionaste o carro?", "Onde é que estacionaste o caro?"),
    "p16": ("Eu estou a fazer o jantar agora.", "Eu estou fazendo o jantar agora."),
    "p17": ("O problema é muito grande.", "A problema é muito grande."),
    "p18": ("Ontem eu fui ao supermercado.", "Ontem eu vai ao supermercado."),
    "p19": ("Eu estou cansado hoje.", "Eu sou cansado hoje."),
    "p20": ("Nós vamos encontrar-nos amanhã.", "Nós vamos se encontrar amanhã."),
}
PAIRS.update({f"p{int(k[1:]) + 5}": v for k, v in PAIRS.items() if 16 <= int(k[1:]) <= 20})


class Scorer:
    def __init__(self):
        self.model = from_pretrained(REPO, dtype=mx.float32)
        self.sp = spm.SentencePieceProcessor(model_file=hf_hub_download(REPO, "tokenizer.model"))
        vocab = self.model.vocabulary
        if self.sp.get_piece_size() != len(vocab):
            raise SystemExit("tokenizer and model vocabulary differ")
        self.blank = len(vocab)
        self.durations = self.model.durations
        mask = np.zeros(len(vocab) + 1, dtype=np.float32)
        for i, piece in enumerate(vocab):
            if any(ch.isalpha() and "LATIN" not in unicodedata.name(ch, "") for ch in piece):
                mask[i] = -np.inf
        self.latin_mask = mx.array(mask)

    def features(self, wav: Path) -> mx.array:
        cfg = self.model.preprocessor_config
        mel = get_logmel(load_audio(wav, cfg.sample_rate, mx.float32), cfg)
        if mel.ndim == 2:  # same rule as ParakeetTDT.generate
            mel = mx.expand_dims(mel, 0)
        feats, _ = self.model.encoder(mel)
        mx.eval(feats)
        return feats

    def greedy(self, feats: mx.array, latin_only: bool) -> str:
        """Same rule as parakeet_mlx ParakeetTDT.decode_greedy, optionally with the script mask."""
        m, T = self.model, feats.shape[1]
        tokens, last, state, t, emitted = [], None, None, 0, 0
        while t < T:
            out, (h, c) = m.decoder(mx.array([[last]]) if last is not None else None, state)
            joint = m.joint(feats[:, t : t + 1], out)[0, 0, 0]
            logits = joint[: self.blank + 1]
            if latin_only:
                logits = logits + self.latin_mask
            tok = int(mx.argmax(logits))
            d = self.durations[int(mx.argmax(joint[self.blank + 1 :]))]
            if tok != self.blank:
                tokens.append(tok)
                last, state = tok, (h, c)
            t += d
            emitted = emitted + 1 if d == 0 else 0
            if emitted >= 10:  # same anti-stall guard idea as the library's max_symbols
                t, emitted = t + 1, 0
        return self.sp.decode(tokens)

    def log_prob(self, feats: mx.array, text: str) -> float:
        """log P(text | audio): TDT forward algorithm summed over every token/duration path."""
        m = self.model
        ys = self.sp.encode(text)
        # One token at a time, as decode_greedy does (the LSTM state shape is per single step).
        out, state = m.decoder(None, None)
        steps = [out]
        for y in ys:
            out, state = m.decoder(mx.array([[y]]), state)
            steps.append(out)
        pred = mx.concatenate(steps, axis=1)
        joint = m.joint(feats, pred)[0]  # (T, U+1, V+1+D)
        tok = np.array(joint[..., : self.blank + 1] - mx.logsumexp(joint[..., : self.blank + 1], axis=-1, keepdims=True))
        dur = np.array(joint[..., self.blank + 1 :] - mx.logsumexp(joint[..., self.blank + 1 :], axis=-1, keepdims=True))
        T, U = tok.shape[0], len(ys)
        alpha = np.full((T + 1, U + 1), -np.inf)
        alpha[0, 0] = 0.0
        for t in range(T):
            for u in range(U + 1):
                a = alpha[t, u]
                if a == -np.inf:
                    continue
                for di, d in enumerate(self.durations):
                    nt = min(t + d, T)
                    if d > 0:  # blank: advance time only
                        alpha[nt, u] = np.logaddexp(alpha[nt, u], a + tok[t, u, self.blank] + dur[t, u, di])
                    if u < U:  # emit the next token (duration 0 allowed)
                        alpha[nt, u + 1] = np.logaddexp(alpha[nt, u + 1], a + tok[t, u, ys[u]] + dur[t, u, di])
        return float(alpha[T, U])


def word_slots(a: str, b: str) -> list[tuple[str, str, str]]:
    """Word spans where sentence b differs from a: (a_span, b_span, b_sentence_with_only_this_change)."""
    wa, wb = a.split(), b.split()
    slots = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(a=wa, b=wb).get_opcodes():
        if op != "equal":
            variant = " ".join(wa[:i1] + wb[j1:j2] + wa[i2:])
            slots.append((" ".join(wa[i1:i2]), " ".join(wb[j1:j2]), variant))
    return slots


def main() -> None:
    s = Scorer()
    rows = []
    for meta_path in sorted((ROOT / "data").glob("*/*.json")):
        meta = json.loads(meta_path.read_text())
        wav = meta_path.with_suffix(".wav")
        feats = s.features(wav)
        name = meta_path.stem
        free = s.greedy(feats, latin_only=False)
        latin = s.greedy(feats, latin_only=True)
        print(f"\n{name}  said (script): {meta['said']}")
        print(f"   free greedy : {free}")
        if latin != free:
            print(f"   latin-only  : {latin}")
        pair = PAIRS.get(meta["id"])
        if not pair:
            continue
        correct, variant = pair
        expected = "variant" if meta["kind"] == "learner-error" else "correct"
        lp_c, lp_v = s.log_prob(feats, correct), s.log_prob(feats, variant)
        picked = "correct" if lp_c > lp_v else "variant"
        print(f"   scoring: correct {lp_c:8.2f} | variant {lp_v:8.2f} -> picks {picked.upper()} (margin {abs(lp_c - lp_v):.2f})"
              f"{'' if meta['speaker'] == 'oli' and meta['kind'] == 'correct' and meta['id'] < 'p16' else f'  expected {expected}'}")
        for a_span, b_span, variant_sentence in word_slots(correct, variant):
            lp_slot = s.log_prob(feats, variant_sentence)
            winner = a_span if lp_c > lp_slot else b_span
            print(f"   word slot '{a_span}' vs '{b_span}': heard '{winner}' (margin {abs(lp_c - lp_slot):.2f})")
        rows.append({"take": name, "free": free, "latin": latin, "lp_correct": lp_c, "lp_variant": lp_v, "picked": picked, "expected": expected})
    (ROOT / "results").mkdir(exist_ok=True)
    (ROOT / "results" / "candidates.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
