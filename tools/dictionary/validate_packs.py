"""Validate hand-written topic packs against dictionary.db.

Usage: python validate_packs.py <dictionary.db> <pack.json>...

Prints each error as "<file>: <error>", then "<n> errors"; exits 1 if any.

Pack format (see app-content/topics/):
    {"id": "restaurant", "name": "At the restaurant",
     "items": [{"pt": "a ementa", "en": "the menu", "kind": "word", "pos": "noun"},
               {"pt": "a conta, por favor", "en": "the bill, please", "kind": "phrase"}]}

Rules checked:
- Shape: id, name, items; each item has non-empty pt and en, kind word|phrase;
  words have pos noun|verb|adj|other; phrases have no pos; no duplicate pt
  (item id = "<pack id>:<pt>").
- Words: the lemma is pt with a leading article (o/a/os/as/um/uma) stripped. It
  must exist in the dictionary with the item's pos. Nouns need an article that
  agrees with the dictionary gender (mf takes either); a noun with no gender in
  the dictionary is reported, because the app would show it without an article.
  Other parts of speech take no article.
- Phrases: every token that isn't on FUNCTION_WORDS must be a lemma or a form.
  A hyphenated token that isn't itself a word is checked part by part
  (enclisis: chamo-me, diga-me).
- pt-PT, which the dictionary can't check: BRAZILIAN maps Brazilian choices
  that are also real pt-PT words (or pt-PT-looking phrases) to the pt-PT word
  to use; "estar + gerund" (estou comendo) and a phrase starting with an
  unstressed object pronoun (me chamo) are reported.
"""
import json
import re
import sqlite3
import sys
from pathlib import Path

ARTICLE_GENDER = {"o": "m", "os": "m", "um": "m", "a": "f", "as": "f", "uma": "f"}
POS = {"noun", "verb", "adj", "other"}
KINDS = {"word", "phrase"}

# Articles, prepositions, contractions and clitics a phrase may use without a lookup.
FUNCTION_WORDS = {
    "a", "o", "as", "os", "um", "uma", "de", "do", "da", "em", "no", "na",
    "por", "para", "com", "e", "se", "me", "te",
}

# Brazilian choice -> pt-PT word to use. Each key is a real word (or phrase)
# that a Brazil-trained writer might reach for, which the dictionary can't
# reject: either it is also pt-PT with another meaning (banheiro = lifeguard,
# trem = set/kit), or it is built from pt-PT words (café da manhã).
BRAZILIAN = {
    "trem": "comboio",
    "time": "equipa",
    "banheiro": "casa de banho",
    "café da manhã": "pequeno-almoço",
    "goleiro": "guarda-redes",
    "gramado": "relvado",
    "gol": "golo",
    "garçom": "empregado (de mesa)",
    "cardápio": "ementa",
    "açougue": "talho",
    "açougueiro": "talhante",
    "ônibus": "autocarro",
    "celular": "telemóvel",
    "suco": "sumo",
    "geladeira": "frigorífico",
    "ponto de ônibus": "paragem",
    "torcedor": "adepto",
    "pênalti": "penálti",
    "contato": "contacto",
    "recepção": "receção",
    "xícara": "chávena",
    "sorvete": "gelado",
}

# estar forms that, followed by a gerund, are Brazilian progressive (pt-PT: estar a + infinitive).
ESTAR = {"estou", "estás", "está", "estamos", "estão", "estava", "estavas",
         "estávamos", "estavam", "estive", "esteve", "estivemos", "estiveram"}
GERUND = re.compile(r"\w+[aeiô]ndo$")
# Unstressed object pronouns that pt-PT doesn't put first in a sentence
# (pt-PT: chamo-me). "se" and "nos" are left out: they also start sentences
# as "if" and "em + os".
CLITIC_START = {"me", "te", "lhe", "lhes", "vos"}

TOKEN = re.compile(r"[\w-]+")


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
        parts = [p for p in token.split("-") if p]
        return bool(parts) and all(p in FUNCTION_WORDS or _resolves(db, p) for p in parts)
    return False


