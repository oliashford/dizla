"""Drop the candidate sentences and dialogues of a v2 pack that fail validate_packs.py's gates.

Usage: python prune_pack.py <dictionary.db> <candidates.json> <out.json> [context.json...]

context.json files are the other packs in the run (earlier core units, for
known-plus-one and teaches). Writes the pack, with every failing sentence and
every dialogue with a failing line removed, to out.json, then prints
"kept K of N" (sentences), "kept D of M dialogues" when the pack has
dialogues, one "<gate>: <count>" line per gate in GATES order, and one
"warning: ..." line per warning on the pruned pack (an item left with fewer
than 3 sentences, você). A rejected sentence or dialogue counts once under
each gate it fails, so the counts can add up to more than the rejections.

The pack's items and keys must already be valid (validate_packs.py): a pack
with errors outside its sentences and dialogues is refused, nothing is
written, and the exit code is 1. Bad arguments or a missing file exit 2.
"""
import json
import sqlite3
import sys
from collections.abc import Sequence
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # also under python -I
from validate_packs import (  # noqa: E402
    GATES, _dialogue_errors, _sentence_errors, known_lexicon, validate, warnings,
)


def _gate(error: str) -> str:
    gate = error.partition(":")[0]
    if gate not in GATES:
        raise AssertionError(f"validator error without a gate prefix: {error!r}")
    return gate


def prune(pack: dict, db: sqlite3.Connection, context: Sequence[dict]) -> tuple[dict, dict[str, int]]:
    """(pack without its failing sentences and dialogues, rejections per gate).

    context is the other packs in the run. The input pack is not changed.
    Raises ValueError, listing the errors, if the pack has errors outside its
    sentences and dialogues (its keys, items, or a bad sentences/dialogues value).
    """
    if not isinstance(pack, dict):
        raise ValueError(f"shape: pack is a {type(pack).__name__}, not an object")
    lexicon = known_lexicon(pack, db, context)
    base = {k: v for k, v in pack.items() if k not in ("sentences", "dialogues")}
    whole = validate(base, db, context)
    located = {}
    for key, check in (("sentences", _sentence_errors), ("dialogues", _dialogue_errors)):
        if key in pack:
            found = check(pack, db, context, lexicon)
            whole += [e for n, e in found if n is None]
            located[key] = found
    if whole:
        raise ValueError("the pack has errors outside its sentences and dialogues:\n" + "\n".join(whole))
    counts = dict.fromkeys(GATES, 0)
    kept = dict(pack)
    for key, found in located.items():
        failed: dict[int, set[str]] = {}
        for n, e in found:
            failed.setdefault(n, set()).add(_gate(e))
        for gates in failed.values():
            for gate in gates:
                counts[gate] += 1
        kept[key] = [entry for n, entry in enumerate(pack[key]) if n not in failed]
    return kept, counts


def _load(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ValueError(f"{path.name}: can't read the pack: {e}") from e


def main(argv: list[str]) -> int:
    if len(argv) < 4:
        print("usage: python prune_pack.py <dictionary.db> <candidates.json> <out.json> [context.json...]",
              file=sys.stderr)
        return 2
    db_path, src, out = Path(argv[1]), Path(argv[2]), Path(argv[3])
    missing = [p for p in (db_path, src, *map(Path, argv[4:])) if not p.is_file()]
    if missing:
        print(f"not found: {', '.join(map(str, missing))}", file=sys.stderr)
        return 2
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        pack = _load(src)
        context = [_load(Path(name)) for name in argv[4:]]
        bad = [Path(name).name for name, p in zip(argv[4:], context) if not isinstance(p, dict)]
        if bad:
            raise ValueError(f"context packs that are not objects: {', '.join(bad)}")
        try:
            kept, counts = prune(pack, db, context)
        except ValueError as e:
            raise ValueError(f"{src.name}: {e}") from e
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1
    finally:
        db.close()
    out.write_text(json.dumps(kept, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    sentences, kept_sentences = pack.get("sentences"), kept.get("sentences")
    print(f"kept {len(kept_sentences or [])} of {len(sentences or [])}")
    if "dialogues" in pack:
        print(f"kept {len(kept['dialogues'])} of {len(pack['dialogues'])} dialogues")
    for gate in GATES:
        print(f"{gate}: {counts[gate]}")
    for w in warnings(kept, context):
        print(f"warning: {w}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
