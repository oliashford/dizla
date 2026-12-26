import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from build import build
from validate_packs import (FUNCTION_WORDS, GATES, GRAMMAR_WORDS, check_sentence, frame_matches,
                            known_lexicon, tokens, validate, warnings)

HERE = Path(__file__).parent
FIXTURES = HERE / "fixtures"
REAL_DB = HERE / "data" / "dictionary.db"
CONTENT = HERE.parent.parent / "app-content"


@pytest.fixture(scope="module")
def db(tmp_path_factory):
    # sample.jsonl (shared with test_build, whose counts depend on it) plus
    # packs_extra.jsonl (real kaikki lines only these tests need: ementa, baliza,
    # dia, lindo, estar, pôr, comer, mesa, você, ter, querer, café, custar, euro,
    # favor, fazer, mal, obrigado, bom, tar, olho, ôlho, preto, prêto, sair, sahir).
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
    assert not any("você" in w for w in warnings(pack(chunk("o pão"))))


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
    p = core(items=[word("o pão"), verb("querer")])  # queria known: trem is the one new word
    assert check_sentence("Queria o pão.", p, db, []) == []
    found = check_sentence("Queria um trem.", p, db, [])
    assert {g for g, _ in found} == {"dictionary", "brazilian"}, found
    assert all(g in GATES for g, _ in found)


def test_voce_warning_not_error(db):
    # comer is taught, so você is the one new word (known-plus-one) and only a warning.
    p = core(items=[word("o pão"), verb("comer")], sentences=[sentence("Você come pão.")])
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


# --- band, known-plus-one, teaches, frame ------------------------------------

# Unit 1 and unit 2 of a core path; mesa and euro are real words no unit teaches.
U1 = core(id="u1", order=1, items=[chunk("não faz mal"), word("o café"), verb("querer", ["queria"])])


def u2(*sentences, items=(), **extra):
    return core(id="u2", order=2, items=[verb("ter", ["tenho"]), word("o pão"), *items],
                sentences=sentences, **extra)


def gates(found):
    return {g for g, _ in found}


def test_band_short_and_long(db):
    p = core(items=[word("o pão")])
    for n in (3, 6, 7, 15):
        pt = " ".join(["pão"] * n) + "."
        assert not has(validate({**p, "sentences": [sentence(pt)]}, db), "band", ""), n
    for n in (1, 2, 16):
        pt = " ".join(["pão"] * n) + "."
        errors = validate({**p, "sentences": [sentence(pt)]}, db)
        assert has(errors, "band", f"{n} words"), (n, errors)


def test_dialogue_lines_exempt_from_band(db):
    d = dialogue()
    d["lines"][0]["pt"] = "Sim, obrigado."  # 2 tokens: a natural reply, obrigado the one new word
    assert validate(scenario(items=[word("o pão")], dialogues=[d]), db) == []
    # Dialogue lines still get the known gate.
    d["lines"][1]["pt"] = "Sim, obrigado, um euro."
    errors = validate(scenario(items=[word("o pão")], dialogues=[d]), db)
    assert has(errors, "known", "euro"), errors


def test_known_plus_one_allows_one_new(db):
    # Unit-1 chunk (não faz mal), unit-2 verb form (tenho), one new noun (euro).
    ok = u2(sentence("Não faz mal, tenho um euro.", teaches=["ter"]))
    assert validate(ok, db, [U1]) == []
    bad = u2(sentence("Não faz mal, tenho um euro e uma mesa.", teaches=["ter"]))
    errors = validate(bad, db, [U1])
    assert has(errors, "known", "euro") and has(errors, "known", "mesa"), errors
    assert len(errors) == 1, errors


def test_known_counts_a_repeated_new_word_once(db):
    p = u2(sentence("Tenho um euro e um euro.", teaches=["ter"]))
    assert validate(p, db, [U1]) == []


def test_known_uses_lower_order_only(db):
    mesa = core(id="m", order=3, items=[word("a mesa")])
    p = u2(sentence("Tenho uma mesa e um euro.", teaches=["ter"]))
    assert has(validate(p, db, [mesa]), "known", "mesa")
    assert "mesa" not in known_lexicon(p, db, [mesa])
    mesa = core(id="m", order=1, items=[word("a mesa")])
    assert validate(p, db, [mesa]) == []
    assert "mesa" in known_lexicon(p, db, [mesa])


