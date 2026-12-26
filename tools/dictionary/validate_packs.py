"""Validate hand-written v2 content packs (core path and scenarios) against dictionary.db.

Usage: python validate_packs.py <dictionary.db> <pack.json>...

Any mix of core and scenario files; each pack is validated with the others as
its context. Prints each error as "<file>: <error>" and each warning as
"<file>: warning: <warning>", then "<n> errors"; exits 1 if any error.
Warnings (see warnings()) never fail the run. Every error starts with its gate
(see GATES), e.g. "dictionary: 'o trem': 'trem' is not in the dictionary".

Pack format (v2; see docs/superpowers/plans/2026-12-25-content-model-pilot.md):
    {"id": "coping", "name": "Coping and politeness", "group": "core", "order": 1, "level": "A1",
     "items": [{"pt": "pode repetir?", "en": "can you say that again?", "kind": "chunk"},
               {"pt": "Queria ___, se faz favor.", "en": "I'd like ___, please.", "kind": "frame"},
               {"pt": "ter", "en": "to have", "kind": "verb", "forms": [{"pt": "tenho", "en": "I have"}]},
               {"pt": "a conta", "en": "the bill", "kind": "word", "pos": "noun"}],
     "sentences": [{"pt": "...", "en": "...", "teaches": ["pode repetir?"],
                    "change": {"cue": "for nós", "pt": "...", "en": "..."}}],
     "dialogues": [{"id": "cafe-1", "title": "...", "level": "A1", "nativeChecked": false,
                    "lines": [{"who": "A", "pt": "...", "en": "..."}, ...]}]}

Gates checked here:
- shape: pack keys (group core|scenario; order a unique integer >= 1 on core
  packs only; level A1|A2; unique ids across the run); each item has
  non-empty, trimmed pt and en, kind chunk|frame|verb|word, no duplicate pt
  within the pack (the app's item id is a global slug of the folded pt, so the
  same pt in two packs is one item; that cross-pack id check is not done here);
  pos only on words (noun|adj|other); forms only on verbs; a frame has "___"
  exactly once; sentences have a non-empty teaches list; sentences and
  dialogue lines have no "_" (see check_sentence); dialogues only in
  scenarios, 2-10 lines, who A|B, nativeChecked a boolean. A sentence's
  optional change ("change it": the learner says the sentence changed as
  cue says) has exactly cue, pt and en, each non-empty and trimmed, and a pt
  whose word tokens differ from the sentence's.
- dictionary: words: the lemma is pt with a leading article (o/a/os/as/um/uma)
  stripped. It must exist in the dictionary with the item's pos.
  Nouns (Ruling 11): the WRITTEN article is the gender source (o/os/um -> m,
  a/as/uma -> f); the app shows a pack item's pt exactly as written and never
  takes its article from the db. So every noun item must start with an article,
  and as a sanity check at least one of the lemma's db noun rows must agree with
  it (m or mf for o; f or mf for a). Other parts of speech take no article.
  Verbs: the lemma must be a verb, and each form a form row of that lemma.
  Chunks, frames (ignoring ___), sentences and dialogue lines: every token
  that isn't on GRAMMAR_WORDS or a numeral (2, 15) must be a lemma or a form.
  A hyphenated token that isn't itself a word is checked part by part
  (enclisis: chamo-me).
- brazilian (pt-PT, which the dictionary can't check): BRAZILIAN (shared with
  build.py) and SENTENCE_BRAZILIAN (validator only) map Brazilian choices
  that are also real pt-PT words (or pt-PT-looking phrases) to the pt-PT word
  to use, matched on whole tokens; estar/andar/ficar + gerund (estou comendo;
  gerunds are found by the db's "gerund" form tag) and any sentence in the
  text (split on . ! ?) starting with an unstressed object pronoun (me chamo)
  are reported. WARN words (você) are warnings only.
- band: a sentence has 3-6 word tokens (short) or 7-15 (long). Dialogue
  lines are exempt (short replies like "Sim, obrigado." are natural).
- known (known-plus-one): a sentence or dialogue line has at most one
  distinct token the learner hasn't met (see known_lexicon): the items of
  this pack and of core packs it comes after (a scenario comes after every
  core pack), every inflection of those verbs and words (not comparatives,
  alternatives... see NON_INFLECTION_TAGS), and GRAMMAR_WORDS.
  Numerals are known.
- teaches: each pt a sentence teaches is, exactly as written, an item of
  this pack or of a core pack it comes after.
- frame: a taught frame is a whole sentence of the sentence's pt (or a run
  of whole sentences); its ___ stands for one or more words, ignoring case
  and punctuation but not accents (é is not e).
A change's pt passes the shape ("_"), dictionary, brazilian, band and known
gates exactly as its sentence does, with the same known words; not teaches or
frame (a change teaches nothing of its own).
Warnings (never errors): WARN words (in change pts too), and an item taught by fewer than
MIN_SENTENCES sentences (this pack's, or a later pack's in the run).
"""
import json
import re
import sqlite3
import sys
from collections.abc import Sequence
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # also under python -I
from brazilian import BRAZILIAN  # noqa: E402  (shared with build.py)

