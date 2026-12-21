import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from build import build
from validate_packs import validate

HERE = Path(__file__).parent
FIXTURES = HERE / "fixtures"
REAL_DB = HERE / "data" / "dictionary.db"
TOPICS = HERE.parent.parent / "app-content" / "topics"


@pytest.fixture(scope="module")
def db(tmp_path_factory):
    # sample.jsonl (shared with test_build, whose counts depend on it) plus
    # packs_extra.jsonl (real kaikki lines only these tests need: ementa).
    tmp = tmp_path_factory.mktemp("packs")
    jsonl = tmp / "fixture.jsonl"
    jsonl.write_text(
        (FIXTURES / "sample.jsonl").read_text(encoding="utf-8")
        + (FIXTURES / "packs_extra.jsonl").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    out = tmp / "dictionary.db"
    build(jsonl, out)
    conn = sqlite3.connect(out)
    yield conn
    conn.close()


def pack(*items, id="test"):
    return {"id": id, "name": "Test", "items": list(items)}


def word(pt, en="x", pos="noun"):
    return {"pt": pt, "en": en, "kind": "word", "pos": pos}


def phrase(pt, en="x"):
    return {"pt": pt, "en": en, "kind": "phrase"}


def test_known_word_ok(db):
    assert validate(pack(word("a ementa", "the menu")), db) == []


def test_unknown_word_reported(db):
    errors = validate(pack(word("o trem", "the train")), db)
    assert any("trem" in e and "not in the dictionary" in e for e in errors), errors


def test_phrase_every_word_checked(db):
    # Allow-listed function words need no lookup; pão and comboio are lemmas.
    assert validate(pack(phrase("o pão e o comboio")), db) == []
    # Every other token must resolve as a lemma or form.
    errors = validate(pack(phrase("o pão e o zzqqx")), db)
    assert len(errors) == 1 and "zzqqx" in errors[0], errors
    # Forms resolve too (joguei is a form of jogar); punctuation is ignored.
    assert validate(pack(phrase("joguei, se o comboio?")), db) == []


def test_noun_gender_matches_article(db):
    errors = validate(pack(word("o ementa", "the menu")), db)
    assert len(errors) == 1 and "gender" in errors[0], errors
    assert validate(pack(word("uma ementa", "a menu")), db) == []


def test_noun_needs_article(db):
    errors = validate(pack(word("ementa", "the menu")), db)
    assert len(errors) == 1 and "article" in errors[0], errors


def test_word_pos_must_match_dictionary(db):
    errors = validate(pack(word("comboio", "train", pos="verb")), db)
    assert len(errors) == 1 and "verb" in errors[0], errors
    assert validate(pack(word("jogar", "to play", pos="verb")), db) == []


def test_mf_noun_takes_either_article(db):
    row = db.execute("SELECT gender FROM lemma WHERE word = 'zzgenheadmf' AND pos = 'noun'").fetchone()
    assert row == ("mf",)
    assert validate(pack(word("o zzgenheadmf"), word("a zzgenheadmf")), db) == []


def test_noun_without_gender_reported(db):
    # The app would show it with no article, so the pack's article can't be checked.
    errors = validate(pack(word("o zzgenheadnone")), db)
    assert len(errors) == 1 and "no gender" in errors[0], errors


def test_shape_errors(db):
    bad = {
        "id": "test", "name": "Test",
        "items": [
            {"pt": "a ementa", "en": "", "kind": "word", "pos": "noun"},  # empty en
            {"pt": "a ementa", "en": "the menu", "kind": "word", "pos": "noun"},  # duplicate pt
            {"pt": "o pão", "en": "bread", "kind": "word"},  # word without pos
            {"pt": "o pão", "en": "bread", "kind": "word", "pos": "thing"},  # bad pos (and dup)
            {"pt": "o comboio", "en": "train", "kind": "phrase", "pos": "noun"},  # phrase with pos
            {"pt": "o comboio", "en": "train", "kind": "sentence"},  # bad kind (and dup)
        ],
    }
    errors = validate(bad, db)
    for needle in ("empty 'en'", "duplicate", "needs 'pos'", "'thing'", "phrase must not have 'pos'", "'sentence'"):
        assert any(needle in e for e in errors), (needle, errors)
    assert validate({"id": "", "name": "", "items": []}, db) != []


def test_brazilian_choices_reported(db):
    # Real pt-PT words with another meaning: the dictionary can't catch these.
    for item, needle in (
        (word("o trem", "the train"), "comboio"),
        (word("o time", "the team"), "equipa"),
        (word("o banheiro", "the bathroom"), "casa de banho"),
        (phrase("o café da manhã"), "pequeno-almoço"),
    ):
        errors = validate(pack(item), db)
        assert any("Brazilian" in e and needle in e for e in errors), (item, errors)


def test_brazilian_grammar_reported(db):
    errors = validate(pack(phrase("estou comendo o pão")), db)
    assert any("gerund" in e for e in errors), errors
    errors = validate(pack(phrase("te joguei o comboio")), db)
    assert any("clitic" in e for e in errors), errors


@pytest.mark.skipif(not REAL_DB.is_file(), reason=f"real db not built at {REAL_DB} (data/ is git-ignored)")
def test_real_packs_validate():
    packs = sorted(TOPICS.glob("*.json"))
    assert {p.stem for p in packs} == {"restaurant", "football", "butcher", "travel"}
    result = subprocess.run(
        [sys.executable, str(HERE / "validate_packs.py"), str(REAL_DB), *map(str, packs)],
        capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout.strip().endswith("0 errors"), result.stdout
    for p in packs:
        data = json.loads(p.read_text(encoding="utf-8"))
        assert 20 <= len(data["items"]) <= 25, (p.stem, len(data["items"]))
        phrases = sum(1 for i in data["items"] if i["kind"] == "phrase")
        assert 4 <= phrases <= 6, (p.stem, phrases)
