import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from build import build
from validate_packs import GATES, check_sentence, tokens, validate, warnings

HERE = Path(__file__).parent
FIXTURES = HERE / "fixtures"
REAL_DB = HERE / "data" / "dictionary.db"
CONTENT = HERE.parent.parent / "app-content"


@pytest.fixture(scope="module")
def db(tmp_path_factory):
    # sample.jsonl (shared with test_build, whose counts depend on it) plus
    # packs_extra.jsonl (real kaikki lines only these tests need: ementa, baliza,
    # dia, lindo, estar, pôr, comer, mesa, você, ter, querer).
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


def core(id="test", order=1, items=(), sentences=None, **extra):
    p = {"id": id, "name": "Test", "group": "core", "order": order, "level": "A1", "items": list(items)}
    if sentences is not None:
        p["sentences"] = list(sentences)
    return {**p, **extra}


def scenario(id="scene", items=(), sentences=None, dialogues=None, **extra):
    p = {"id": id, "name": "Scene", "group": "scenario", "level": "A1", "items": list(items)}
    if sentences is not None:
        p["sentences"] = list(sentences)
    if dialogues is not None:
        p["dialogues"] = list(dialogues)
    return {**p, **extra}


def pack(*items):
    return core(items=items)


def word(pt, en="x", pos="noun"):
    return {"pt": pt, "en": en, "kind": "word", "pos": pos}


def chunk(pt, en="x"):
    return {"pt": pt, "en": en, "kind": "chunk"}


def frame(pt, en="x"):
    return {"pt": pt, "en": en, "kind": "frame"}


def verb(pt, forms=(), en="x"):
    return {"pt": pt, "en": en, "kind": "verb", "forms": [{"pt": f, "en": "x"} for f in forms]}


def sentence(pt, teaches=("o pão",), en="x"):
    return {"pt": pt, "en": en, "teaches": list(teaches)}


def dialogue(n_lines=2, **extra):
    lines = [{"who": "AB"[i % 2], "pt": "o pão", "en": "the bread"} for i in range(n_lines)]
    return {"id": "d1", "title": "Bread", "level": "A1", "nativeChecked": False, "lines": lines, **extra}


def has(errors, gate, needle):
    return any(e.startswith(f"{gate}:") and needle in e for e in errors)


def test_known_word_ok(db):
    assert validate(pack(word("a ementa", "the menu")), db) == []


def test_unknown_word_reported(db):
    errors = validate(pack(word("o trem", "the train")), db)
    assert any("trem" in e and "not in the dictionary" in e for e in errors), errors


def test_phrase_every_word_checked(db):
    # Allow-listed function words need no lookup; pão and comboio are lemmas.
    assert validate(pack(chunk("o pão e o comboio")), db) == []
    # Every other token must resolve as a lemma or form.
    errors = validate(pack(chunk("o pão e o zzqqx")), db)
    assert len(errors) == 1 and "zzqqx" in errors[0] and errors[0].startswith("dictionary:"), errors
    # Forms resolve too (joguei is a form of jogar); punctuation is ignored.
    assert validate(pack(chunk("joguei, se o comboio?")), db) == []


def test_noun_gender_matches_article(db):
    errors = validate(pack(word("o ementa", "the menu")), db)
    assert len(errors) == 1 and "gender" in errors[0], errors
    assert validate(pack(word("uma ementa", "a menu")), db) == []


def test_noun_needs_article(db):
    # Ruling 11: the written article is the gender source, so it is required.
    errors = validate(pack(word("ementa", "the menu")), db)
    assert len(errors) == 1 and "article" in errors[0], errors


def test_written_article_is_gender_source(db):
    # baliza has an f row (goal) and an mf row (baton twirler); "a" agrees.
    genders = {g for (g,) in db.execute("SELECT gender FROM lemma WHERE word = 'baliza' AND pos = 'noun'")}
    assert genders == {"f", "mf"}
    assert validate(pack(word("a baliza", "the goal")), db) == []


def test_word_pos_must_match_dictionary(db):
    errors = validate(pack(word("o comboio", "train", pos="adj")), db)
    assert len(errors) == 1 and "adj" in errors[0], errors
    # Verbs are kind "verb" now; the lemma must be a verb in the dictionary.
    assert validate(pack(verb("jogar")), db) == []
    errors = validate(pack(verb("pão")), db)
    assert len(errors) == 1 and has(errors, "dictionary", "verb"), errors


def test_mf_noun_takes_either_article(db):
    row = db.execute("SELECT gender FROM lemma WHERE word = 'zzgenheadmf' AND pos = 'noun'").fetchone()
    assert row == ("mf",)
    assert validate(pack(word("o zzgenheadmf"), word("a zzgenheadmf")), db) == []


