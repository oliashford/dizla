"""Validate hand-written v2 content packs (core path and scenarios) against dictionary.db.

Usage: python validate_packs.py <dictionary.db> <pack.json>...

Any mix of core and scenario files; each pack is validated with the others as
its context. Prints each error as "<file>: <error>" and each warning as
"<file>: warning: <warning>", then "<n> errors"; exits 1 if any error.
Warnings (see WARN) never fail the run. Every error starts with its gate
(see GATES), e.g. "dictionary: 'o trem': 'trem' is not in the dictionary".

Pack format (v2; see docs/superpowers/plans/2026-12-25-content-model-pilot.md):
    {"id": "coping", "name": "Coping and politeness", "group": "core", "order": 1, "level": "A1",
     "items": [{"pt": "pode repetir?", "en": "can you say that again?", "kind": "chunk"},
               {"pt": "Queria ___, se faz favor.", "en": "I'd like ___, please.", "kind": "frame"},
               {"pt": "ter", "en": "to have", "kind": "verb", "forms": [{"pt": "tenho", "en": "I have"}]},
               {"pt": "a conta", "en": "the bill", "kind": "word", "pos": "noun"}],
     "sentences": [{"pt": "...", "en": "...", "teaches": ["pode repetir?"]}],
     "dialogues": [{"id": "cafe-1", "title": "...", "level": "A1", "nativeChecked": false,
                    "lines": [{"who": "A", "pt": "...", "en": "..."}, ...]}]}

Gates checked here:
- shape: pack keys (group core|scenario; order a unique integer >= 1 on core
  packs only; level A1|A2; unique ids across the run); each item has
  non-empty, trimmed pt and en, kind chunk|frame|verb|word, no duplicate pt
  (item id = "<pack id>:<pt>"); pos only on words (noun|adj|other); forms only
  on verbs; a frame has "___" exactly once; sentences have a non-empty
  teaches list; dialogues only in scenarios, 2-10 lines, who A|B,
  nativeChecked a boolean.
- dictionary: words: the lemma is pt with a leading article (o/a/os/as/um/uma)
  stripped. It must exist in the dictionary with the item's pos.
  Nouns (Ruling 11): the WRITTEN article is the gender source (o/os/um -> m,
  a/as/uma -> f); the app shows a pack item's pt exactly as written and never
  takes its article from the db. So every noun item must start with an article,
  and as a sanity check at least one of the lemma's db noun rows must agree with
  it (m or mf for o; f or mf for a). Other parts of speech take no article.
  Verbs: the lemma must be a verb, and each form a form row of that lemma.
  Chunks, frames (ignoring ___), sentences and dialogue lines: every token
  that isn't on FUNCTION_WORDS must be a lemma or a form. A hyphenated token
  that isn't itself a word is checked part by part (enclisis: chamo-me).
- brazilian (pt-PT, which the dictionary can't check): BRAZILIAN (shared with
  build.py) and SENTENCE_BRAZILIAN (validator only) map Brazilian choices
  that are also real pt-PT words (or pt-PT-looking phrases) to the pt-PT word
  to use, matched on whole tokens; estar/andar/ficar + gerund (estou comendo;
  gerunds are found by the db's "gerund" form tag) and text starting with an
  unstressed object pronoun (me chamo) are reported. WARN words (você) are
  warnings only.
The band, known, teaches and frame gates are not checked yet.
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
SENTENCE_KEYS = {"pt", "en", "teaches"}
DIALOGUE_KEYS = {"id", "title", "level", "nativeChecked", "lines"}
LINE_KEYS = {"who", "pt", "en"}
WHO = ("A", "B")
MIN_LINES, MAX_LINES = 2, 10

# Articles, prepositions, contractions and clitics a chunk or sentence may use without a lookup.
FUNCTION_WORDS = {
    "a", "o", "as", "os", "um", "uma", "de", "do", "da", "em", "no", "na",
    "por", "para", "com", "e", "se", "me", "te",
}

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
    if token in FUNCTION_WORDS or _resolves(db, token):
        return True
    if "-" in token:
        return all(p in FUNCTION_WORDS or _resolves(db, p) for p in token.split("-"))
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
    # A frame that opens with its blank has no first word of its own.
    if toks and toks[0] in CLITIC_START and not pt.lstrip().startswith(BLANK):
        found.append(("brazilian", f"'{pt}': starts with the clitic '{toks[0]}'; pt-PT puts it after the verb (chamo-me)"))
    found += [("brazilian", m) for m in _brazilian(pt)]
    return found


def check_sentence(pt: str, pack: dict, db: sqlite3.Connection, context: list[dict]) -> list[tuple[str, str]]:
    """(gate, message) pairs for one sentence or dialogue line.

    Checks the dictionary and brazilian gates. pack and context (the other
    packs in the run) are for the band, known, teaches and frame gates,
    which are not checked yet.
    """
    return _language(pt, db)


def _texts(pack: dict) -> list[str]:
    """Every pt string in a pack's items, sentences and dialogue lines, skipping bad shapes."""
    found = []
    for key in ("items", "sentences"):
        entries = pack.get(key)
        if isinstance(entries, list):
            found += [e["pt"] for e in entries if isinstance(e, dict) and isinstance(e.get("pt"), str)]
    dialogues = pack.get("dialogues")
    if isinstance(dialogues, list):
        for d in dialogues:
            lines = d.get("lines") if isinstance(d, dict) else None
            if isinstance(lines, list):
                found += [ln["pt"] for ln in lines if isinstance(ln, dict) and isinstance(ln.get("pt"), str)]
    return found