ARTICLE_GENDER = {"o": "m", "os": "m", "um": "m", "a": "f", "as": "f", "uma": "f"}
GATES = ("shape", "dictionary", "brazilian", "band", "known", "teaches", "frame")
KINDS = ("chunk", "frame", "verb", "word")
WORD_POS = ("noun", "adj", "other")
GROUPS = ("core", "scenario")
LEVELS = ("A1", "A2")
BLANK = "___"
PACK_KEYS = {"id", "name", "group", "order", "level", "items", "sentences", "dialogues"}
ITEM_KEYS = {"pt", "en", "kind", "pos", "forms"}
SENTENCE_KEYS = {"pt", "en", "teaches", "change"}
CHANGE_KEYS = {"cue", "pt", "en"}
DIALOGUE_KEYS = {"id", "title", "level", "nativeChecked", "lines"}
LINE_KEYS = {"who", "pt", "en"}
WHO = ("A", "B")
MIN_LINES, MAX_LINES = 2, 10
SHORT = (3, 6)  # sentence length bands in word tokens; 1-2 is a chunk
LONG = (7, 15)  # Ruling P4: 7 is long, so every length 3-15 has a band
MAX_NEW = 1  # known-plus-one
MIN_SENTENCES = 3  # fewer is a warning

# Articles, prepositions, contractions and clitics a chunk or sentence may use without a lookup.
FUNCTION_WORDS = {
    "a", "o", "as", "os", "um", "uma", "de", "do", "da", "em", "no", "na",
    "por", "para", "com", "e", "se", "me", "te",
}
# Words every learner knows from the start (known-plus-one) and that need no
# dictionary lookup: FUNCTION_WORDS plus contractions, pronouns, não, sim, que.
GRAMMAR_WORDS = FUNCTION_WORDS | {
    "ao", "à", "aos", "às", "dos", "das", "nos", "nas", "num", "numa",
    "pelo", "pela", "pelos", "pelas", "eu", "tu", "ele", "ela", "nós", "vós",
    "eles", "elas", "lhe", "lhes", "vos", "te", "me", "se", "não", "sim", "que",
}
NUMERAL = re.compile(r"[0-9]+")  # Ruling P5b: "Custa 2 euros." needs no lookup

# Brazilian choices checked in pack text only. Kept out of brazilian.py on
# purpose: its BRAZILIAN map also feeds build.py's BRAZILIAN_LEMMAS, which
# drops lemmas from the dictionary, and these are not words to drop. Keys
# match whole tokens ("a gente", never "a gentil"). Not "fato": that is the
# pt-PT word for a suit.
SENTENCE_BRAZILIAN = {
    "a gente": "nós",
    "pra": "para",
}
ALL_BRAZILIAN = {**BRAZILIAN, **SENTENCE_BRAZILIAN}

# Why a BRAZILIAN key is reported, when it isn't simply "the Brazilian choice".
BRAZILIAN_WHY = {"recepção": "Brazilian or pre-AO90 spelling"}

# Words that are pt-PT but usually a sign of Brazilian register: a warning, not an error.
WARN = {
    "você": "'você' is formal/distant in pt-PT; prefer the verb alone or o senhor/a senhora",
}

# Auxiliary forms that, followed by a gerund, are the Brazilian progressive
# (pt-PT: estar/andar/ficar a + infinitive).
AUXILIARIES = {
    "estou", "estás", "está", "estamos", "estão", "estava", "estavas",
    "estávamos", "estavam", "estive", "esteve", "estivemos", "estiveram",
    "ando", "andas", "anda", "andamos", "andam", "andava", "andavam", "andei", "andou",
    "fico", "ficas", "fica", "ficamos", "ficam", "ficava", "ficavam", "fiquei", "ficou", "ficaram",
}
# Unstressed object pronouns that pt-PT doesn't put first in a sentence
# (pt-PT: chamo-me). "se" and "nos" are left out: they also start sentences
# as "if" and "em + os".
CLITIC_START = {"me", "te", "lhe", "lhes", "vos"}

# A word token: letters or digits, hyphen-joined parts kept whole (chamo-me,
# guarda-redes). Underscores are not word characters, so a frame's ___ drops out.
TOKEN = re.compile(r"[^\W_]+(?:-[^\W_]+)*")
SENTENCE_END = re.compile(r"[.!?…]+")  # Ruling P10: … ends a sentence too