def test_noun_without_gender_reported(db):
    # The app would show it with no article, so the pack's article can't be checked.
    errors = validate(pack(word("o zzgenheadnone")), db)
    assert len(errors) == 1 and "no gender" in errors[0], errors


def test_shape_errors(db):
    bad = core(items=[
        {"pt": "a ementa", "en": "", "kind": "word", "pos": "noun"},  # empty en
        {"pt": "a ementa", "en": "the menu", "kind": "word", "pos": "noun"},  # duplicate pt
        {"pt": "o pão", "en": "bread", "kind": "word"},  # word without pos
        {"pt": "o pão", "en": "bread", "kind": "word", "pos": "thing"},  # bad pos (and dup)
        {"pt": "o comboio", "en": "train", "kind": "chunk", "pos": "noun"},  # chunk with pos
        {"pt": "o comboio", "en": "train", "kind": "sentence"},  # bad kind (and dup)
    ])
    errors = validate(bad, db)
    for needle in ("empty or untrimmed 'en'", "duplicate", "needs 'pos'", "'thing'", "chunk must not have 'pos'", "'sentence'"):
        assert any(needle in e for e in errors), (needle, errors)
    assert all(e.startswith(GATES) for e in errors), errors
    assert validate({"id": "", "name": "", "items": []}, db) != []


def test_brazilian_choices_reported(db):
    # Real pt-PT words with another meaning: the dictionary can't catch these.
    for item, needle in (
        (word("o trem", "the train"), "comboio"),
        (word("o time", "the team"), "equipa"),
        (word("o banheiro", "the bathroom"), "casa de banho"),
        (chunk("o café da manhã"), "pequeno-almoço"),
    ):
        errors = validate(pack(item), db)
        assert any(e.startswith("brazilian:") and "Brazilian" in e and needle in e for e in errors), (item, errors)


def test_brazilian_grammar_reported(db):
    for pt in ("estou comendo", "estou pondo a mesa"):
        errors = validate(pack(chunk(pt)), db)
        assert has(errors, "brazilian", "gerund"), (pt, errors)
    # An adjective in -ndo after estar is not a gerund.
    assert validate(pack(chunk("o dia está lindo")), db) == []
    errors = validate(pack(chunk("te joguei o comboio")), db)
    assert has(errors, "brazilian", "clitic"), errors


def test_more_brazilian_choices_reported(db):
    for pt, needle in (("a carne moída", "carne picada"), ("o filé", "bife do lombo"),
                       ("o bonde", "elétrico"), ("a aeromoça", "hospedeira"),
                       ("a recepção", "pre-AO90")):
        errors = validate(pack(chunk(pt)), db)
        assert has(errors, "brazilian", needle), (pt, errors)


def test_voce_is_a_warning_not_an_error(db):
    p = pack(chunk("você come o pão"))
    assert not any("você" in e for e in validate(p, db))
    assert any("você" in w for w in warnings(p))
    assert warnings(pack(chunk("o pão"))) == []


def test_untrimmed_en_reported(db):
    errors = validate(pack(word("a ementa", " the menu")), db)
    assert any("untrimmed 'en'" in e for e in errors), errors


def test_non_dict_pack(db, tmp_path):
    assert validate([], db) != []
    bad = tmp_path / "bad.json"
    bad.write_text("[]", encoding="utf-8")
    dbfile = db.execute("PRAGMA database_list").fetchone()[2]
    result = subprocess.run([sys.executable, str(HERE / "validate_packs.py"), dbfile, str(bad)],
                            capture_output=True, text=True)
    assert result.returncode == 1, result.stdout + result.stderr
    assert "not an object" in result.stdout and "Traceback" not in result.stderr


# --- v2 format -------------------------------------------------------------


def test_gates_and_tokens():
    assert GATES == ("shape", "dictionary", "brazilian", "band", "known", "teaches", "frame")
    assert tokens("Chamo-me Ana. Pode repetir?") == ["chamo-me", "ana", "pode", "repetir"]
    assert tokens("Queria ___, se faz favor.") == ["queria", "se", "faz", "favor"]
    assert tokens("o guarda-redes") == ["o", "guarda-redes"]


def test_v2_shape_ok(db):
    assert validate(core(items=[word("o pão", "bread")]), db) == []
    p = core(items=[word("o pão"), chunk("o comboio"), frame("Queria ___ e o pão."),
                    verb("ter", ["tenho", "tem"])],
             sentences=[sentence("Queria o pão.")])
    assert validate(p, db) == []
    s = scenario(items=[word("o pão")], sentences=[sentence("Queria o pão.")], dialogues=[dialogue()])
    assert validate(s, db, [p]) == []