def test_known_scenario_sees_all_core(db):
    mesa = core(id="m", order=3, items=[word("a mesa")])
    s = scenario(items=[word("o euro")], sentences=[sentence("Tenho uma mesa e um euro.", teaches=["o euro"])])
    assert validate(s, db, [u2(), mesa, U1]) == []
    # Another scenario's items are not known.
    other = scenario(id="other", items=[word("a mesa")])
    assert has(validate(s, db, [other]), "known", "mesa")


def test_verb_lemma_makes_all_its_forms_known(db):
    p = core(items=[verb("ter"), word("o pão")], sentences=[sentence("Tínhamos o pão.", teaches=["ter"])])
    assert "tínhamos" in known_lexicon(p, db, [])
    assert validate(p, db) == []
    # Word lemmas bring their forms too (plural euros).
    assert "euros" in known_lexicon(core(items=[word("o euro")]), db, [])


def test_chunk_tokens_known(db):
    lexicon = known_lexicon(core(items=[chunk("não faz mal")]), db, [])
    assert {"não", "faz", "mal"} <= lexicon
    # A frame's words are known; its blank is not a word.
    lexicon = known_lexicon(core(items=[frame("Queria ___, se faz favor.")]), db, [])
    assert {"queria", "faz", "favor"} <= lexicon and "___" not in lexicon


def test_grammar_words_always_known(db):
    assert FUNCTION_WORDS <= GRAMMAR_WORDS
    lexicon = known_lexicon(core(items=[word("o pão")]), db, [])
    for w in ("o", "as", "ao", "à", "pelas", "num", "eu", "nós", "eles", "lhe", "vos", "não", "sim", "que"):
        assert w in lexicon, w
    # So a sentence of grammar words and one taught word passes.
    p = core(items=[word("o pão")], sentences=[sentence("Eu não, que o pão é para eles.")])
    assert not has(validate(p, db), "known", ""), validate(p, db)


def test_hyphenated_token_known_by_parts(db):
    p = core(items=[verb("ter"), word("o pão")], sentences=[sentence("Tem-me o pão.", teaches=["ter"])])
    assert validate(p, db) == []


def test_numerals_are_known_and_in_the_dictionary(db):
    # Ruling P5b: custa is the one new word; 2 is a numeral.
    p = core(items=[word("o euro")], sentences=[sentence("Custa 2 euros.", teaches=["o euro"])])
    assert validate(p, db) == []
    assert check_sentence("Custa 15 euros.", p, db, []) == []


def test_clitic_first_checked_per_sentence(db):
    # Ruling P5a: each sentence in a pt string gets the clitic-first check.
    p = core(items=[word("o pão")])
    for pt in ("Desculpe. Me chamo Ana.", "O pão? Te dou o pão!"):
        assert "brazilian" in gates(check_sentence(pt, p, db, [])), pt
    assert "brazilian" not in gates(check_sentence("Chamo-me Ana. Tem o pão.", p, db, []))


def test_teaches_must_exist(db):
    p = u2(sentence("Tenho o pão.", teaches=["o pão", "o paõ"]))
    errors = validate(p, db, [U1])
    assert has(errors, "teaches", "'o paõ'"), errors
    assert not has(errors, "teaches", "'o pão'"), errors
    # Matched exactly as written: case matters.
    errors = validate(u2(sentence("Tenho o pão.", teaches=["O pão"])), db, [U1])
    assert has(errors, "teaches", "'O pão'"), errors


def test_teaches_higher_order_rejected(db):
    mesa = core(id="m", order=3, items=[word("a mesa")])
    errors = validate(u2(sentence("Tenho uma mesa.", teaches=["a mesa"])), db, [U1, mesa])
    assert has(errors, "teaches", "'a mesa'"), errors
    # Lower order is fine: o café comes from unit 1.
    assert validate(u2(sentence("Tenho o café.", teaches=["o café"])), db, [U1, mesa]) == []
    # A scenario can't teach another scenario's item.
    other = scenario(id="other", items=[word("a mesa")])
    s = scenario(items=[word("o euro")], sentences=[sentence("Tenho uma mesa.", teaches=["a mesa"])])
    assert has(validate(s, db, [other, u2()]), "teaches", "'a mesa'")


