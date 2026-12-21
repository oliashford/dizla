"""dizla-9rk, phone-port reference: candidate scoring using the exact int8 ONNX files the
Pixel runs, with NeMo-style features written out by hand (numpy only). The Kotlin port must
match this file number for number.

Validation:
  1. greedy decoding through these ONNX files + these features must reproduce the sherpa-onnx
     transcripts (sherpa computes features itself), which shows the features are right;
  2. candidate scoring must pick what was actually said, as candidates.py did on the Mac model.

Usage: .venv/bin/python onnx_scorer.py
"""

import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
import sentencepiece as spm
import soundfile as sf
from huggingface_hub import hf_hub_download

ROOT = Path(__file__).parent
MODEL = ROOT / "models" / "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
VOCAB = 8192
BLANK = VOCAB
DURATIONS = [0, 1, 2, 3, 4]

# NeMo AudioToMelSpectrogramPreprocessor settings for parakeet-tdt-0.6b-v3 (from the model config).
SR, N_FFT, WIN, HOP, N_MELS, PREEMPH = 16000, 512, 400, 160, 128, 0.97
LOG_GUARD = 2.0**-24  # NeMo log_zero_guard_value default
STD_EPS = 1e-5  # NeMo normalize_batch CONSTANT


def slaney_mel_filterbank() -> np.ndarray:
    """librosa.filters.mel(sr=16000, n_fft=512, n_mels=128, htk=False, norm='slaney'): (128, 257)."""
    f_sp, min_log_hz = 200.0 / 3, 1000.0
    min_log_mel, logstep = min_log_hz / f_sp, np.log(6.4) / 27.0

    def hz_to_mel(hz):
        hz = np.asarray(hz, dtype=np.float64)
        return np.where(hz >= min_log_hz, min_log_mel + np.log(np.maximum(hz, 1e-10) / min_log_hz) / logstep, hz / f_sp)

    def mel_to_hz(m):
        return np.where(m >= min_log_mel, min_log_hz * np.exp(logstep * (m - min_log_mel)), f_sp * m)

    fft_hz = np.fft.rfftfreq(N_FFT, d=1.0 / SR)
    edges = mel_to_hz(np.linspace(hz_to_mel(0.0), hz_to_mel(SR / 2), N_MELS + 2))
    widths = np.diff(edges)
    ramps = np.subtract.outer(edges, fft_hz)
    lower = -ramps[:-2] / widths[:-1, None]
    upper = ramps[2:] / widths[1:, None]
    weights = np.maximum(0, np.minimum(lower, upper))
    weights *= (2.0 / (edges[2:] - edges[:-2]))[:, None]
    return weights.astype(np.float32)


