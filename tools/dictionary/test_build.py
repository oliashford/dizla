import json
import sqlite3
from pathlib import Path

import pytest

from build import build, parse_gender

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
    assert stats["dropped_brazil"] == 4  # ônibus (tagged); berinjela, fumo, animar (usage markers)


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
    assert stats["lemmas"] == conn.execute("SELECT COUNT(*) FROM lemma").fetchone()[0] == 61
    assert stats["forms"] == conn.execute("SELECT COUNT(*) FROM form").fetchone()[0]
    assert stats["bytes"] > 0


def test_class_forms_skipped(db):
    conn, _ = db
    assert conn.execute("SELECT COUNT(*) FROM form WHERE form = 'g-gu alternation'").fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM form WHERE tags LIKE '%\"class\"%'").fetchone()[0] == 0


def test_brazil_forms_skipped(db):
    conn, _ = db
    # No Brazil-only form survives (Brazil+Portugal forms are pt-PT, see zzformbrpt).
    for (t,) in conn.execute("SELECT tags FROM form WHERE tags LIKE '%\"Brazil\"%'"):
        assert "Portugal" in json.loads(t), t
    # The Brazil-only preterite "jogamos" is gone; the pt-PT preterite "jogámos" stays.
    # "jogamos" survives only as the (shared) present tense.
    tags = [json.loads(t) for (t,) in conn.execute("SELECT tags FROM form WHERE form = 'jogamos'")]
    assert tags and all("preterite" not in t and "present" in t for t in tags)
    assert conn.execute("SELECT COUNT(*) FROM form WHERE form = 'jogámos'").fetchone()[0] >= 1
    assert conn.execute("SELECT COUNT(*) FROM form WHERE form = 'puxamos' AND tags LIKE '%preterite%'").fetchone()[0] == 0


# Gender fixtures below are synthetic lines ("_synthetic": true in sample.jsonl).
@pytest.mark.parametrize(
    "word, gender",
    [
        ("zzgenbrpt", "f"),          # m<l:Brazil>,f<l:Portugal>
        ("zzgenptbr", "f"),          # f<l:Portugal>,m<l:Brazil>
        ("zzgenbysense", "mf"),      # mfbysense
        ("zzgenlesscommon", "f"),    # f,m<q:less common>
        ("zzgenobsolete", "m"),      # m,f<l:obsolete>
        ("zzgenptbrboth", "f"),      # f<l:Portugal,Brazil>,m<l:Brazil>
        ("zzgenfem", "f"),           # plain f
        ("zzgenheadmf", "mf"),       # head template, g=mf
        ("zzgenheadfallback", "f"),  # head template, no g -> sense tag feminine
        ("zzgenheadnone", None),     # head template, no g, no tags
        ("zzgenneuter", None),       # n is not m/f
        ("feio", None),              # adjective: args["1"] is the feminine form
        ("comboio", "m"),
        ("pão", "m"),
    ],
)
def test_gender(db, word, gender):
    conn, _ = db
    rows = lemmas(conn, word)
    assert len(rows) == 1
    assert rows[0][3] == gender


@pytest.mark.parametrize(
    "values, expected",
    [
        (["m<l:Brazil>,f<l:Portugal>"], "f"),
        (["mf"], "mf"),
        (["mfequiv"], "mf"),
        (["m-p"], "m"),
        (["f-p"], "f"),
        (["f,m"], "mf"),
        (["m,f<l:nonstandard>"], "m"),
        (["f,m<l:rare>"], "f"),
        (["mfbysense,m"], "mf"),
        (["?"], None),
        (["pt"], None),
        ([""], None),
        ([], None),
    ],
)
def test_parse_gender(values, expected):
    assert parse_gender(values) == expected


def test_failed_build_leaves_no_db(tmp_path):
    bad = tmp_path / "bad.jsonl"
    bad.write_text('{"word": "x", "lang_code": "pt"\n', encoding="utf-8")
    out = tmp_path / "out.db"
    with pytest.raises(ValueError):
        build(bad, out)
    assert not out.exists()
    assert not (tmp_path / "out.db.tmp").exists()


