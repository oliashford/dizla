"""Phase 0 hearing test, step 2 (dizla-99w): score offline pt-PT recognisers on the Mac.

Reads data/<speaker>/<speaker>_<id>.wav + .json (pulled from the voice-test app),
runs each engine, prints transcripts and word error rate (WER), writes results/<engine>.json.

Normalisation for WER: lower-case, punctuation removed, hyphens -> spaces, accents KEPT
(an accent is a real spelling/pronunciation difference in Portuguese).

Usage: .venv/bin/python score.py [parakeet] [camoes]
"""

import json
import re
import sys
import time
from pathlib import Path

import jiwer

ROOT = Path(__file__).parent
DATA = ROOT / "data"
RESULTS = ROOT / "results"


def normalise(text: str) -> str:
    text = text.lower().replace("-", " ")
    text = re.sub(r"[^\w\s]", " ", text)  # \w is Unicode-aware, so accented letters survive
    return re.sub(r"\s+", " ", text).strip()


def load_takes() -> list[dict]:
    takes = []
    for meta_path in sorted(DATA.glob("*/*.json")):
        meta = json.loads(meta_path.read_text())
        wav = meta_path.with_suffix(".wav")
        if not wav.exists() or wav.stat().st_size <= 44:
            raise SystemExit(f"missing or empty audio for {meta_path.name}")
        takes.append({**meta, "wav": wav})
    if not takes:
        raise SystemExit(f"no takes found under {DATA}")
    return takes


def parakeet_engine():
    from parakeet_mlx import from_pretrained

    model = from_pretrained("mlx-community/parakeet-tdt-0.6b-v3")
    return lambda wav: model.transcribe(str(wav)).text


def camoes_engine():
    import soundfile as sf
    import torch
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    repo = "inesc-id/WhisperLv3-FT"
    processor = WhisperProcessor.from_pretrained(repo)
    model = WhisperForConditionalGeneration.from_pretrained(repo, torch_dtype=torch.float16).to("mps").eval()

    def run(wav: Path) -> str:
        audio, rate = sf.read(str(wav), dtype="float32")
        if rate != 16000:
            raise ValueError(f"{wav.name}: expected 16000 Hz, got {rate}")
        features = processor(audio, sampling_rate=rate, return_tensors="pt").input_features.to("mps", torch.float16)
        with torch.no_grad():
            ids = model.generate(features, language="portuguese", task="transcribe")
        return processor.batch_decode(ids, skip_special_tokens=True)[0]

    return run


def sherpa_engine():
    """The exact int8 model files the phone will run (sherpa-onnx, CPU, 4 threads)."""
    import soundfile as sf
    import sherpa_onnx

    d = ROOT / "models" / "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
    recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(d / "encoder.int8.onnx"),
        decoder=str(d / "decoder.int8.onnx"),
        joiner=str(d / "joiner.int8.onnx"),
        tokens=str(d / "tokens.txt"),
        model_type="nemo_transducer",
        num_threads=4,
    )

    def run(wav: Path) -> str:
        audio, rate = sf.read(str(wav), dtype="float32")
        stream = recognizer.create_stream()
        stream.accept_waveform(rate, audio)
        recognizer.decode_stream(stream)
        return stream.result.text

    return run


ENGINES = {"parakeet": parakeet_engine, "camoes": camoes_engine, "sherpa": sherpa_engine}


def main(names: list[str]) -> None:
    takes = load_takes()
    RESULTS.mkdir(exist_ok=True)
    for name in names:
        print(f"\n=== {name}: loading model")
        t0 = time.perf_counter()
        transcribe = ENGINES[name]()
        print(f"loaded in {time.perf_counter() - t0:.1f} s")
        transcribe(takes[0]["wav"])  # warm-up, so the first timing isn't dominated by compilation

        rows = []
        for take in takes:
            t0 = time.perf_counter()
            hyp = transcribe(take["wav"]).strip()
            secs = time.perf_counter() - t0
            ref_n, hyp_n = normalise(take["said"]), normalise(hyp)
            wer = jiwer.wer(ref_n, hyp_n)
            rows.append({
                "speaker": take["speaker"], "id": take["id"], "kind": take["kind"],
                "said": take["said"], "heard": hyp, "wer": wer,
                "audio_sec": take["durationSec"], "decode_sec": secs,
                "correctForm": take.get("correctForm"),
            })
            print(f"{take['speaker']}_{take['id']}  WER {wer:5.1%}  {secs:5.2f}s for {take['durationSec']:.1f}s audio")
            print(f"   said : {take['said']}")
            print(f"   heard: {hyp}")

        correct = [r for r in rows if r["kind"] == "correct"]
        if correct:
            refs = [normalise(r["said"]) for r in correct]
            hyps = [normalise(r["heard"]) for r in correct]
            print(f"--- {name}: corpus WER on {len(correct)} correct phrases = {jiwer.wer(refs, hyps):.1%}")
        errors = [r for r in rows if r["kind"] == "learner-error"]
        if errors:
            kept = sum(normalise(r["heard"]) == normalise(r["said"]) for r in errors)
            print(f"--- {name}: learner errors kept verbatim {kept}/{len(errors)}")
        else:
            print(f"--- {name}: no learner-error phrases recorded; error preservation not measured")
        (RESULTS / f"{name}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    selected = sys.argv[1:] or list(ENGINES)
    unknown = [n for n in selected if n not in ENGINES]
    if unknown:
        raise SystemExit(f"unknown engine(s): {unknown}; choose from {list(ENGINES)}")
    main(selected)
