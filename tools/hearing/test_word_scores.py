"""Viterbi per-word scores (word_scores.py, the reference for Parakeet.kt logProbWithWords).

On Oli's learner-error takes, the target is the take's `correctForm` (what the app expects)
and the audio says the error (`said`). The weakest word of the target's best alignment
should be the slot where the two differ (research 2026-12-25-speech-tech-sentences.md §2B).

Run: cd tools/hearing && ../../spikes/hearing-eval/.venv/bin/python -m pytest -q
"""

import json

import numpy as np
import pytest

from test_joint_lp import SPIKE, graph, graph_lp, lp_log_prob, model  # noqa: F401  (fixtures)
import soundfile as sf
import onnx_scorer as ref
from word_scores import viterbi, word_of_token, word_scores

OLI = SPIKE / "data" / "oli"

# Take -> the word of correctForm that the error replaces (research §2B).
ERROR_SLOT = {"p16": "a", "p17": "O", "p18": "fui", "p19": "estou"}


def take(pid: str):
    meta = json.loads((OLI / f"oli_{pid}.json").read_text())
    audio, rate = sf.read(str(OLI / f"oli_{pid}.wav"), dtype="float32")
    assert rate == ref.SR
    return meta, audio


def strip(w: str) -> str:
    return w.strip(".,;:!?")


def test_word_split():
    assert word_of_token(["▁Eu", "▁est", "ou", "▁a", "."]) == [0, 1, 1, 2, 2]
    assert word_of_token(["x", "▁y"]) == [0, 1]  # token 0 always starts a word


def test_tie_rule_first_path_wins():
    # T=1, U=0: blank with any d > 0 lands on (1, 0). All durations equal: di=1 (first d > 0) wins.
    lp = np.zeros((1, 1, 7), dtype=np.float32)
    lp[0, 0, 0] = -1.0
    lp[0, 0, 2:] = np.log(0.2)
    best, steps = viterbi(lp, 0)
    assert steps == [(0, 0, 1, False)]
    assert best == pytest.approx(-1.0 + np.log(np.float32(0.2)))


@pytest.mark.parametrize("pid", sorted(ERROR_SLOT))
def test_weakest_word_is_error_slot(model, graph, pid):  # noqa: F811
    meta, audio = take(pid)
    assert meta["kind"] == "learner-error", meta
    assert strip(meta["said"]) != strip(meta["correctForm"])
    enc = model.encode(audio)
    lp, ys, _ = graph_lp(model, graph, enc, meta["correctForm"])
    pieces = [model.sp.id_to_piece(i) for i in ys]
    words = word_scores(lp, pieces)
    assert [strip(w) for w, _ in words] == strip(meta["correctForm"]).split(), words
    weakest = min(words, key=lambda ws: ws[1])
    assert strip(weakest[0]) == ERROR_SLOT[pid], (pid, words)


@pytest.mark.parametrize("pid", sorted(ERROR_SLOT))
def test_path_is_consistent(model, graph, pid):  # noqa: F811
    meta, audio = take(pid)
    enc = model.encode(audio)
    lp, ys, _ = graph_lp(model, graph, enc, meta["correctForm"])
    best, steps = viterbi(lp, len(ys))
    lp64 = lp.astype(np.float64)
    total = sum(lp64[t, u, 1 if tok else 0] + lp64[t, u, 2 + di] for t, u, di, tok in steps)
    assert total == pytest.approx(best, abs=1e-9)
    assert sum(1 for s in steps if s[3]) == len(ys)
    # One path can't beat the sum over all paths.
    assert best <= lp_log_prob(lp, len(ys)) + 1e-9