# Form tags (as stored in dictionary.db, from kaikki) that mark a form row as
# another word or spelling rather than an inflection of its lemma (Ruling P9):
# mal -> mar (alternative), pior (comparative); bom -> melhor, ótimo
# (comparative, superlative), bonzinho (diminutive). Inflection tags (plural,
# feminine, person, tense, short-form/long-form participles...) are kept.
NON_INFLECTION_TAGS = {
    "alternative", "diminutive", "augmentative", "superlative", "comparative",
    "obsolete", "archaic", "dated", "colloquial", "nonstandard", "informal", "slang",
    "vernacular", "dialectal", "regional", "abbreviation", "initialism", "acronym",
    "clipping", "apocopic", "syncope", "misspelling", "pronunciation-spelling",
    "hypercorrect", "proscribed", "demonym", "standard", "Internet", "Brazil",
    "Caipira", "pre-AO90", "error-unknown-tag",
}
# An excluded form with one of these tags may head a colloquial conjugation
# kaikki files under the lemma with ordinary tags (estar -> tar); see _lemma_forms.
COLLOQUIAL_TABLE_TAGS = {"colloquial", "clipping"}


def tokens(pt: str) -> list[str]:
    """Lowercased word tokens of pt; hyphenated clitics stay whole."""
    return TOKEN.findall(pt.lower())


def _lemmas(db: sqlite3.Connection, word: str) -> list[tuple[str, str | None]]:
    return db.execute("SELECT pos, gender FROM lemma WHERE word = ?", (word,)).fetchall()


def _resolves(db: sqlite3.Connection, token: str) -> bool:
    for candidate in {token, token.capitalize()}:  # sentence-initial / proper names (Lisboa)
        if db.execute("SELECT 1 FROM lemma WHERE word = ? LIMIT 1", (candidate,)).fetchone():
            return True
        if db.execute("SELECT 1 FROM form WHERE form = ? LIMIT 1", (candidate,)).fetchone():
            return True
    return False


def _token_ok(db: sqlite3.Connection, token: str) -> bool:
    if token in GRAMMAR_WORDS or NUMERAL.fullmatch(token) or _resolves(db, token):
        return True
    if "-" in token:
        return all(p in GRAMMAR_WORDS or NUMERAL.fullmatch(p) or _resolves(db, p) for p in token.split("-"))
    return False


def _is_gerund(db: sqlite3.Connection, token: str) -> bool:
    return db.execute(
        "SELECT 1 FROM form WHERE form = ? AND tags LIKE '%\"gerund\"%' LIMIT 1", (token,)
    ).fetchone() is not None


def _padded(pt: str) -> str:
    return " " + " ".join(tokens(pt)) + " "


def _brazilian(pt: str) -> list[str]:
    text = _padded(pt)
    return [
        f"'{pt}': '{br}' is {BRAZILIAN_WHY.get(br, 'the Brazilian choice')}; use '{ptpt}'"
        for br, ptpt in ALL_BRAZILIAN.items()
        if f" {br} " in text
    ]


def _check_word(item: dict, db: sqlite3.Connection) -> list[str]:
    pt, pos = item["pt"], item["pos"]
    first, _, rest = pt.partition(" ")
    article = first.lower() if rest and first.lower() in ARTICLE_GENDER else None
    lemma = rest if article else pt
    rows = _lemmas(db, lemma)
    if not rows:
        return [f"'{pt}': '{lemma}' is not in the dictionary (Brazil-only, misspelt, or not a lemma)"]
    genders = [g for p, g in rows if p == pos]
    if len(genders) == 0:
        found = ", ".join(sorted({p for p, _ in rows}))
        return [f"'{pt}': '{lemma}' is not a {pos} in the dictionary (found: {found})"]
    if pos != "noun":
        return [f"'{pt}': a {pos} takes no article"] if article else []
    if not article:
        return [f"'{pt}': a noun item must start with its article (o/a/um/uma/os/as); it is the gender source"]
    known = {g for g in genders if g}
    if not known:
        return [f"'{pt}': '{lemma}' has no gender in the dictionary, so article '{article}' can't be checked"]
    want = ARTICLE_GENDER[article]
    if not any(g == want or g == "mf" for g in known):
        return [f"'{pt}': article '{article}' is {want} but '{lemma}' has gender {'/'.join(sorted(known))}"]
    return []


def _is_verb_form(db: sqlite3.Connection, verb: str, form: str) -> bool:
    return db.execute(
        "SELECT 1 FROM form JOIN lemma ON lemma.id = form.lemma_id"
        " WHERE lemma.word = ? AND lemma.pos = 'verb' AND form.form = ? LIMIT 1",
        (verb, form),
    ).fetchone() is not None