# --- Real-data fixes (Task 2). Real kaikki lines unless marked _synthetic. ---


def test_nested_brackets_stripped(db):
    # se (conj): "if (introduces a condition that may be (or prove to be) either true or false)"
    conn, _ = db
    rows = lemmas(conn, "se")
    assert len(rows) == 1
    assert json.loads(rows[0][4])[0] == "if"


def test_non_word_pos_dropped(db):
    # Proper names (outside KEEP_NAMES) and affixes are not learner words.
    conn, stats = db
    assert lemmas(conn, "Mekong") == []
    assert lemmas(conn, "-ção") == []
    assert stats["dropped_pos"] == 4  # Mekong, -ção, and the Páscoa/Brasil surname entries


def test_pointer_only_lemmas_dropped(db):
    # tsar: only "alternative form of czar"; kerosene: only "obsolete spelling of querosene".
    conn, stats = db
    assert lemmas(conn, "tsar") == []
    assert lemmas(conn, "kerosene") == []
    assert stats["dropped_pointer"] == 2


def test_contractions_kept(db):
    # ao's sense is tagged alt-of, but a contraction is a word a learner needs.
    conn, _ = db
    rows = lemmas(conn, "ao")
    assert len(rows) == 1
    assert rows[0][2] == "other"


@pytest.mark.parametrize("word, gender", [("tablete", "f"), ("mangá", "mf")])
def test_brazil_and_portugal_senses_kept(db, word, gender):
    # Senses tagged both Brazil and Portugal are pt-PT too.
    conn, _ = db
    rows = lemmas(conn, word)
    assert len(rows) == 1
    assert rows[0][3] == gender


def test_brazil_and_portugal_forms_kept(db):
    conn, _ = db
    forms = {f for (f,) in conn.execute("SELECT form FROM form JOIN lemma ON lemma.id = form.lemma_id WHERE lemma.word = 'zzformbrpt'")}
    assert forms == {"zzformbrpts"}


def test_brazilian_usage_dropped_brazilian_things_kept(db):
    # Oli: "we don't want to remove Brazilian things, just Brazilian words".
    conn, stats = db
    # Usage marker: "Brazilian Portuguese standard spelling of beringela" -> whole entry goes.
    assert lemmas(conn, "berinjela") == []
    # Usage marker: "pronunciation spelling of fomos, representing rural Brazilian Portuguese".
    assert lemmas(conn, "fumo") == []  # only that verb line of fumo is in the fixture
    # A sense about a Brazilian thing stays.
    assert senses_of(conn, "zzbrazilsense")[0] == ["synthetic pt-PT sense", "a Brazilian dessert made with milk"]
    assert json.loads(lemmas(conn, "zzbrazilwood")[0][4]) == ["brazilwood"]
    assert stats["dropped_brazil"] == 4  # ônibus (tagged); berinjela, fumo, animar (usage markers)
    for (senses,) in conn.execute("SELECT senses FROM lemma"):
        for sense in json.loads(senses):
            assert not BRAZIL_USAGE_GLOSS.search(sense), sense


def test_capoeira_keeps_martial_art(db):
    conn, _ = db
    senses = senses_of(conn, "capoeira")[0]
    assert any("martial art" in s for s in senses), senses


def test_carioca_keeps_rio_sense(db):
    conn, _ = db
    senses = senses_of(conn, "carioca")[0]
    assert any("Rio de Janeiro" in s for s in senses), senses


def test_brazil_tagged_sense_still_dropped(db):
    # puxar's Brazil-tagged sense "to initiate" is gone (see test_brazil_sense_dropped);
    # ônibus (Brazil-tagged only) is gone entirely.
    conn, _ = db
    assert lemmas(conn, "ônibus") == []