def test_kind_phrase_rejected(db):
    errors = validate(pack({"pt": "o pão", "en": "x", "kind": "phrase"}), db)
    assert has(errors, "shape", "chunk"), errors


def test_pack_shape(db):
    for bad, needle in (
        (core(items=[word("o pão")], group="topic"), "group"),
        (core(items=[word("o pão")], level="B1"), "level"),
        (core(items=[word("o pão")], colour="red"), "unknown keys"),
        ({**core(items=[word("o pão")]), "sentences": "x"}, "sentences"),
        ({**core(items=[word("o pão")]), "level": None}, "level"),
    ):
        errors = validate(bad, db)
        assert has(errors, "shape", needle), (needle, errors)


def test_core_needs_order(db):
    p = core(items=[word("o pão")])
    del p["order"]
    assert has(validate(p, db), "shape", "order")
    for bad in (0, -1, "1", True, 1.5):
        assert has(validate(core(order=bad, items=[word("o pão")]), db), "shape", "order"), bad


def test_scenario_rejects_order(db):
    assert has(validate(scenario(items=[word("o pão")], order=2), db), "shape", "order")


def test_ids_and_orders_unique_across_run(db):
    a = core(id="a", order=1, items=[word("o pão")])
    errors = validate(core(id="b", order=1, items=[word("o pão")]), db, [a])
    assert has(errors, "shape", "order"), errors
    errors = validate(scenario(id="a", items=[word("o pão")]), db, [a])
    assert has(errors, "shape", "id"), errors
    assert validate(core(id="b", order=2, items=[word("o pão")]), db, [a]) == []


def test_frame_needs_one_blank(db):
    for pt in ("Queria o pão.", "Queria ___ e ___."):
        errors = validate(pack(frame(pt)), db)
        assert has(errors, "shape", "___"), (pt, errors)
    assert validate(pack(frame("Queria ___.")), db) == []


def test_frame_words_checked(db):
    errors = validate(pack(frame("Queria ___ zzqqx.")), db)
    assert has(errors, "dictionary", "zzqqx"), errors


def test_verb_forms_must_belong(db):
    assert validate(pack(verb("ter", ["tenho"])), db) == []
    errors = validate(pack(verb("ter", ["vou"])), db)
    assert has(errors, "dictionary", "vou"), errors
    # A form of another verb is not a form of this one.
    errors = validate(pack(verb("ter", ["queria"])), db)
    assert has(errors, "dictionary", "queria"), errors


def test_verb_forms_shape(db):
    for forms, needle in (("tenho", "forms"), ([{"pt": "tenho"}], "en"),
                          ([{"pt": "tenho", "en": "x", "x": 1}], "unknown keys")):
        item = {"pt": "ter", "en": "to have", "kind": "verb", "forms": forms}
        assert has(validate(pack(item), db), "shape", needle), forms
    errors = validate(pack({**chunk("o pão"), "forms": []}), db)
    assert has(errors, "shape", "forms"), errors


def test_word_pos_verb_rejected(db):
    errors = validate(pack(word("jogar", pos="verb")), db)
    assert has(errors, "shape", "verb"), errors


def test_dialogue_in_core_rejected(db):
    errors = validate(core(items=[word("o pão")], dialogues=[dialogue()]), db)
    assert has(errors, "shape", "dialogue"), errors


def test_dialogue_lines_2_to_10(db):
    for n in (0, 1, 11):
        errors = validate(scenario(items=[word("o pão")], dialogues=[dialogue(n)]), db)
        assert has(errors, "shape", "lines"), (n, errors)
    for n in (2, 10):
        assert validate(scenario(items=[word("o pão")], dialogues=[dialogue(n)]), db) == []
    d = dialogue()
    d["lines"][0]["who"] = "C"
    assert has(validate(scenario(items=[word("o pão")], dialogues=[d]), db), "shape", "who")


def test_dialogue_native_checked_must_be_false_or_true(db):
    d = dialogue()
    del d["nativeChecked"]
    assert has(validate(scenario(items=[word("o pão")], dialogues=[d]), db), "shape", "nativeChecked")
    d = dialogue(nativeChecked="no")
    assert has(validate(scenario(items=[word("o pão")], dialogues=[d]), db), "shape", "nativeChecked")
    assert validate(scenario(items=[word("o pão")], dialogues=[dialogue(nativeChecked=True)]), db) == []


def test_dialogue_lines_language_checked(db):
    d = dialogue()
    d["lines"][1]["pt"] = "Queria um trem."
    errors = validate(scenario(items=[word("o pão")], dialogues=[d]), db)
    assert has(errors, "brazilian", "comboio"), errors


