"""Builds joint_lp.onnx: the Parakeet TDT joiner's normaliser as a small ONNX graph.

Inputs:
  logits  float32 [1, T, U1, 8198]  the joiner's `outputs`
  targets int64   [U1]              next token at each decoder position (last is 8192, blank)
Output:
  lp      float32 [T, U1, 7]        [log P(blank), log P(targets[u]), log P(dur 0..4)]

Token and blank are normalised over logits 0..8192 (ReduceLogSumExp); durations are
LogSoftmax over 8193..8197. The output is deterministic: rebuilding gives identical bytes.

Usage: ../../spikes/hearing-eval/.venv/bin/python make_joint_lp.py [out.onnx]
"""

import sys
from pathlib import Path

import onnx
from onnx import TensorProto, helper

REPO = Path(__file__).resolve().parent.parent.parent
ASSET = REPO / "app" / "modules" / "voice-lab" / "android" / "src" / "main" / "assets" / "joint_lp.onnx"

VOCAB = 8192
BLANK = VOCAB  # token block is 0..8192 inclusive
JOINT = 8198  # 8193 token logits + 5 duration logits
OPSET = 17
IR_VERSION = 8  # lowest IR that carries opset 17; keeps the asset loadable by older runtimes


def const(name: str, values: list[int]) -> onnx.NodeProto:
    return helper.make_node(
        "Constant", [], [name], value=helper.make_tensor(name, TensorProto.INT64, [len(values)], values)
    )


def build() -> onnx.ModelProto:
    nodes = [
        const("tok_start", [0]),
        const("tok_end", [BLANK + 1]),
        const("blank_start", [BLANK]),
        const("dur_start", [BLANK + 1]),
        const("dur_end", [JOINT]),
        const("axis3", [3]),
        const("axis0", [0]),
        const("idx_shape", [1, 1, -1, 1]),
        # Token block 0..8192 and its log-normaliser, [1, T, U1, 1].
        helper.make_node("Slice", ["logits", "tok_start", "tok_end", "axis3"], ["tok"]),
        helper.make_node("ReduceLogSumExp", ["tok"], ["tok_norm"], axes=[3], keepdims=1),
        # log P(blank).
        helper.make_node("Slice", ["logits", "blank_start", "tok_end", "axis3"], ["blank_logit"]),
        helper.make_node("Sub", ["blank_logit", "tok_norm"], ["blank_lp"]),
        # log P(targets[u]): gather each position's target from the token block.
        helper.make_node("Reshape", ["targets", "idx_shape"], ["idx"]),
        helper.make_node("Shape", ["tok_norm"], ["idx_full_shape"]),
        helper.make_node("Expand", ["idx", "idx_full_shape"], ["idx_full"]),
        helper.make_node("GatherElements", ["tok", "idx_full"], ["tgt_logit"], axis=3),
        helper.make_node("Sub", ["tgt_logit", "tok_norm"], ["tgt_lp"]),
        # Durations 0..4.
        helper.make_node("Slice", ["logits", "dur_start", "dur_end", "axis3"], ["dur"]),
        helper.make_node("LogSoftmax", ["dur"], ["dur_lp"], axis=3),
        helper.make_node("Concat", ["blank_lp", "tgt_lp", "dur_lp"], ["lp4"], axis=3),
        helper.make_node("Squeeze", ["lp4", "axis0"], ["lp"]),
    ]
    graph = helper.make_graph(
        nodes,
        "joint_lp",
        [
            helper.make_tensor_value_info("logits", TensorProto.FLOAT, [1, "T", "U1", JOINT]),
            helper.make_tensor_value_info("targets", TensorProto.INT64, ["U1"]),
        ],
        [helper.make_tensor_value_info("lp", TensorProto.FLOAT, ["T", "U1", 7])],
    )
    model = helper.make_model(
        graph,
        producer_name="dizla tools/hearing/make_joint_lp.py",
        opset_imports=[helper.make_opsetid("", OPSET)],
    )
    model.ir_version = IR_VERSION
    onnx.checker.check_model(model, full_check=True)
    return model


def write(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(build().SerializeToString(deterministic=True))


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ASSET
    write(out)
    print(f"wrote {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