def _language(pt: str, db: sqlite3.Connection) -> list[tuple[str, str]]:
    """Dictionary and Brazilian checks on free pt text (chunks, frames, sentences, lines)."""
    toks = tokens(pt)
    found = [("dictionary", f"'{pt}': '{t}' is not in the dictionary") for t in toks if not _token_ok(db, t)]
    for prev, tok in zip(toks, toks[1:]):
        if prev in AUXILIARIES and _is_gerund(db, tok):
            found.append(("brazilian", f"'{pt}': '{prev} {tok}' is the Brazilian gerund; use '{prev} a' + infinitive"))
    # Ruling P5a: every sentence in the text ("Desculpe. Me chamo Ana.").
    # A frame that opens with its blank has no first word of its own.
    for part in SENTENCE_END.split(pt):
        first = tokens(part)[:1]
        if first and first[0] in CLITIC_START and not part.lstrip().startswith(BLANK):
            found.append(("brazilian", f"'{pt}': a sentence starts with the clitic '{first[0]}'; pt-PT puts it after the verb (chamo-me)"))
    found += [("brazilian", m) for m in _brazilian(pt)]
    return found


def _comes_after(pack: dict, other: object) -> bool:
    """Whether pack may use other's items: other is a core pack before it (every core pack, for a scenario)."""
    if not isinstance(other, dict) or other is pack or other.get("group") != "core":
        return False
    order = other.get("order")
    if type(order) is not int:
        return False
    if pack.get("group") == "scenario":
        return True
    own = pack.get("order")
    return pack.get("group") == "core" and type(own) is int and order < own


def _items(pack: object) -> list[dict]:
    """A pack's items that have a pt and a kind, skipping bad shapes."""
    items = pack.get("items") if isinstance(pack, dict) else None
    if not isinstance(items, list):
        return []
    return [i for i in items if isinstance(i, dict) and isinstance(i.get("pt"), str) and i.get("kind") in KINDS]


def _usable(pack: dict, context: Sequence[dict]) -> list[dict]:
    """This pack, then the context packs whose items it may use."""
    return [pack, *(p for p in context if _comes_after(pack, p))]


def _lemma_forms(db: sqlite3.Connection, lemma: str, pos: str) -> set[str]:
    """Lowercased inflections of lemma with pos (Ruling P9).

    A form row counts only if none of its tags is in NON_INFLECTION_TAGS.
    kaikki also files a whole colloquial conjugation under some verbs with
    ordinary tags (estar: tar, tá, teja, the table of its clipping "tar"), so
    when a form row is tagged colloquial or clipping (tar: alternative,
    colloquial) and that form is itself a lemma, its forms are dropped too.
    Only then: old spellings (ôlho, prêto, sahir: just alternative or
    obsolete) are lemmas too, but share the modern word's inflections.
    """
    rows = db.execute(
        "SELECT form.form, form.tags FROM form JOIN lemma ON lemma.id = form.lemma_id"
        " WHERE lemma.word = ? AND lemma.pos = ?",
        (lemma, pos),
    ).fetchall()
    inflections, others, tables = set(), set(), set()
    for form, tags in rows:
        tagset = set(json.loads(tags))
        (others if NON_INFLECTION_TAGS & tagset else inflections).add(form)
        if COLLOQUIAL_TABLE_TAGS & tagset:
            tables.add(form)
    for other in tables - {lemma}:
        inflections -= {f for (f,) in db.execute(
            "SELECT form.form FROM form JOIN lemma ON lemma.id = form.lemma_id"
            " WHERE lemma.word = ? AND lemma.pos = ?", (other, pos))}
    return {f.lower() for f in inflections - others}


def known_lexicon(pack: dict, db: sqlite3.Connection, context: Sequence[dict]) -> set[str]:
    """Lowercased lemmas and word forms the learner has met by this pack.

    GRAMMAR_WORDS; every token of a chunk or frame; each verb or word lemma
    (a noun without its article) and its inflections in the db (with the
    item's pos; see _lemma_forms); a verb's own forms. From this pack and the core packs it
    comes after (context is the other packs in the run). Numerals are known
    too, but are checked in _known, not listed here.
    """
    known = set(GRAMMAR_WORDS)
    for p in _usable(pack, context):
        for item in _items(p):
            pt, kind = item["pt"], item["kind"]
            if kind in ("chunk", "frame"):
                known.update(tokens(pt))
                continue
            first, _, rest = pt.partition(" ")
            lemma = rest if kind == "word" and rest and first.lower() in ARTICLE_GENDER else pt
            known.update(tokens(lemma))
            pos = "verb" if kind == "verb" else item.get("pos")
            if isinstance(pos, str):
                known |= _lemma_forms(db, lemma, pos)
            forms = item.get("forms")
            if kind == "verb" and isinstance(forms, list):
                for form in forms:
                    if isinstance(form, dict) and isinstance(form.get("pt"), str):
                        known.update(tokens(form["pt"]))
    return known


def _known(token: str, lexicon: set[str]) -> bool:
    def one(t: str) -> bool:
        return t in lexicon or NUMERAL.fullmatch(t) is not None
    return one(token) or ("-" in token and all(one(part) for part in token.split("-")))