@pytest.mark.parametrize("word, gender", [("síndrome", "f"), ("bicha", "f")])
def test_gender_qualifier_commas(db, word, gender):
    # f,m<l:Portugal,sometimes,proscribed> and f,m<l:less,common>
    conn, _ = db
    rows = lemmas(conn, word)
    assert len(rows) == 1
    assert rows[0][3] == gender


@pytest.mark.parametrize(
    "values, expected",
    [
        (["f<l:Brazil,Portugal>,m<l:Brazil>"], "f"),
        (["m<l:Brazil,Portugal>,f<l:Portugal>"], "mf"),
        (["f,m<l:Portugal,sometimes,proscribed>"], "f"),
        (["f,m<l:less,common>"], "f"),
        (["f,m<l:Brazil,less common>"], "f"),
        (["m,f<l:Brazil,also>"], "m"),
    ],
)
def test_parse_gender_qualifier_commas(values, expected):
    assert parse_gender(values) == expected


def test_unbalanced_bracket_removed(db):
    # Source typo (sapão): an extra ")" is left after the notes are stripped.
    conn, _ = db
    assert json.loads(lemmas(conn, "zzunbalanced")[0][4]) == ["sapan, a tree of southeast Asia"]


@pytest.mark.parametrize(
    "word, sense",
    [
        ("aspeto", "appearance, look"),  # Portugal-tagged pt-PT spelling, resolved via aspecto
        ("Sr.", "abbreviation of Senhor; Mr."),     # abbreviations are tokens learners meet
    ],
)
def test_pt_pt_and_abbreviation_pointers_kept(db, word, sense):
    conn, _ = db
    rows = lemmas(conn, word)
    assert len(rows) == 1
    assert json.loads(rows[0][4])[0] == sense


def test_untagged_inflection_senses_are_form_of(db):
    # acharam: "third-person plural preterite/pluperfect indicative of achar",
    # with no form-of tag in the extract (true of ~5.9k "-aram" entries).
    conn, stats = db
    assert lemmas(conn, "acharam") == []


# --- Fix round 1 (Task 2 review). ---

from build import BRAZIL_USAGE_GLOSS, POINTER_GLOSS  # noqa: E402


def senses_of(conn, word):
    rows = lemmas(conn, word)
    assert len(rows) == 1, (word, rows)
    return json.loads(rows[0][4]), rows[0][5]


@pytest.mark.parametrize("word, english", [("golo", "goal"), ("contacto", "contact")])
def test_pt_pt_standard_form_resolved(db, word, english):
    # golo: "European Portuguese standard form of gol"; contacto: "... of contato".
    conn, _ = db
    senses, search_en = senses_of(conn, word)
    assert any(english in s for s in senses), senses
    assert not any(POINTER_GLOSS.match(s) for s in senses), senses
    assert english in search_en


def test_pointer_chain_resolved_within_two_hops(db):
    # zzchain1 -> zzchain2 (pointer) -> zzchain3: two hops; zzchain3's
    # Brazil-tagged and Brazilian-usage senses are not borrowed.
    conn, _ = db
    senses, search_en = senses_of(conn, "zzchain1")
    assert senses == ["synthetic chain sense"]
    assert "synthetic chain sense" in search_en
    assert senses_of(conn, "zzchain2")[0] == ["synthetic chain sense"]


def test_unresolved_pointer_kept_and_counted(db):
    # zzchain0 needs three hops; zzorphan's target doesn't exist; aspecto isn't in the fixture.
    conn, stats = db
    assert senses_of(conn, "zzchain0")[0] == ["pre-reform spelling of zzchain1"]
    assert senses_of(conn, "zzorphan")[0] == ["European Portuguese standard spelling of zzmissing"]
    assert stats["unresolved_pointer"] == 4  # zzchain0, zzorphan, zzverbptr, pô (pôr not in fixture)


def test_own_senses_before_resolved(db):
    conn, _ = db
    assert senses_of(conn, "zzmixedptr")[0] == ["own synthetic sense", "synthetic chain sense"]


