import json
import subprocess
import sys

import pytest

from prune_pack import prune
from test_validate_packs import HERE, core, db, dialogue, scenario, sentence, verb, word  # noqa: F401  (db is a fixture)
from validate_packs import GATES, validate

GOOD = sentence("Queria o pão.")
UNKNOWN_WORD = sentence("Queria o zzqqx.")  # zzqqx: not in the dictionary, and the one new word
TOO_LONG = sentence(" ".join(["pão"] * 16) + ".")


def candidates():
    return core(items=[word("o pão"), verb("querer")], sentences=[GOOD, UNKNOWN_WORD, TOO_LONG])


def test_prune_counts(db):
    kept, counts = prune(candidates(), db, [])
    assert kept["sentences"] == [GOOD]
    assert set(counts) == set(GATES)
    assert counts == {**{g: 0 for g in GATES}, "dictionary": 1, "band": 1}
    assert validate(kept, db) == []


def test_prune_counts_each_gate_a_sentence_fails(db):
    # One rejected sentence, two gates: it counts once under each.
    p = core(items=[word("o pão"), verb("querer")], sentences=[sentence("Queria o zzqqx " + "pão " * 14 + ".")])
    kept, counts = prune(p, db, [])
    assert kept["sentences"] == []
    assert counts["dictionary"] == 1 and counts["band"] == 1 and sum(counts.values()) == 2


def test_prune_does_not_change_its_input(db):
    p = candidates()
    before = json.dumps(p)
    prune(p, db, [])
    assert json.dumps(p) == before


def test_prune_teaches_frame_and_shape(db):
    p = core(items=[word("o pão"), verb("querer"), {"pt": "Queria ___, se faz favor.", "en": "x", "kind": "frame"}],
             sentences=[GOOD, sentence("Queria o pão.", teaches=["o paõ"]),
                        sentence("Queria o pão.", teaches=["Queria ___, se faz favor."]),
                        {"pt": "Queria o pão.", "en": "x"}])
    kept, counts = prune(p, db, [])
    assert kept["sentences"] == [GOOD]
    assert counts == {**{g: 0 for g in GATES}, "teaches": 1, "frame": 1, "shape": 1}


def test_prune_uses_context(db):
    u1 = core(id="u1", order=1, items=[word("a mesa")])
    p = core(id="u2", order=2, items=[word("o pão")], sentences=[sentence("Tenho uma mesa e o pão.")])
    kept, counts = prune(p, db, [u1])
    assert len(kept["sentences"]) == 1 and sum(counts.values()) == 0
    kept, counts = prune(p, db, [])
    assert kept["sentences"] == [] and counts["known"] == 1


def test_prune_drops_a_dialogue_with_a_failing_line_whole(db):
    good = dialogue(id="good")
    bad = dialogue(4, id="bad")
    bad["lines"][2]["pt"] = "Tenho uma mesa e um euro."  # mesa and euro both new
    s = scenario(items=[word("o pão")], dialogues=[good, bad])
    kept, counts = prune(s, db, [])
    assert kept["dialogues"] == [good]
    assert counts["known"] == 1 and sum(counts.values()) == 1
    assert validate(kept, db) == []


def test_prune_keeps_absent_keys_absent(db):
    kept, counts = prune(core(items=[word("o pão")]), db, [])
    assert "sentences" not in kept and "dialogues" not in kept
    assert counts == {g: 0 for g in GATES}


def test_prune_refuses_a_pack_with_errors_outside_its_sentences(db):
    for bad in (core(items=[word("o trem")], sentences=[GOOD]),
                {**candidates(), "sentences": "x"},
                core(items=[word("o pão")], dialogues=[dialogue()]),
                []):
        with pytest.raises(ValueError):
            prune(bad, db, [])


def run(*args):
    return subprocess.run([sys.executable, str(HERE / "prune_pack.py"), *map(str, args)],
                          capture_output=True, text=True)


def dbfile(db):
    return db.execute("PRAGMA database_list").fetchone()[2]


def test_cli(db, tmp_path):
    src, out = tmp_path / "test.json", tmp_path / "out" / "test.json"
    out.parent.mkdir()
    src.write_text(json.dumps(candidates(), ensure_ascii=False), encoding="utf-8")
    result = run(dbfile(db), src, out)
    assert result.returncode == 0, result.stdout + result.stderr
    lines = result.stdout.splitlines()
    assert lines[0] == "kept 1 of 3"
    assert lines[1:1 + len(GATES)] == [f"{g}: {n}" for g, n in
                                         {**{g: 0 for g in GATES}, "dictionary": 1, "band": 1}.items()]
    kept = json.loads(out.read_text(encoding="utf-8"))
    assert kept["sentences"] == [GOOD] and kept["items"] == candidates()["items"]


def test_cli_context_files(db, tmp_path):
    u1, src, out = tmp_path / "u1.json", tmp_path / "u2.json", tmp_path / "out.json"
    u1.write_text(json.dumps(core(id="u1", order=1, items=[word("a mesa")])), encoding="utf-8")
    src.write_text(json.dumps(core(id="u2", order=2, items=[word("o pão")],
                                   sentences=[sentence("Tenho uma mesa e o pão.")])), encoding="utf-8")
    result = run(dbfile(db), src, out, u1)
    assert result.returncode == 0 and result.stdout.startswith("kept 1 of 1\n"), result.stdout + result.stderr
    result = run(dbfile(db), src, out)
    assert result.returncode == 0 and result.stdout.startswith("kept 0 of 1\n"), result.stdout + result.stderr
    assert "known: 1" in result.stdout.splitlines()


def test_cli_fails_loud(db, tmp_path):
    out = tmp_path / "out.json"
    assert run().returncode == 2
    assert run(tmp_path / "missing.db", tmp_path / "x.json", out).returncode == 2
    bad_json = tmp_path / "bad.json"
    bad_json.write_text("{", encoding="utf-8")
    result = run(dbfile(db), bad_json, out)
    assert result.returncode == 1 and "bad.json" in result.stderr and "Traceback" not in result.stderr, result.stderr
    broken = tmp_path / "broken.json"
    broken.write_text(json.dumps(core(items=[word("o trem")], sentences=[GOOD])), encoding="utf-8")
    result = run(dbfile(db), broken, out)
    assert result.returncode == 1 and "trem" in result.stderr and "Traceback" not in result.stderr, result.stderr
    assert not out.exists()