def warnings(pack: dict, context: Sequence[dict] = ()) -> list[str]:
    """Non-fatal notes on a pack's pt text (see WARN). context is unused for now."""
    if not isinstance(pack, dict):
        return []
    found = []
    for pt in _texts(pack):
        text = _padded(pt)
        found += [f"'{pt}': {why}" for w, why in WARN.items() if f" {w} " in text]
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
            errors.append(f"shape: {where}: duplicate pt (item ids are '<pack id>:<pt>')")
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
                context: Sequence[dict]) -> list[str]:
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
    return errors + [f"{gate}: {where}: {m}" for gate, m in check_sentence(pt, pack, db, list(context))]


def _check_sentences(pack: dict, db: sqlite3.Connection, context: Sequence[dict]) -> list[str]:
    sentences = pack["sentences"]
    if not isinstance(sentences, list):
        return ["shape: 'sentences' must be a list"]
    errors = []
    for n, s in enumerate(sentences):
        where = f"sentence {n}"
        if isinstance(s, dict):
            teaches = s.get("teaches")
            if not isinstance(teaches, list) or not teaches or not all(_text(t) for t in teaches):
                errors.append(f"shape: {where}: 'teaches' must be a non-empty list of item pts")
        errors += _check_line(s, where, SENTENCE_KEYS, pack, db, context)
    return errors


def _check_dialogues(pack: dict, db: sqlite3.Connection, context: Sequence[dict]) -> list[str]:
    if pack.get("group") != "scenario":
        return ["shape: dialogues are allowed only in scenario packs"]
    dialogues = pack["dialogues"]
    if not isinstance(dialogues, list):
        return ["shape: 'dialogues' must be a list"]
    errors = []
    seen = set()
    for n, d in enumerate(dialogues):
        where = f"dialogue {n}"
        if not isinstance(d, dict):
            errors.append(f"shape: {where}: not an object")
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
            if not isinstance(lines, list):
                continue
        for k, line in enumerate(lines):
            lwhere = f"{where} line {k}"
            if isinstance(line, dict) and line.get("who") not in WHO:
                errors.append(f"shape: {lwhere}: who {line.get('who')!r} is not A|B")
            errors += _check_line(line, lwhere, LINE_KEYS, pack, db, context)
    return errors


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
    if "sentences" in pack:
        errors += _check_sentences(pack, db, context)
    if "dialogues" in pack:
        errors += _check_dialogues(pack, db, context)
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