def _sentences(text: str) -> list[str]:
    """Each sentence of text (split on . ! ? …) as its lowercased word tokens joined by spaces."""
    return [joined for part in SENTENCE_END.split(text) if (joined := " ".join(tokens(part)))]


def frame_matches(frame: str, pt: str) -> bool:
    """Whether some run of whole sentences of pt is the frame, its ___ standing for one or more words.

    Case and punctuation are ignored; accents are not (é is not e). A frame of
    k sentences must match k consecutive sentences of pt.
    """
    before, _, after = frame.partition(BLANK)
    # Mark the blank with a word, so splitting the frame keeps it in place.
    marked = _sentences(f"{before} zzblankzz {after}")
    patterns = [re.compile(re.escape(m).replace("zzblankzz", ".+")) for m in marked]
    found = _sentences(pt)
    # Frame sentence i must be pt sentence j + i, matched one by one.
    return any(all(p.fullmatch(found[j + i]) for i, p in enumerate(patterns))
               for j in range(len(found) - len(patterns) + 1))


def _teaches(teaches: Sequence[object], pt: str, pack: dict, context: Sequence[dict]) -> list[tuple[str, str]]:
    usable: dict[str, dict] = {}
    for p in reversed(_usable(pack, context)):  # this pack's own item wins
        usable.update({i["pt"]: i for i in _items(p)})
    found = []
    for taught in teaches:
        if not isinstance(taught, str):
            continue  # a shape error
        item = usable.get(taught)
        if item is None:
            elsewhere = [p.get("id") for p in context
                         if p is not pack and any(i["pt"] == taught for i in _items(p))]
            why = f" (it is in {', '.join(map(repr, elsewhere))}, which this pack doesn't come after)" if elsewhere else ""
            found.append(("teaches", f"'{pt}': teaches '{taught}', which is not an item of this pack"
                                     f" or of a core pack before it{why}"))
        elif item["kind"] == "frame" and not frame_matches(taught, pt):
            found.append(("frame", f"'{pt}': doesn't match the frame '{taught}' it teaches"))
    return found


def check_sentence(pt: str, pack: dict, db: sqlite3.Connection, context: Sequence[dict], *,
                   teaches: Sequence[object] | None = None, band: bool = True,
                   lexicon: set[str] | None = None) -> list[tuple[str, str]]:
    """(gate, message) pairs for one sentence or dialogue line.

    Checks shape (no "_": the app shows sentences and lines whole, and TOKEN
    drops "_", so no other gate would see a leftover blank), the dictionary,
    brazilian, band (unless band=False: dialogue lines), and known gates, and
    with teaches (a sentence's teaches list) the teaches and frame gates.
    context is the other packs in the run. lexicon is
    known_lexicon(pack, db, context), passed in to save rebuilding it per sentence.
    """
    found = []
    if "_" in pt:
        found.append(("shape", f"'{pt}': contains '_' (a blank); pack {pack.get('id')!r} shows"
                               " sentences and dialogue lines whole, so they can't have blanks"))
    found += _language(pt, db)
    toks = tokens(pt)
    if band and not SHORT[0] <= len(toks) <= LONG[1]:
        found.append(("band", f"'{pt}': {len(toks)} words; a sentence is short ({SHORT[0]}-{SHORT[1]})"
                              f" or long ({LONG[0]}-{LONG[1]})"))
    if lexicon is None:
        lexicon = known_lexicon(pack, db, context)
    new = list(dict.fromkeys(t for t in toks if not _known(t, lexicon)))
    if len(new) > MAX_NEW:
        found.append(("known", f"'{pt}': {len(new)} words the learner hasn't met"
                               f" ({', '.join(new)}); at most {MAX_NEW}"))
    if teaches is not None:
        found += _teaches(teaches, pt, pack, context)
    return found


def _texts(pack: dict) -> list[str]:
    """Every pt string in a pack's items, sentences and dialogue lines, skipping bad shapes."""
    found = []
    for key in ("items", "sentences"):
        entries = pack.get(key)
        if isinstance(entries, list):
            found += [e["pt"] for e in entries if isinstance(e, dict) and isinstance(e.get("pt"), str)]
    sentences = pack.get("sentences")
    if isinstance(sentences, list):
        changes = [s.get("change") for s in sentences if isinstance(s, dict)]
        found += [c["pt"] for c in changes if isinstance(c, dict) and isinstance(c.get("pt"), str)]
    dialogues = pack.get("dialogues")
    if isinstance(dialogues, list):
        for d in dialogues:
            lines = d.get("lines") if isinstance(d, dict) else None
            if isinstance(lines, list):
                found += [ln["pt"] for ln in lines if isinstance(ln, dict) and isinstance(ln.get("pt"), str)]
    return found


