"""Sanity-check a dictionary.db built from the real kaikki extract.

Usage: python check_real.py [data/dictionary.db]

Prints "OK" and the db size, or exits non-zero naming the first failed check.
"""

import json
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import BRAZIL_USAGE_GLOSS, POINTER_GLOSS  # noqa: E402  (one definition each)

MAX_POINTER_FIRST = 0.01  # at most 1% of lemmas may still show a pointer first


class CheckFailed(Exception):
    pass


def check(condition: bool, message: str) -> None:
    if not condition:
        raise CheckFailed(message)


def nouns(conn: sqlite3.Connection, word: str) -> list[tuple[str | None, list[str]]]:
    rows = conn.execute("SELECT gender, senses FROM lemma WHERE word = ? AND pos = 'noun'", (word,)).fetchall()
    return [(gender, json.loads(senses)) for gender, senses in rows]


def check_noun(conn: sqlite3.Connection, word: str, gender: str, sense: str | None = None, contains: str | None = None) -> None:
    rows = nouns(conn, word)
    check(bool(rows), f"{word}: no noun lemma")
    matching = [
        r for r in rows
        if r[0] == gender
        and (sense is None or sense in r[1])
        and (contains is None or any(contains in s and not POINTER_GLOSS.match(s) for s in r[1]))
    ]
    want = f"gender {gender}" + (f" with sense {sense!r}" if sense else "") + (
        f" with a non-pointer sense containing {contains!r}" if contains else "")
    check(bool(matching), f"{word}: no noun lemma with {want}; got {rows}")


def run(db_path: Path) -> int:
    check(db_path.is_file(), f"dictionary not found: {db_path}")
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        check_noun(conn, "comboio", "m", "train")
        check_noun(conn, "ementa", "f")
        check_noun(conn, "conta", "f")
        check_noun(conn, "golo", "m", contains="goal")
        check_noun(conn, "contacto", "m", contains="contact")

        verbs = conn.execute("SELECT id FROM lemma WHERE word = 'jogar' AND pos = 'verb'").fetchall()
        check(bool(verbs), "jogar: no verb lemma")
        joguei = conn.execute(
            "SELECT COUNT(*) FROM form JOIN lemma ON lemma.id = form.lemma_id "
            "WHERE form.form = 'joguei' AND lemma.word = 'jogar' AND lemma.pos = 'verb'"
        ).fetchone()[0]
        check(joguei > 0, "jogar: form 'joguei' missing")

        # Brazilian *usage* is gone; Brazilian *things* stay (Oli's call).
        usage = [
            (word, sense)
            for word, senses in conn.execute("SELECT word, senses FROM lemma")
            for sense in json.loads(senses)
            if BRAZIL_USAGE_GLOSS.search(sense)
        ]
        check(not usage, f"senses are Brazilian-usage markers: {usage[:5]}")
        # Brazilian lemmas Wiktionary leaves untagged are gone (Task 2b);
        # their pt-PT counterparts, and tu, stay.
        for word in ("contato", "recepção", "pênalti", "ônibus", "xícara", "trem", "torcedor"):
            n = conn.execute("SELECT COUNT(*) FROM lemma WHERE word = ?", (word,)).fetchone()[0]
            check(n == 0, f"{word}: Brazilian lemma present ({n} rows)")
        for word in ("contacto", "receção", "penálti", "tu"):
            n = conn.execute("SELECT COUNT(*) FROM lemma WHERE word = ?", (word,)).fetchone()[0]
            check(n > 0, f"{word}: pt-PT lemma missing")

        # Ruling 13: pre-AO90 spellings are forms of the current word; Brazilian
        # spellings are no form at all; dropped nouns stay verb forms (anime).
        def form_of(form):
            return conn.execute(
                "SELECT lemma.word, form.tags FROM form JOIN lemma ON lemma.id = form.lemma_id WHERE form.form = ?",
                (form,),
            ).fetchall()
        check(("detetar", '["pre-AO90"]') in form_of("detectar"), f"detectar: not a pre-AO90 form of detetar: {form_of('detectar')}")
        check(("receção", '["pre-AO90"]') in form_of("recepção"), f"recepção: not a pre-AO90 form of receção: {form_of('recepção')}")
        check(not form_of("econômico"), f"econômico: stored as a form: {form_of('econômico')}")
        check(any(w == "animar" for w, _ in form_of("anime")), "anime: no longer a form of animar")

        # Pointers resolve within their POS only (noun<->adj allowed): no homographs.
        for word, bad in (("tou", "hello"), ("fêz", "faeces")):
            hits = [
                (pos, senses) for pos, senses in conn.execute("SELECT pos, senses FROM lemma WHERE word = ?", (word,))
                if any(bad in x for x in json.loads(senses))
            ]
            check(not hits, f"{word}: has a homograph sense containing {bad!r}: {hits}")
        capoeira = [json.loads(s) for (s,) in conn.execute("SELECT senses FROM lemma WHERE word = 'capoeira'")]
        check(any("martial art" in x for senses in capoeira for x in senses),
              f"capoeira: no martial-art sense; got {capoeira}")

        total = conn.execute("SELECT COUNT(*) FROM lemma").fetchone()[0]
        pointer_first = sum(
            1 for (senses,) in conn.execute("SELECT senses FROM lemma")
            if POINTER_GLOSS.match(json.loads(senses)[0])
        )
        share = pointer_first / total
        print(f"first sense still a pointer: {pointer_first:,} of {total:,} lemmas ({share:.2%})")
        check(share <= MAX_POINTER_FIRST, f"{share:.2%} of lemmas show a pointer first (max {MAX_POINTER_FIRST:.0%})")
    finally:
        conn.close()

    size = db_path.stat().st_size
    print(f"OK {db_path} {size:,} bytes ({size / 1e6:.1f} MB)")
    return 0


def main(argv: list[str]) -> int:
    if len(argv) > 2:
        print("usage: python check_real.py [data/dictionary.db]", file=sys.stderr)
        return 2
    db_path = Path(argv[1]) if len(argv) == 2 else Path(__file__).parent / "data" / "dictionary.db"
    try:
        return run(db_path)
    except CheckFailed as e:
        print(f"FAIL {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