def test_frame_needs_a_whole_sentence(db):
    # Review I1: the frame must be a whole sentence of the pt, not a run of words inside one.
    for frame_pt, pt in (("Tem ___?", "Ele não tem carro."),
                         ("Onde fica ___?", "Não sei onde fica a casa."),
                         ("Queria ___, se faz favor.", "Queria ir. Se faz favor, espere."),  # spans two sentences
                         ("É ___.", "Pão e manteiga, se faz favor.")):  # é is not e
        assert not frame_matches(frame_pt, pt), (frame_pt, pt)
    assert frame_matches("Tem ___?", "Tem pão?")
    assert frame_matches("Onde fica ___?", "Desculpe. Onde fica a casa?")
    assert frame_matches("É ___.", "Bom dia! É o pão.")
    assert frame_matches("Queria ___, se faz favor.", "Bom dia. Queria o café, se faz favor.")
    # A frame of two sentences matches two consecutive sentences.
    assert frame_matches("Desculpe. Queria ___.", "Bom dia. Desculpe. Queria o pão.")
    assert not frame_matches("Desculpe. Queria ___.", "Desculpe, queria o pão.")
    # Sentence by sentence: frame sentence i must be pt sentence j+i, not a shifted join.
    assert not frame_matches("Desculpe. Queria ___.", "Desculpe queria. O pão.")


def test_ellipsis_ends_a_sentence(db):
    # Ruling P10: … splits sentences, for the clitic check and frames.
    p = core(items=[word("o pão")])
    assert "brazilian" in gates(check_sentence("Bem… Me chamo Ana.", p, db, []))
    assert frame_matches("Tem ___?", "Bem… Tem pão?")


def test_only_inflections_are_known(db):
    # Review I2 / Ruling P9: comparative, superlative, alternative, diminutive... forms are other words.
    mal = known_lexicon(core(items=[word("mal", pos="other")]), db, [])
    assert "mal" in mal and "mar" not in mal and "pior" not in mal
    bom = known_lexicon(core(items=[word("bom", pos="adj")]), db, [])
    assert {"boa", "bons", "boas"} <= bom
    assert not {"melhor", "ótimo", "boníssimo", "bonzinho", "bonzão", "bô"} & bom, bom & {"melhor", "ótimo"}
    # estar's colloquial table (tar, tá, teja: forms of the clipping "tar") is not estar's.
    estar = known_lexicon(core(items=[verb("estar")]), db, [])
    assert {"estou", "está", "estive", "esteja"} <= estar
    assert not {"tar", "tá", "teja"} & estar, {"tar", "tá", "teja"} & estar
    # A sentence using one of them has it as a new word.
    p = core(items=[word("mal", pos="other"), word("o pão")],
             sentences=[sentence("Mal, mar e um euro.", teaches=["mal"])])
    assert has(validate(p, db), "known", "mar")


def test_old_spellings_do_not_remove_inflections(db):
    # Fix round 2: ôlho, prêto, sahir are alternative (old) spellings that are
    # also db lemmas sharing the modern word's inflections; those stay known.
    assert {"olhos"} <= known_lexicon(core(items=[word("o olho")]), db, [])
    assert {"preta", "pretas", "pretos"} <= known_lexicon(core(items=[word("preto", pos="adj")]), db, [])
    sair = known_lexicon(core(items=[verb("sair")]), db, [])
    assert {"saio", "saímos"} <= sair
    assert not {"ôlho", "sahir"} & (sair | known_lexicon(core(items=[word("o olho")]), db, []))


def test_ordinary_inflections_still_known(db):
    lexicon = known_lexicon(core(items=[verb("ter"), word("a mesa")]), db, [])
    assert {"tínhamos", "tenho", "tem", "mesas"} <= lexicon
    assert "meza" not in lexicon  # alternative, obsolete


FRAME = "Queria ___, se faz favor."


def test_frame_must_match(db):
    p = core(items=[frame(FRAME), word("o café")],
             sentences=[sentence("Queria um café, se faz favor.", teaches=[FRAME, "o café"])])
    assert validate(p, db) == []
    errors = validate({**p, "sentences": [sentence("Quero um café.", teaches=[FRAME])]}, db)
    assert has(errors, "frame", FRAME), errors
    # Case, accents and punctuation are ignored; the blank needs at least one word.
    for pt, ok in (("QUERIA um cafe se faz FAVOR!", True), ("Bom dia. Queria o café, se faz favor.", True),
                   ("Queria, se faz favor.", False), ("Queria um café, se faz favores.", False)):
        found = check_sentence(pt, p, db, [], teaches=[FRAME])
        assert ("frame" not in gates(found)) == ok, (pt, found)


def test_frame_blank_at_the_start(db):
    f = "___, se faz favor."
    p = core(items=[frame(f), word("o café")])
    assert "frame" not in gates(check_sentence("Um café, se faz favor.", p, db, [], teaches=[f]))
    assert "frame" in gates(check_sentence("Se faz favor.", p, db, [], teaches=[f]))


