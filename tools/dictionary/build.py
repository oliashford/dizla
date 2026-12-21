"""Build a pt-PT dictionary.db from the kaikki.org Wiktionary Portuguese extract.

Usage: python build.py <kaikki.jsonl> <out.db>

Standard library only. The output is a read-only SQLite file shipped in the app.
"""

import json
import re
import sqlite3
import sys
import unicodedata
from pathlib import Path

POS_MAP = {"noun": "noun", "verb": "verb", "adj": "adj"}
SKIP_FORM_TAGS = {"table-tags", "inflection-template", "romanization", "class"}
MAX_SENSES = 3
BRACKETS = re.compile(r"\s*\([^)]*\)")

SCHEMA = """
CREATE TABLE lemma (
    id INTEGER PRIMARY KEY,
    word TEXT NOT NULL,
    pos TEXT NOT NULL CHECK (pos IN ('noun', 'verb', 'adj', 'other')),
    gender TEXT NULL CHECK (gender IN ('m', 'f', 'mf')),
    senses TEXT NOT NULL,     -- JSON array of <= 3 display strings
    search_en TEXT NOT NULL,  -- all kept glosses, lowercased
    search_pt TEXT NOT NULL   -- word, accent-folded
);
CREATE TABLE form (
    form TEXT NOT NULL,
    lemma_id INTEGER NOT NULL REFERENCES lemma(id),
    tags TEXT NOT NULL        -- JSON array
);
CREATE INDEX form_form ON form(form);
CREATE INDEX lemma_search_pt ON lemma(search_pt);
CREATE INDEX lemma_word ON lemma(word);
"""