def _sentence_count(pack: dict, context: Sequence[dict]) -> dict[str, int]:
    """Per item pt of pack, how many sentences teach it: this pack's and those of run packs that come after it."""
    counts = {i["pt"]: 0 for i in _items(pack)}
    for p in [pack, *(q for q in context if _comes_after(q, pack))]:
        # A later pack's own item with the same pt is the one its sentences teach.
        mine = set(counts) if p is pack else set(counts) - {i["pt"] for i in _items(p)}
        sentences = p.get("sentences")
        for s in sentences if isinstance(sentences, list) else []:
            teaches = s.get("teaches") if isinstance(s, dict) else None
            if isinstance(teaches, list):
                for pt in {t for t in teaches if isinstance(t, str)} & mine:
                    counts[pt] += 1
    return counts


def warnings(pack: dict, context: Sequence[dict] = ()) -> list[str]:
    """Non-fatal notes on a pack: WARN words in its pt text, and items taught by
    fewer than MIN_SENTENCES sentences. context is the other packs in the run."""
    if not isinstance(pack, dict):
        return []
    found = []
    for pt in _texts(pack):
        text = _padded(pt)
        found += [f"'{pt}': {why}" for w, why in WARN.items() if f" {w} " in text]
    found += [f"'{pt}': item has fewer than {MIN_SENTENCES} sentences (has {n})"
              for pt, n in _sentence_count(pack, context).items() if n < MIN_SENTENCES]
    return found


def _text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip()) and value == value.strip()


def _check_pack_keys(pack: dict, context: Sequence[dict]) -> list[str]:
    errors = []
    for key in ("id", "name"):
        if not _text(pack.get(key)):
            errors.append(f"shape: pack needs a non-empty, trimmed '{key}'")
    group, order = pack.get("group"), pack.get("order")
    if group not in GROUPS:
        errors.append(f"shape: group {group!r} is not core|scenario")
    if pack.get("level") not in LEVELS:
        errors.append(f"shape: level {pack.get('level')!r} is not A1|A2")
    if group == "core":
        if "order" not in pack:
            errors.append("shape: a core pack needs an 'order'")
        elif type(order) is not int or order < 1:
            errors.append(f"shape: order {order!r} is not an integer from 1")
    elif group == "scenario" and "order" in pack:
        errors.append("shape: a scenario must not have an 'order' (only core packs are ordered)")
    others = [p for p in context if isinstance(p, dict) and p is not pack]
    if any(p.get("id") == pack.get("id") for p in others):
        errors.append(f"shape: pack id {pack.get('id')!r} is used by another pack in this run")
    if group == "core" and type(order) is int and any(
        p.get("group") == "core" and p.get("order") == order for p in others
    ):
        errors.append(f"shape: core order {order} is used by another core pack in this run")
    extra = set(pack) - PACK_KEYS
    if extra:
        errors.append(f"shape: pack has unknown keys {sorted(extra)}")
    return errors


def _check_forms(item: dict, where: str, db: sqlite3.Connection) -> list[str]:
    forms = item.get("forms")
    if not isinstance(forms, list):
        return [f"shape: {where}: 'forms' must be a list"]
    errors = []
    for n, form in enumerate(forms):
        fwhere = f"{where} form {n}"
        if not isinstance(form, dict):
            errors.append(f"shape: {fwhere}: not an object")
            continue
        fpt = form.get("pt")
        if not _text(fpt):
            errors.append(f"shape: {fwhere}: empty or untrimmed 'pt'")
            continue
        fwhere = f"{where} form '{fpt}'"
        if not _text(form.get("en")):
            errors.append(f"shape: {fwhere}: empty or untrimmed 'en'")
        extra = set(form) - {"pt", "en"}
        if extra:
            errors.append(f"shape: {fwhere}: unknown keys {sorted(extra)}")
        if not _is_verb_form(db, item["pt"], fpt):
            errors.append(f"dictionary: '{item['pt']}': '{fpt}' is not a form of the verb '{item['pt']}' in the dictionary")
        errors += [f"brazilian: {m}" for m in _brazilian(fpt)]
    return errors


def _check_item(item: dict, where: str, db: sqlite3.Connection) -> list[str]:
    """Kind-specific checks; item has a valid pt and kind."""
    pt, kind = item["pt"], item["kind"]
    errors = []
    if "pos" in item and kind != "word":
        errors.append(f"shape: {where}: a {kind} must not have 'pos'")
    if "forms" in item and kind != "verb":
        errors.append(f"shape: {where}: a {kind} must not have 'forms' (only verbs do)")
    if kind in ("chunk", "frame"):
        if kind == "frame" and pt.count(BLANK) != 1:
            errors.append(f"shape: {where}: a frame needs '{BLANK}' exactly once (found {pt.count(BLANK)})")
        return errors + [f"{gate}: {m}" for gate, m in _language(pt, db)]
    if kind == "verb":
        errors += [f"dictionary: {m}" for m in _check_word({"pt": pt, "pos": "verb"}, db)]
        if "forms" in item:
            errors += _check_forms(item, where, db)
    else:
        pos = item.get("pos")
        if "pos" not in item:
            return errors + [f"shape: {where}: a word needs 'pos'"]
        if pos == "verb":
            return errors + [f"shape: {where}: pos 'verb' is not allowed; verbs use kind 'verb'"]
        if pos not in WORD_POS:
            return errors + [f"shape: {where}: pos {pos!r} is not noun|adj|other"]
        errors += [f"dictionary: {m}" for m in _check_word(item, db)]
    return errors + [f"brazilian: {m}" for m in _brazilian(pt)]


