import json
import sqlite3
from pathlib import Path

import pytest

from build import build

FIXTURE = Path(__file__).parent / "fixtures" / "sample.jsonl"


@pytest.fixture(scope="module")
def db(tmp_path_factory):
    out = tmp_path_factory.mktemp("dict") / "dictionary.db"
    stats = build(FIXTURE, out)
    conn = sqlite3.connect(out)
    yield conn, stats
    conn.close()


def lemmas(conn, word):
    return conn.execute(
        "SELECT id, word, pos, gender, senses, search_en, search_pt FROM lemma WHERE word = ?",
        (word,),
    ).fetchall()


def test_noun_gender_and_sense(db):
    conn, _ = db
    rows = lemmas(conn, "comboio")
    assert len(rows) == 1
    _, _, pos, gender, senses, _, _ = rows[0]
    assert pos == "noun"
    assert gender == "m"
    assert json.loads(senses)[0] == "train"


def test_form_of_entries_not_lemmas(db):
    conn, _ = db
    rows = lemmas(conn, "comboio")
    assert [r[2] for r in rows] == ["noun"]
    assert conn.execute("SELECT COUNT(*) FROM lemma WHERE pos = 'verb' AND word = 'comboio'").fetchone()[0] == 0


def test_verb_forms_indexed(db):
    conn, _ = db
    for form in ("joguei", "jogado"):
        words = conn.execute(
            "SELECT DISTINCT lemma.word FROM form JOIN lemma ON lemma.id = form.lemma_id WHERE form.form = ?",
            (form,),
        ).fetchall()
        assert words == [("jogar",)], form


def test_brazil_sense_dropped(db):
    conn, _ = db
    rows = lemmas(conn, "puxar")
    assert len(rows) == 1
    senses = json.loads(rows[0][4])
    assert senses  # pt-PT senses remain
    assert not any("initiate" in s for s in senses)
    assert "initiate" not in rows[0][5]  # nor in English search text


def test_brazil_only_word_dropped(db):
    conn, stats = db
    assert lemmas(conn, "ônibus") == []
    assert conn.execute("SELECT COUNT(*) FROM form WHERE form = 'ônibus'").fetchone()[0] == 0
    assert stats["dropped_brazil"] >= 1


def test_brackets_stripped(db):
    conn, _ = db
    for (senses,) in conn.execute("SELECT senses FROM lemma"):
        for s in json.loads(senses):
            assert "(" not in s and ")" not in s, s


def test_max_three_senses(db):
    conn, _ = db
    for word, senses in conn.execute("SELECT word, senses FROM lemma"):
        assert 1 <= len(json.loads(senses)) <= 3, word


def test_search_pt_folded(db):
    conn, _ = db
    rows = lemmas(conn, "pão")
    assert len(rows) == 1
    assert rows[0][6] == "pao"


def test_stats(db):
    conn, stats = db
    assert stats["lemmas"] == conn.execute("SELECT COUNT(*) FROM lemma").fetchone()[0] == 4
    assert stats["forms"] == conn.execute("SELECT COUNT(*) FROM form").fetchone()[0]
    assert stats["bytes"] > 0


def test_class_forms_skipped(db):
    conn, _ = db
    assert conn.execute("SELECT COUNT(*) FROM form WHERE form = 'g-gu alternation'").fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM form WHERE tags LIKE '%\"class\"%'").fetchone()[0] == 0
