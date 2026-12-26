# Hearing tools

## joint_lp.onnx: the joiner's normaliser as a graph

`app/modules/voice-lab/android/src/main/assets/joint_lp.onnx` takes the Parakeet TDT
joiner's raw output and returns, per (t, u), exactly the three things the candidate
scorer's forward recursion needs (`Parakeet.kt` `logProb`: `blankLp`, `tokLp`, `durLp`).
The 8,193-way log-softmax then runs inside onnxruntime instead of in Kotlin.

- Inputs
  - `logits` float32 `[1, T, U1, 8198]`: the joiner's `outputs`.
  - `targets` int64 `[U1]`: the next token at each decoder position; the last is `8192` (blank).
- Output `lp` float32 `[T, U1, 7]` = `[log P(blank), log P(targets[u]), log P(dur 0..4)]`.
  - Token and blank are normalised over logits `0..8192` (`ReduceLogSumExp`).
  - Durations are `LogSoftmax` over `8193..8197`.
  - Column 1 at the last position (`u = U`) is the blank again and is not used by the recursion.

The graph is opset 17, IR version 8, 1,174 bytes, with no weights. It is built with
`onnx.helper` and serialised deterministically, so a rebuild gives a byte-identical file
(the test checks this).

## Setup

The tools use the spike venv. `onnx` and `pytest` were added to it for this:

```bash
uv pip install -p spikes/hearing-eval/.venv/bin/python onnx pytest
```

Versions used: onnx 1.24.0, pytest 9.2.0, onnxruntime 1.32.0, numpy 2.5.5 (Python venv
has no `pip`; it is a `uv` venv).

## Rebuild

```bash
cd tools/hearing
../../spikes/hearing-eval/.venv/bin/python make_joint_lp.py        # writes the asset
../../spikes/hearing-eval/.venv/bin/python make_joint_lp.py out.onnx   # or anywhere else
```

## Test

```bash
cd tools/hearing
../../spikes/hearing-eval/.venv/bin/python -m pytest -q
```

`test_joint_lp.py` imports the reference scorer `spikes/hearing-eval/onnx_scorer.py` and, for
every take in `spikes/hearing-eval/data/oli/*.wav` and `data/tts-joana/*.wav` with the
script text from its `.json` (`said`), checks that logProb computed by the reference
(numpy float64 normalisation) and by joiner → `joint_lp.onnx` → the same recursion agree
within `1e-3`. It also checks `lp`'s shape and the byte-identical rebuild.

It needs the int8 model in `spikes/hearing-eval/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/`
and the tokenizer `mlx-community/parakeet-tdt-0.6b-v3/tokenizer.model` in the local Hugging Face
cache. The test sets `HF_HUB_OFFLINE=1`, so it never downloads; without the cached file it fails.

## Results (Mac, 2026-12-26)

- 28 tests pass in about 7 s.
- Parity over the 25 takes: largest logProb difference **5.9e-5** (limit 1e-3); largest
  per-element difference in `lp` against float64 normalisation **1.9e-5**.
- Timing on `oli_p03` (8.1 s take, logits `[1, 102, 20, 8198]`), best of 10, CPU provider:
  - normaliser in numpy float64 (the reference): **276 ms**
  - normaliser in `joint_lp.onnx`: **12 ms**
  - whole logProb (decoder + joiner + normaliser + recursion): reference 297 ms, graph path 33 ms
- These are Mac numbers. The phone's gain depends on the Kotlin side feeding the joiner's
  output tensor to this graph without copying it to the JVM.