def test_item_with_fewer_than_3_sentences_warns(db):
    two = [sentence("Tenho o pão.", teaches=["o pão"]), sentence("Tenho o pão e o pão.", teaches=["o pão"])]
    p = core(items=[word("o pão"), verb("ter")], sentences=two)
    assert validate(p, db) == []
    found = warnings(p)
    assert any("'o pão'" in w and "fewer than 3 sentences" in w for w in found), found
    assert any("'ter'" in w and "fewer than 3 sentences" in w for w in found), found
    three = [*two, sentence("O pão, tenho o pão.", teaches=["o pão"])]
    assert not any("'o pão'" in w for w in warnings({**p, "sentences": three}))
    # Sentences in a later pack that may use the item count too.
    later = core(id="later", order=2, items=[word("o café")], sentences=[sentence("Tenho o pão.", teaches=["o pão"])])
    assert not any("'o pão'" in w for w in warnings(p, [later]))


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


def test_blank_in_a_shown_sentence_or_line_is_a_shape_error(db):
    # TOKEN drops "_", so a leftover blank would pass every other gate (even frame).
    p = core(items=[frame(FRAME), word("o café"), verb("querer")])
    for pt, teaches in (("Queria o ___ ___, se faz favor.", [FRAME]), ("Quero ___ agora.", ["querer"]),
                        ("Queria um café_ se faz favor.", ["o café"])):
        errors = validate({**p, "sentences": [sentence(pt, teaches=teaches)]}, db)
        assert any(e.startswith("shape:") and "pack 'test'" in e and pt in e for e in errors), (pt, errors)
    d = dialogue()
    d["lines"][1]["pt"] = "Queria ___."
    errors = validate(scenario(items=[word("o pão")], dialogues=[d]), db)
    assert any(e.startswith("shape:") and "pack 'scene'" in e and "Queria ___." in e for e in errors), errors


# --- change it (Task 6) -------------------------------------------------------

def changed(pt="Tenho o pão.", change=None, teaches=("o pão",)):
    s = sentence(pt, teaches=teaches)
    s["change"] = {"cue": "for nós", "pt": "Temos o pão.", "en": "We have the bread."} if change is None else change
    return s


def with_change(*sentences):
    return core(items=[word("o pão"), verb("ter")], sentences=sentences)


def test_change_ok(db):
    assert validate(with_change(changed()), db) == []


def test_change_shape(db):
    good = {"cue": "for nós", "pt": "Temos o pão.", "en": "We have the bread."}
    for change, needle in (("Temos o pão.", "change"),
                           ({k: v for k, v in good.items() if k != "cue"}, "cue"),
                           ({**good, "cue": " "}, "cue"),
                           ({**good, "en": ""}, "en"),
                           ({k: v for k, v in good.items() if k != "pt"}, "pt"),
                           ({**good, "x": 1}, "unknown keys")):
        errors = validate(with_change(changed(change=change)), db)
        assert any(e.startswith("shape: sentence 0 change") and needle in e for e in errors), (change, errors)


def test_change_must_differ_from_pt(db):
    for pt in ("Tenho o pão.", "tenho o pão!"):
        errors = validate(with_change(changed(change={"cue": "for nós", "pt": pt, "en": "x"})), db)
        assert has(errors, "shape", "same as"), (pt, errors)


def test_change_runs_every_sentence_gate(db):
    for pt, gate, needle in (("Temos o ___.", "shape", "_"),
                             ("Temos um trem.", "dictionary", "trem"),
                             ("Estamos comendo pão.", "brazilian", "gerund"),
                             ("Temos pão.", "band", "2 words"),
                             ("Temos uma mesa e um euro.", "known", "mesa")):
        errors = validate(with_change(changed(change={"cue": "for nós", "pt": pt, "en": "x"})), db)
        assert any(e.startswith(f"{gate}: sentence 0 change") and needle in e for e in errors), (pt, errors)


def test_change_known_uses_the_same_context(db):
    mesa = core(id="m", order=1, items=[word("a mesa")])
    p = u2(changed(change={"cue": "for nós", "pt": "Temos uma mesa e um euro.", "en": "x"}))
    assert has(validate(p, db, [U1]), "known", "mesa")
    assert validate(p, db, [mesa]) == []


def test_change_voce_warns(db):
    p = core(items=[word("o pão"), verb("comer")],
             sentences=[changed("Como pão.", {"cue": "for você", "pt": "Você come pão.", "en": "x"})])
    assert any("você" in w for w in warnings(p))
