"""Parity for joint_lp.onnx: the joiner's normaliser moved into an ONNX graph must give
the same candidate logProb as the numpy reference (spikes/hearing-eval/onnx_scorer.py).

Run: cd tools/hearing && ../../spikes/hearing-eval/.venv/bin/python -m pytest -q
"""

import json
import os
import sys
from pathlib import Path

import numpy as np
import pytest

# The reference resolves its tokenizer with hf_hub_download inside OnnxParakeet(). With
# HF_HUB_OFFLINE it reads the local HF cache and never touches the network; if the file is
# not cached it raises rather than downloading.
os.environ["HF_HUB_OFFLINE"] = "1"

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
SPIKE = REPO / "spikes" / "hearing-eval"
sys.path.insert(0, str(SPIKE))
sys.path.insert(0, str(HERE))

import onnxruntime as ort  # noqa: E402
import soundfile as sf  # noqa: E402

import make_joint_lp  # noqa: E402
import onnx_scorer as ref  # noqa: E402

GRAPH = make_joint_lp.ASSET
TAKES = sorted((SPIKE / "data" / "oli").glob("*.wav")) + sorted((SPIKE / "data" / "tts-joana").glob("*.wav"))


def lp_log_prob(lp: np.ndarray, U: int) -> float:
    """The TDT forward recursion over lp [T, U+1, 7], as Parakeet.kt's logProb runs it."""
    T = lp.shape[0]
    lp = lp.astype(np.float64)
    alpha = np.full((T + 1, U + 1), -np.inf)
    alpha[0, 0] = 0.0
    for t in range(T):
        for u in range(U + 1):
            a = alpha[t, u]
            if a == -np.inf:
                continue
            for di, d in enumerate(ref.DURATIONS):
                nt = min(t + d, T)
                if d > 0:
                    alpha[nt, u] = np.logaddexp(alpha[nt, u], a + lp[t, u, 0] + lp[t, u, 2 + di])
                if u < U:
                    alpha[nt, u + 1] = np.logaddexp(alpha[nt, u + 1], a + lp[t, u, 1] + lp[t, u, 2 + di])
    return float(alpha[T, U])


@pytest.fixture(scope="module")
def model():
    return ref.OnnxParakeet()


@pytest.fixture(scope="module")
def graph():
    assert GRAPH.exists(), f"missing {GRAPH}: run make_joint_lp.py"
    return ort.InferenceSession(str(GRAPH), providers=["CPUExecutionProvider"])


def graph_lp(model, graph, enc, text):
    ys = model.sp.encode(text)
    dec, _ = model.decode([ref.BLANK] + ys)
    logits = model.joiner.run(None, {"encoder_outputs": enc, "decoder_outputs": dec})[0]  # (1, T, U+1, 8198)
    targets = np.array(ys + [ref.BLANK], dtype=np.int64)
    (lp,) = graph.run(None, {"logits": logits, "targets": targets})
    return lp, ys, logits


def load(wav: Path):
    text = json.loads(wav.with_suffix(".json").read_text())["said"]
    audio, rate = sf.read(str(wav), dtype="float32")
    assert rate == ref.SR, wav
    return audio, text


def test_takes_found():
    assert len(TAKES) == 25, TAKES  # 15 oli + 10 tts-joana at the time of writing


def test_shapes(model, graph):
    audio, text = load(TAKES[0])
    enc = model.encode(audio)
    lp, ys, logits = graph_lp(model, graph, enc, text)
    assert lp.dtype == np.float32
    assert lp.shape == (enc.shape[2], len(ys) + 1, 7)
    assert logits.shape[1:3] == lp.shape[:2]


@pytest.mark.parametrize("wav", TAKES, ids=[f"{w.parent.name}/{w.stem}" for w in TAKES])
def test_matches_exact_logprob(model, graph, wav):
    audio, text = load(wav)
    enc = model.encode(audio)
    a = model.log_prob(enc, text)
    lp, ys, _ = graph_lp(model, graph, enc, text)
    b = lp_log_prob(lp, len(ys))
    assert np.isfinite(a) and np.isfinite(b)
    assert abs(a - b) < 1e-3, (wav.name, a, b)


def test_rebuild_is_identical(tmp_path):
    out = tmp_path / "joint_lp.onnx"
    make_joint_lp.write(out)
    assert out.read_bytes() == GRAPH.read_bytes()