def _brazilian(pt: str) -> list[str]:
    text = " " + " ".join(TOKEN.findall(pt.lower())) + " "
    return [
        f"'{pt}': '{br}' is the Brazilian choice; use '{ptpt}'"
        for br, ptpt in BRAZILIAN.items()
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
    known = {g for g in genders if g}
    if not known:
        return [f"'{pt}': '{lemma}' has no gender in the dictionary, so the app shows no article"]
    if not article:
        return [f"'{pt}': a noun needs its article (o/a/um/uma/os/as)"]
    want = ARTICLE_GENDER[article]
    if not any(g == want or g == "mf" for g in known):
        return [f"'{pt}': article '{article}' is {want} but '{lemma}' has gender {'/'.join(sorted(known))}"]
    return []


def _check_phrase(item: dict, db: sqlite3.Connection) -> list[str]:
    pt = item["pt"]
    tokens = TOKEN.findall(pt.lower())
    errors = [f"'{pt}': '{t}' is not in the dictionary" for t in tokens if not _token_ok(db, t)]
    for prev, tok in zip(tokens, tokens[1:]):
        if prev in ESTAR and GERUND.match(tok):
            errors.append(f"'{pt}': '{prev} {tok}' is the Brazilian gerund; use '{prev} a' + infinitive")
    if tokens and tokens[0] in CLITIC_START:
        errors.append(f"'{pt}': starts with the clitic '{tokens[0]}'; pt-PT puts it after the verb (chamo-me)")
    return errors


def validate(pack: dict, db: sqlite3.Connection) -> list[str]:
    errors = []
    for key in ("id", "name"):
        if not isinstance(pack.get(key), str) or not pack.get(key).strip():
            errors.append(f"pack needs a non-empty '{key}'")
    items = pack.get("items")
    if not isinstance(items, list) or not items:
        errors.append("pack needs a non-empty 'items' list")
        return errors

    seen = set()
    for n, item in enumerate(items):
        where = f"item {n}"
        if not isinstance(item, dict):
            errors.append(f"{where}: not an object")
            continue
        pt, en, kind = item.get("pt"), item.get("en"), item.get("kind")
        if not isinstance(pt, str) or not pt.strip() or pt != pt.strip():
            errors.append(f"{where}: empty or untrimmed 'pt'")
            continue
        where = f"item {n} '{pt}'"
        if pt in seen:
            errors.append(f"{where}: duplicate pt (item ids are '<pack id>:<pt>')")
        seen.add(pt)
        if not isinstance(en, str) or not en.strip():
            errors.append(f"{where}: empty 'en'")
        if kind not in KINDS:
            errors.append(f"{where}: kind {kind!r} is not word|phrase")
            continue
        if kind == "phrase":
            if "pos" in item:
                errors.append(f"{where}: a phrase must not have 'pos'")
            errors += _check_phrase(item, db)
        else:
            if "pos" not in item:
                errors.append(f"{where}: a word needs 'pos'")
                continue
            if item["pos"] not in POS:
                errors.append(f"{where}: pos {item['pos']!r} is not noun|verb|adj|other")
                continue
            errors += _check_word(item, db)
        errors += _brazilian(pt)
        extra = set(item) - {"pt", "en", "kind", "pos"}
        if extra:
            errors.append(f"{where}: unknown keys {sorted(extra)}")
    return errors


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        print("usage: python validate_packs.py <dictionary.db> <pack.json>...", file=sys.stderr)
        return 2
    db_path = Path(argv[1])
    if not db_path.is_file():
        print(f"dictionary not found: {db_path}", file=sys.stderr)
        return 2
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    total = 0
    try:
        for name in argv[2:]:
            path = Path(name)
            pack = json.loads(path.read_text(encoding="utf-8"))
            errors = validate(pack, db)
            if isinstance(pack, dict) and pack.get("id") != path.stem:
                errors.append(f"pack id {pack.get('id')!r} doesn't match the file name '{path.stem}'")
            for e in errors:
                print(f"{path.name}: {e}")
            items = pack.get("items") or []
            print(f"{path.name}: {len(items)} items, {len(errors)} errors")
            total += len(errors)
    finally:
        db.close()
    print(f"{total} errors")
    return 1 if total else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