def fold(text: str) -> str:
    """NFD, strip combining marks, lowercase: 'Pão' -> 'pao'."""
    decomposed = unicodedata.normalize("NFD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).lower()


def is_form_of(sense: dict) -> bool:
    return "form-of" in (sense.get("tags") or [])


def is_brazil(sense: dict) -> bool:
    return "Brazil" in (sense.get("tags") or [])


def display_sense(sense: dict) -> str:
    """The last gloss with bracketed notes removed, trimmed ('' if none)."""
    glosses = sense.get("glosses") or []
    if not glosses:
        return ""
    return BRACKETS.sub("", glosses[-1]).strip()


GENDER_CODES = {
    "mf": {"m", "f"}, "mfbysense": {"m", "f"}, "mfequiv": {"m", "f"},
    "m": {"m"}, "m-p": {"m"},
    "f": {"f"}, "f-p": {"f"},
}
DROP_QUALIFIERS = ("obsolete", "nonstandard", "rare", "less common")


def _keep_qualifier(qualifier: str) -> bool:
    q = qualifier.lower()
    if "brazil" in q and "portugal" not in q:
        return False
    return not any(word in q for word in DROP_QUALIFIERS)


def parse_gender(spec_values: list[str]) -> str | None:
    """Gender from Wiktionary gender specs like 'm', 'f-p', 'm<l:Brazil>,f<l:Portugal>'.

    Parts qualified as Brazil-only, obsolete, nonstandard, rare or less common
    are ignored. Codes other than m/f/mf variants (n, ?, pt, ...) give nothing.
    """
    genders: set[str] = set()
    for value in spec_values:
        for part in str(value).split(","):
            part = part.strip()
            base, _, qualifier = part.partition("<")
            if qualifier and not _keep_qualifier(qualifier):
                continue
            genders |= GENDER_CODES.get(base.strip(), set())
    if genders == {"m", "f"}:
        return "mf"
    if genders:
        return genders.pop()
    return None


def gender_specs(entry: dict) -> list[str]:
    head = (entry.get("head_templates") or [{}])[0]
    args = head.get("args") or {}
    if head.get("name") == "pt-noun":
        keys = ("1", "g2")
    elif head.get("name") == "head":
        keys = ("g", "g2")
    else:
        return []
    return [args[k] for k in keys if k in args]


def gender_of(entry: dict, senses: list) -> str | None:
    gender = parse_gender(gender_specs(entry))
    if gender:
        return gender
    tags = {t for s in senses for t in (s.get("tags") or [])}
    if "masculine" in tags and "feminine" in tags:
        return "mf"
    if "masculine" in tags:
        return "m"
    if "feminine" in tags:
        return "f"
    return None


def lemma_row(entry: dict):
    """Turn one kaikki entry into (row, forms), or a reason string if it isn't a lemma."""
    senses = entry.get("senses") or []
    real = [s for s in senses if not is_form_of(s)]
    if not real:
        return "form-of"
    kept = [s for s in real if not is_brazil(s)]
    if not kept:
        return "brazil"

    display = []
    for s in kept:
        d = display_sense(s)
        if d and d not in display:
            display.append(d)
    if not display:
        return "no-gloss"

    pos = POS_MAP.get(entry.get("pos"), "other")
    # Gender only means something for nouns; adjective head args hold
    # e.g. the feminine form, which must not be read as a gender.
    gender = gender_of(entry, kept) if pos == "noun" else None
    search_en = "\n".join(g.lower() for s in kept for g in (s.get("glosses") or []))
    word = entry["word"]
    forms = [
        (f["form"], json.dumps(f.get("tags") or [], ensure_ascii=False))
        for f in entry.get("forms") or []
        if f.get("form")
        and not SKIP_FORM_TAGS.intersection(f.get("tags") or [])
        and "Brazil" not in (f.get("tags") or [])
    ]
    row = (word, pos, gender, json.dumps(display[:MAX_SENSES], ensure_ascii=False), search_en, fold(word))
    return row, forms


def build(jsonl_path: Path, out_db: Path) -> dict:
    jsonl_path, out_db = Path(jsonl_path), Path(out_db)
    if not jsonl_path.is_file():
        raise FileNotFoundError(f"kaikki extract not found: {jsonl_path}")
    # Build into <out>.tmp and rename on success, so a failed run never
    # leaves a partial dictionary.db behind.
    tmp_db = out_db.with_name(out_db.name + ".tmp")
    if tmp_db.exists():
        tmp_db.unlink()

    stats = {"lemmas": 0, "forms": 0, "dropped_brazil": 0, "bytes": 0}
    conn = sqlite3.connect(tmp_db)
    ok = False
    try:
        conn.executescript(SCHEMA)
        with jsonl_path.open(encoding="utf-8") as f:
            for lineno, line in enumerate(f, 1):
                if not line.strip():
                    continue
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError as e:
                    raise ValueError(f"{jsonl_path}:{lineno}: bad JSON: {e}") from e
                if entry.get("lang_code") != "pt":
                    continue
                result = lemma_row(entry)
                if result == "brazil":
                    stats["dropped_brazil"] += 1
                    continue
                if isinstance(result, str):
                    continue
                row, forms = result
                cur = conn.execute(
                    "INSERT INTO lemma (word, pos, gender, senses, search_en, search_pt) VALUES (?, ?, ?, ?, ?, ?)",
                    row,
                )
                conn.executemany(
                    "INSERT INTO form (form, lemma_id, tags) VALUES (?, ?, ?)",
                    [(form, cur.lastrowid, tags) for form, tags in forms],
                )
                stats["lemmas"] += 1
                stats["forms"] += len(forms)
        conn.commit()
        conn.execute("VACUUM")
        ok = True
    finally:
        conn.close()
        if not ok:
            tmp_db.unlink(missing_ok=True)
    tmp_db.replace(out_db)
    stats["bytes"] = out_db.stat().st_size
    return stats


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print("usage: python build.py <kaikki.jsonl> <out.db>", file=sys.stderr)
        return 2
    stats = build(Path(argv[1]), Path(argv[2]))
    print(json.dumps(stats))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