MEL = slaney_mel_filterbank()
# torch.hann_window(400, periodic=False), centred inside the 512-point FFT frame like torch.stft does.
_w = np.hanning(WIN).astype(np.float64)
WINDOW = np.zeros(N_FFT)
WINDOW[(N_FFT - WIN) // 2 : (N_FFT - WIN) // 2 + WIN] = _w


def features(audio: np.ndarray) -> np.ndarray:
    """(128, T) float32 log-mel, per-feature normalised, as NeMo computes it (no dither)."""
    x = audio.astype(np.float64)
    x = np.concatenate([x[:1], x[1:] - PREEMPH * x[:-1]])
    pad = N_FFT // 2
    x = np.pad(x, (pad, pad), mode="constant")  # torch.stft(center=True, pad_mode="constant")
    n_frames = 1 + (len(x) - N_FFT) // HOP
    frames = np.lib.stride_tricks.as_strided(x, shape=(n_frames, N_FFT), strides=(x.strides[0] * HOP, x.strides[0]))
    spec = np.fft.rfft(frames * WINDOW, axis=1)
    power = spec.real**2 + spec.imag**2
    mel = np.log(MEL.astype(np.float64) @ power.T + LOG_GUARD)
    valid = len(audio) // HOP + 1  # NeMo's feature length; frames past it are padding
    mel = mel[:, :valid]
    mean = mel.mean(axis=1, keepdims=True)
    std = mel.std(axis=1, ddof=1, keepdims=True) + STD_EPS
    return ((mel - mean) / std).astype(np.float32)


class OnnxParakeet:
    def __init__(self, threads: int = 4):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        load = lambda f: ort.InferenceSession(str(MODEL / f), opts, providers=["CPUExecutionProvider"])
        self.encoder, self.decoder, self.joiner = load("encoder.int8.onnx"), load("decoder.int8.onnx"), load("joiner.int8.onnx")
        self.sp = spm.SentencePieceProcessor(model_file=hf_hub_download("mlx-community/parakeet-tdt-0.6b-v3", "tokenizer.model"))

    def encode(self, audio: np.ndarray) -> np.ndarray:
        f = features(audio)[None]
        out, _ = self.encoder.run(None, {"audio_signal": f, "length": np.array([f.shape[2]], dtype=np.int64)})
        return out  # (1, 1024, T')

    def decode(self, tokens: list[int], state=None):
        """Prediction network over [tokens]; returns (outputs (1,640,len), (h, c))."""
        h, c = state if state is not None else (np.zeros((2, 1, 640), np.float32), np.zeros((2, 1, 640), np.float32))
        out, _, h2, c2 = self.decoder.run(None, {
            "targets": np.array([tokens], dtype=np.int32),
            "target_length": np.array([len(tokens)], dtype=np.int32),
            "states.1": h, "onnx::Slice_3": c,
        })
        return out, (h2, c2)

    def greedy(self, enc: np.ndarray) -> str:
        T = enc.shape[2]
        dec, state = self.decode([BLANK])
        tokens, t, stuck = [], 0, 0
        while t < T:
            logits = self.joiner.run(None, {"encoder_outputs": enc[:, :, t : t + 1], "decoder_outputs": dec})[0][0, 0, 0]
            tok = int(np.argmax(logits[: BLANK + 1]))
            d = DURATIONS[int(np.argmax(logits[BLANK + 1 :]))]
            if tok != BLANK:
                tokens.append(tok)
                dec, state = self.decode([tok], state)
            t += d
            stuck = stuck + 1 if d == 0 else 0
            if stuck >= 10:
                t, stuck = t + 1, 0
        return self.sp.decode(tokens)

    def log_prob(self, enc: np.ndarray, text: str) -> float:
        ys = self.sp.encode(text)
        dec, _ = self.decode([BLANK] + ys)  # (1, 640, U+1)
        joint = self.joiner.run(None, {"encoder_outputs": enc, "decoder_outputs": dec})[0][0]  # (T, U+1, 8198)
        tok = joint[..., : BLANK + 1].astype(np.float64)
        tok -= np.logaddexp.reduce(tok, axis=-1, keepdims=True)
        dur = joint[..., BLANK + 1 :].astype(np.float64)
        dur -= np.logaddexp.reduce(dur, axis=-1, keepdims=True)
        T, U = tok.shape[0], len(ys)
        alpha = np.full((T + 1, U + 1), -np.inf)
        alpha[0, 0] = 0.0
        for t in range(T):
            for u in range(U + 1):
                a = alpha[t, u]
                if a == -np.inf:
                    continue
                for di, d in enumerate(DURATIONS):
                    nt = min(t + d, T)
                    if d > 0:
                        alpha[nt, u] = np.logaddexp(alpha[nt, u], a + tok[t, u, BLANK] + dur[t, u, di])
                    if u < U:
                        alpha[nt, u + 1] = np.logaddexp(alpha[nt, u + 1], a + tok[t, u, ys[u]] + dur[t, u, di])
        return float(alpha[T, U])


def main() -> None:
    import sys

    sys.path.insert(0, str(ROOT))
    from candidates import PAIRS
    from score import sherpa_engine

    sherpa = sherpa_engine()
    m = OnnxParakeet()
    agree = total = right = scored = 0
    for meta_path in sorted((ROOT / "data").glob("*/*.json")):
        meta = json.loads(meta_path.read_text())
        wav = meta_path.with_suffix(".wav")
        audio, rate = sf.read(str(wav), dtype="float32")
        assert rate == SR, wav
        enc = m.encode(audio)
        mine, ref = m.greedy(enc).strip(), sherpa(wav).strip()
        total += 1
        agree += mine == ref
        line = f"{meta_path.stem:16} greedy {'==' if mine == ref else '!='} sherpa"
        if mine != ref:
            line += f"\n     mine  : {mine}\n     sherpa: {ref}"
        pair = PAIRS.get(meta["id"])
        if pair:
            lc, lv = m.log_prob(enc, pair[0]), m.log_prob(enc, pair[1])
            picked = "correct" if lc > lv else "variant"
            if meta["kind"] == "learner-error" or meta["id"] >= "p16" or meta["speaker"] != "oli":
                expected = "variant" if meta["kind"] == "learner-error" else "correct"
                scored += 1
                right += picked == expected
                line += f" | scoring picks {picked} (margin {abs(lc - lv):.2f}) {'OK' if picked == expected else 'WRONG'}"
            else:
                line += f" | scoring picks {picked} (margin {abs(lc - lv):.2f})"
        print(line)
    print(f"\ngreedy matches sherpa on {agree}/{total} takes; scoring correct on {right}/{scored} labelled takes")


if __name__ == "__main__":
    main()
