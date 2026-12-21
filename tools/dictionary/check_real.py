"""Sanity-check a dictionary.db built from the real kaikki extract.

Usage: python check_real.py [data/dictionary.db]

Prints "OK" and the db size, or exits non-zero naming the first failed check.
"""

import json
import sqlite3
import sys
from pathlib import Path


class CheckFailed(Exception):
    pass


def check(condition: bool, message: str) -> None:
    if not condition:
        raise CheckFailed(message)


def nouns(conn: sqlite3.Connection, word: str) -> list[tuple[str | None, list[str]]]:
    rows = conn.execute("SELECT gender, senses FROM lemma WHERE word = ? AND pos = 'noun'", (word,)).fetchall()
    return [(gender, json.loads(senses)) for gender, senses in rows]


def check_noun(conn: sqlite3.Connection, word: str, gender: str, sense: str | None = None) -> None:
    rows = nouns(conn, word)
    check(bool(rows), f"{word}: no noun lemma")
    matching = [r for r in rows if r[0] == gender and (sense is None or sense in r[1])]
    want = f"gender {gender}" + (f" with sense {sense!r}" if sense else "")
    check(bool(matching), f"{word}: no noun lemma with {want}; got {rows}")


def run(db_path: Path) -> int:
    check(db_path.is_file(), f"dictionary not found: {db_path}")
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        check_noun(conn, "comboio", "m", "train")
        check_noun(conn, "ementa", "f")
        check_noun(conn, "conta", "f")
        check_noun(conn, "golo", "m")

        verbs = conn.execute("SELECT id FROM lemma WHERE word = 'jogar' AND pos = 'verb'").fetchall()
        check(bool(verbs), "jogar: no verb lemma")
        joguei = conn.execute(
            "SELECT COUNT(*) FROM form JOIN lemma ON lemma.id = form.lemma_id "
            "WHERE form.form = 'joguei' AND lemma.word = 'jogar' AND lemma.pos = 'verb'"
        ).fetchone()[0]
        check(joguei > 0, "jogar: form 'joguei' missing")

        brazil = conn.execute("SELECT word, senses FROM lemma WHERE instr(senses, 'Brazil') > 0 LIMIT 5").fetchall()
        check(not brazil, f"senses mention Brazil: {brazil}")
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