def _check_items(items: list, db: sqlite3.Connection) -> list[str]:
    errors = []
    seen = set()
    for n, item in enumerate(items):
        where = f"item {n}"
        if not isinstance(item, dict):
            errors.append(f"shape: {where}: not an object")
            continue
        pt, kind = item.get("pt"), item.get("kind")
        if not _text(pt):
            errors.append(f"shape: {where}: empty or untrimmed 'pt'")
            continue
        where = f"item {n} '{pt}'"
        if pt in seen:
            errors.append(f"shape: {where}: duplicate pt in this pack (the app keys items on a slug of the folded pt)")
        seen.add(pt)
        if not _text(item.get("en")):
            errors.append(f"shape: {where}: empty or untrimmed 'en'")
        extra = set(item) - ITEM_KEYS
        if extra:
            errors.append(f"shape: {where}: unknown keys {sorted(extra)}")
        if kind not in KINDS:
            errors.append(f"shape: {where}: kind {kind!r} is not chunk|frame|verb|word")
            continue
        errors += _check_item(item, where, db)
    return errors


def _check_line(entry: object, where: str, keys: set, pack: dict, db: sqlite3.Connection,
                context: Sequence[dict], lexicon: set[str], teaches: list | None = None,
                band: bool = True) -> list[str]:
    """Shape of a sentence or dialogue line (pt, en and its own keys), then check_sentence."""
    if not isinstance(entry, dict):
        return [f"shape: {where}: not an object"]
    pt = entry.get("pt")
    if not _text(pt):
        return [f"shape: {where}: empty or untrimmed 'pt'"]
    errors = []
    if not _text(entry.get("en")):
        errors.append(f"shape: {where}: empty or untrimmed 'en'")
    extra = set(entry) - keys
    if extra:
        errors.append(f"shape: {where}: unknown keys {sorted(extra)}")
    found = check_sentence(pt, pack, db, context, teaches=teaches, band=band, lexicon=lexicon)
    return errors + [f"{gate}: {where}: {m}" for gate, m in found]


# Errors in a pack's sentences or dialogues, each with the index of the
# sentence or dialogue it belongs to (None: the list as a whole). validate()
# reports them all; prune() drops the entries they name.
Located = list[tuple[int | None, str]]


def _sentence_errors(pack: dict, db: sqlite3.Connection, context: Sequence[dict], lexicon: set[str]) -> Located:
    sentences = pack["sentences"]
    if not isinstance(sentences, list):
        return [(None, "shape: 'sentences' must be a list")]
    errors: Located = []
    for n, s in enumerate(sentences):
        where = f"sentence {n}"
        teaches = None
        if isinstance(s, dict):
            teaches = s.get("teaches")
            if not isinstance(teaches, list) or not teaches or not all(_text(t) for t in teaches):
                errors.append((n, f"shape: {where}: 'teaches' must be a non-empty list of item pts"))
                teaches = None
        errors += [(n, e) for e in _check_line(s, where, SENTENCE_KEYS, pack, db, context, lexicon, teaches)]
        if isinstance(s, dict) and "change" in s:
            errors += [(n, e) for e in _change_errors(s, f"{where} change", pack, db, context, lexicon)]
    return errors


def _change_errors(s: dict, where: str, pack: dict, db: sqlite3.Connection,
                   context: Sequence[dict], lexicon: set[str]) -> list[str]:
    """A sentence's change: {cue, pt, en}, its pt different from the sentence's and passing its gates."""
    change = s["change"]
    if not isinstance(change, dict):
        return [f"shape: {where}: 'change' must be an object with cue, pt and en"]
    errors = []
    if not _text(change.get("cue")):
        errors.append(f"shape: {where}: empty, untrimmed or missing 'cue'")
    pt = change.get("pt")
    if _text(pt) and isinstance(s.get("pt"), str) and tokens(pt) == tokens(s["pt"]):
        errors.append(f"shape: {where}: '{pt}' is the same as the sentence '{s['pt']}' (a change must change words)")
    # pt and en, unknown keys, then every gate check_sentence runs (band and known
    # with the sentence's own lexicon); teaches=None: a change teaches nothing.
    return errors + _check_line(change, where, CHANGE_KEYS, pack, db, context, lexicon)