@pytest.mark.parametrize("word, english", [("Natal", "Christmas"), ("Páscoa", "Easter"), ("Lisboa", "Lisbon")])
def test_keep_names(db, word, english):
    conn, _ = db
    rows = [r for r in lemmas(conn, word) if english in r[4]]
    assert len(rows) == 1, lemmas(conn, word)
    assert rows[0][2] == "other"
    assert rows[0][3] is None


def test_pronoun_not_taken_for_inflection(db):
    # os: "third-person plural direct objective personal pronoun; them"
    conn, _ = db
    senses, _ = senses_of(conn, "os")
    assert any("them" in s for s in senses)


def test_stray_bracket_becomes_space(db):
    conn, _ = db
    assert senses_of(conn, "zzbracketjoin")[0] == ["a word joined here"]


def test_skip_stats(db):
    _, stats = db
    assert stats["skipped_form_of"] == 3  # comboio (verb form-of entry), acharam, zzhomo (verb)
    assert stats["skipped_no_gloss"] == 1  # zznogloss


def test_brasil_country_name_kept(db):
    # The country's name is a fact, not Brazilian usage: "Brazil" is allowed here only.
    conn, _ = db
    assert senses_of(conn, "Brasil")[0] == ["Brazil"]


@pytest.mark.parametrize("word", ["Páscoa", "Brasil"])
def test_kept_names_lose_surname_senses(db, word):
    conn, _ = db
    for row in lemmas(conn, word):
        assert "surname" not in row[4], row


# --- Fix round 2 (Task 2 re-review). ---


def test_no_cross_pos_fallback_for_verbs(db):
    # zzverbptr (verb) -> zzhomo, whose verb entry is form-of only: it must not
    # borrow zzhomo's noun sense (real case: tou -> "hello", fêz -> "faeces").
    conn, _ = db
    senses, search_en = senses_of(conn, "zzverbptr")
    assert senses == ["pre-reform spelling of zzhomo"]
    assert "homograph" not in search_en


def test_noun_pointer_may_take_adj_senses(db):
    conn, _ = db
    assert senses_of(conn, "zznounptr")[0] == ["synthetic adjective sense"]


def test_form_of_inside_a_real_gloss_is_not_a_pointer(db):
    conn, _ = db
    senses, _ = senses_of(conn, "rótulo")
    assert senses[0] == "label in the form of a sticker"


def test_caipira_eye_dialect_is_brazilian_usage(db):
    # animar (noun): "eye dialect spelling of animal, representing Caipira Portuguese"
    conn, _ = db
    assert [r for r in lemmas(conn, "animar") if r[2] == "noun"] == []
    # pô (verb): the Caipira sense goes, the apocopic one stays.
    rows = [r for r in lemmas(conn, "pô") if r[2] == "verb"]
    assert len(rows) == 1
    assert "caipira" not in rows[0][5]


# --- Task 2b: Brazilian lemmas Wiktionary leaves untagged. ---


@pytest.mark.parametrize(
    "br, pt, english",
    [("contato", "contacto", "contact"), ("recepção", "receção", "reception"), ("pênalti", "penálti", "penalty")],
)
def test_pt_pt_standard_target_dropped(db, br, pt, english):
    # X = "European Portuguese standard form/spelling of Y" -> Y is the Brazilian word.
    conn, _ = db
    assert lemmas(conn, br) == []
    # Brazilian spellings are no form at all; recepção, the pre-AO90 pt-PT
    # spelling of receção, is kept as a form of it (Ruling 13).
    expected = [(pt, "noun", '["pre-AO90"]')] if br == "recepção" else []
    assert form_lemmas(conn, br) == expected
    senses, _ = senses_of(conn, pt)
    assert any(english in s for s in senses), senses


def test_pt_pt_standard_target_with_portugal_sense_kept(db):
    # Guard: Y with a Portugal-tagged sense is pt-PT too.
    conn, _ = db
    assert senses_of(conn, "zzbrcounter")[0] == ["synthetic counterpart sense"]