def test_sentence_shape(db):
    for s, needle in (({"pt": "o pão", "en": "x"}, "teaches"),
                      (sentence("o pão", teaches=[]), "teaches"),
                      (sentence("o pão", en=""), "en"),
                      ({**sentence("o pão"), "x": 1}, "unknown keys")):
        errors = validate(core(items=[word("o pão")], sentences=[s]), db)
        assert has(errors, "shape", needle), (s, errors)


def test_sentence_unknown_token(db):
    errors = validate(core(items=[word("o pão")], sentences=[sentence("Queria um trem.")]), db)
    assert has(errors, "dictionary", "trem"), errors


def test_sentence_gerund(db):
    errors = validate(core(items=[word("o pão")], sentences=[sentence("Estou comendo pão.")]), db)
    assert has(errors, "brazilian", "gerund"), errors


def test_sentence_clitic_first(db):
    errors = validate(core(items=[word("o pão")], sentences=[sentence("Me chamo Ana.")]), db)
    assert has(errors, "brazilian", "clitic"), errors


def test_new_brazilian_rules(db):
    for pt, needle in (("A gente come pão.", "nós"), ("Queria pão pra ter.", "para"),
                       ("Queria o contato.", "contacto")):
        errors = validate(core(items=[word("o pão")], sentences=[sentence(pt)]), db)
        assert has(errors, "brazilian", needle), (pt, errors)
    # "fato" is pt-PT (a suit); "gente" without "a" and "para" are fine.
    for pt in ("Queria o fato.", "Queria gente.", "Queria pão para ter."):
        errors = validate(core(items=[word("o pão")], sentences=[sentence(pt)]), db)
        assert not any(e.startswith("brazilian:") for e in errors), (pt, errors)
    # Multi-word keys match whole tokens only.
    p = core(items=[word("o pão")])
    assert not any(g == "brazilian" for g, _ in check_sentence("Vi a gentil senhora.", p, db, []))


def test_check_sentence_returns_gate_pairs(db):
    p = core(items=[word("o pão")])
    assert check_sentence("Queria o pão.", p, db, []) == []
    found = check_sentence("Queria um trem.", p, db, [])
    assert {g for g, _ in found} == {"dictionary", "brazilian"}, found
    assert all(g in GATES for g, _ in found)


def test_voce_warning_not_error(db):
    p = core(items=[word("o pão")], sentences=[sentence("Você come pão.")])
    assert not any("você" in e for e in validate(p, db))
    assert any("você" in w for w in warnings(p))
    assert any("você" in w for w in warnings(p, []))
    s = scenario(items=[word("o pão")], dialogues=[dialogue()])
    s["dialogues"][0]["lines"][0]["pt"] = "Você come pão."
    assert any("você" in w for w in warnings(s))


def test_cli_passes_other_packs_as_context(db, tmp_path):
    a = tmp_path / "a.json"
    b = tmp_path / "b.json"
    a.write_text(json.dumps(core(id="a", order=1, items=[word("o pão")])), encoding="utf-8")
    b.write_text(json.dumps(core(id="b", order=1, items=[word("o pão")])), encoding="utf-8")
    dbfile = db.execute("PRAGMA database_list").fetchone()[2]
    result = subprocess.run([sys.executable, str(HERE / "validate_packs.py"), dbfile, str(a), str(b)],
                            capture_output=True, text=True)
    assert result.returncode == 1, result.stdout + result.stderr
    assert "b.json: shape:" in result.stdout and "order" in result.stdout, result.stdout
    b.write_text(json.dumps(scenario(id="b", items=[word("o pão")])), encoding="utf-8")
    result = subprocess.run([sys.executable, str(HERE / "validate_packs.py"), dbfile, str(a), str(b)],
                            capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout.strip().endswith("0 errors"), result.stdout


def test_cli_file_name_must_match_id(db, tmp_path):
    a = tmp_path / "wrong.json"
    a.write_text(json.dumps(core(id="a", items=[word("o pão")])), encoding="utf-8")
    dbfile = db.execute("PRAGMA database_list").fetchone()[2]
    result = subprocess.run([sys.executable, str(HERE / "validate_packs.py"), dbfile, str(a)],
                            capture_output=True, text=True)
    assert result.returncode == 1 and "wrong.json: shape:" in result.stdout, result.stdout


SHIPPED = sorted([*CONTENT.glob("core/*.json"), *CONTENT.glob("scenarios/*.json")])


@pytest.mark.skipif(not REAL_DB.is_file(), reason=f"real db not built at {REAL_DB} (data/ is git-ignored)")
@pytest.mark.skipif(not SHIPPED, reason="no v2 packs in app-content/core or app-content/scenarios yet")
def test_real_packs_validate():
    result = subprocess.run(
        [sys.executable, str(HERE / "validate_packs.py"), str(REAL_DB), *map(str, SHIPPED)],
        capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout.strip().endswith("0 errors"), result.stdout