def _dialogue_errors(pack: dict, db: sqlite3.Connection, context: Sequence[dict], lexicon: set[str]) -> Located:
    if pack.get("group") != "scenario":
        return [(None, "shape: dialogues are allowed only in scenario packs")]
    dialogues = pack["dialogues"]
    if not isinstance(dialogues, list):
        return [(None, "shape: 'dialogues' must be a list")]
    located: Located = []
    seen = set()
    for n, d in enumerate(dialogues):
        errors = []
        where = f"dialogue {n}"
        if not isinstance(d, dict):
            located.append((n, f"shape: {where}: not an object"))
            continue
        did = d.get("id")
        if not _text(did):
            errors.append(f"shape: {where}: needs a non-empty, trimmed 'id'")
        else:
            where = f"dialogue '{did}'"
            if did in seen:
                errors.append(f"shape: {where}: duplicate dialogue id")
            seen.add(did)
        if not _text(d.get("title")):
            errors.append(f"shape: {where}: needs a non-empty, trimmed 'title'")
        if d.get("level") not in LEVELS:
            errors.append(f"shape: {where}: level {d.get('level')!r} is not A1|A2")
        if not isinstance(d.get("nativeChecked"), bool):
            errors.append(f"shape: {where}: 'nativeChecked' must be true or false (new dialogues ship false)")
        extra = set(d) - DIALOGUE_KEYS
        if extra:
            errors.append(f"shape: {where}: unknown keys {sorted(extra)}")
        lines = d.get("lines")
        if not isinstance(lines, list) or not MIN_LINES <= len(lines) <= MAX_LINES:
            count = len(lines) if isinstance(lines, list) else "no list of"
            errors.append(f"shape: {where}: needs {MIN_LINES}-{MAX_LINES} lines (has {count})")
        for k, line in enumerate(lines if isinstance(lines, list) else []):
            lwhere = f"{where} line {k}"
            if isinstance(line, dict) and line.get("who") not in WHO:
                errors.append(f"shape: {lwhere}: who {line.get('who')!r} is not A|B")
            # Dialogue lines skip the band gate: "Sim, obrigado." is a natural reply.
            errors += _check_line(line, lwhere, LINE_KEYS, pack, db, context, lexicon, band=False)
        located += [(n, e) for e in errors]
    return located


def validate(pack: dict, db: sqlite3.Connection, context: Sequence[dict] = ()) -> list[str]:
    """Errors in one v2 pack; context is the other packs in the run."""
    if not isinstance(pack, dict):
        return [f"shape: pack is a {type(pack).__name__}, not an object"]
    errors = _check_pack_keys(pack, context)
    items = pack.get("items")
    if not isinstance(items, list) or not items:
        errors.append("shape: pack needs a non-empty 'items' list")
    else:
        errors += _check_items(items, db)
    lexicon = known_lexicon(pack, db, context)
    if "sentences" in pack:
        errors += [e for _, e in _sentence_errors(pack, db, context, lexicon)]
    if "dialogues" in pack:
        errors += [e for _, e in _dialogue_errors(pack, db, context, lexicon)]
    return errors


def _load(path: Path) -> tuple[object, str | None]:
    try:
        return json.loads(path.read_text(encoding="utf-8")), None
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
        return None, f"shape: can't read the pack: {e}"


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        print("usage: python validate_packs.py <dictionary.db> <pack.json>...", file=sys.stderr)
        return 2
    db_path = Path(argv[1])
    if not db_path.is_file():
        print(f"dictionary not found: {db_path}", file=sys.stderr)
        return 2
    loaded = [(Path(name), *_load(Path(name))) for name in argv[2:]]
    packs = [pack for _, pack, _ in loaded if isinstance(pack, dict)]
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    total = 0
    try:
        for path, pack, load_error in loaded:
            if load_error:
                errors = [load_error]
            elif not isinstance(pack, dict):
                errors = [f"shape: pack is a {type(pack).__name__}, not an object"]
            else:
                errors = validate(pack, db, [p for p in packs if p is not pack])
                if pack.get("id") != path.stem:
                    errors.append(f"shape: pack id {pack.get('id')!r} doesn't match the file name '{path.stem}'")
            for e in errors:
                print(f"{path.name}: {e}")
            if isinstance(pack, dict):
                for w in warnings(pack, [p for p in packs if p is not pack]):
                    print(f"{path.name}: warning: {w}")
                counts = ", ".join(
                    f"{len(pack[k]) if isinstance(pack.get(k), list) else 0} {k}"
                    for k in ("items", "sentences", "dialogues")
                )
                print(f"{path.name}: {counts}, {len(errors)} errors")
            total += len(errors)
    finally:
        db.close()
    print(f"{total} errors")
    return 1 if total else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