def test_alternative_form_target_not_dropped(db):
    # aspeto: "alternative form of aspecto" (Portugal) is not a pt-PT-standard pointer.
    conn, _ = db
    assert senses_of(conn, "aspecto")[0][0] == "appearance, look"
    assert senses_of(conn, "aspeto")[0][0] == "appearance, look"


def test_historical_remnant_after_brazil_dropped(db):
    # Like real ônibus ("bus" Brazil-tagged, only "horse bus" historical left).
    # ônibus itself is also listed in BRAZILIAN_LEMMAS, so zzremnant tests the rule.
    conn, stats = db
    assert lemmas(conn, "ônibus") == []
    assert lemmas(conn, "zzremnant") == []
    assert stats["dropped_brazil_remnant"] == 2  # real ônibus, zzremnant


def test_brazilian_drop_stats(db):
    _, stats = db
    assert stats["dropped_brazil_listed"] == 2  # xícara, trem (only what no other rule caught)
    assert stats["dropped_brazil_counterpart"] == 8  # contato, recepção, pênalti, gol, zzadjtarget, anime, detectar, econômico


def test_obsolete_only_without_brazil_kept(db):
    # The remnant rule needs a Brazil sense to have been dropped first.
    conn, _ = db
    assert senses_of(conn, "zzoldonly")[0] == ["synthetic obsolete sense"]


def test_listed_brazilian_lemma_dropped(db):
    # xícara: no Brazil signal in Wiktionary; dropped because it is listed.
    conn, _ = db
    assert lemmas(conn, "xícara") == []


def test_remnant_rule_needs_brazilian_main_sense(db):
    # Real tu: "you; thou" is tagged archaic/informal and its Brazil sense is
    # second; tu must stay. Only a Brazilian *first* sense makes it a remnant.
    conn, _ = db
    assert senses_of(conn, "zztulike")[0] == ["synthetic main sense"]


def test_brazil_plus_portuguese_region_is_pt_pt(db):
    # Like lapinha: tagged Azores + Brazil (Azores and Madeira are Portugal).
    conn, _ = db
    assert senses_of(conn, "zzazores")[0] == ["synthetic Azores and Brazil sense", "synthetic archaic sense"]


# --- Task 2b fix round 1 (Ruling 13 and review minors). ---


def form_lemmas(conn, form):
    return conn.execute(
        "SELECT lemma.word, lemma.pos, form.tags FROM form JOIN lemma ON lemma.id = form.lemma_id WHERE form.form = ?",
        (form,),
    ).fetchall()


def test_pre_ao90_spelling_stored_as_form(db):
    # detetar: "European Portuguese standard spelling of detectar"; detectar is
    # detetar with the silent c, i.e. the pre-AO90 pt-PT spelling.
    conn, _ = db
    assert lemmas(conn, "detectar") == []
    assert form_lemmas(conn, "detectar") == [("detetar", "verb", '["pre-AO90"]')]
    assert any("detect" in s for s in senses_of(conn, "detetar")[0])


def test_brazilian_spelling_not_stored_as_form(db):
    # económico -> econômico differs by accent: Brazilian, not pre-AO90.
    conn, _ = db
    assert lemmas(conn, "econômico") == []
    assert form_lemmas(conn, "econômico") == []
    assert any("economic" in s for s in senses_of(conn, "económico")[0])


def test_dropped_counterpart_still_a_verb_form(db):
    # animé: "Portugal form of anime" drops the noun anime, but "anime" stays a
    # (subjunctive) form of the verb animar.
    conn, _ = db
    assert lemmas(conn, "anime") == []
    assert {w for w, p, _ in form_lemmas(conn, "anime")} == {"animar"}


def test_trem_dropped(db):
    # Its untagged senses "train", "thingy" are Brazilian usage.
    conn, _ = db
    assert lemmas(conn, "trem") == []
