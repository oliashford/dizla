"""Build a pt-PT dictionary.db from the kaikki.org Wiktionary Portuguese extract.

Usage: python build.py <kaikki.jsonl> <out.db>

Standard library only. The output is a read-only SQLite file shipped in the app.
"""

import json
import re
import sqlite3
import sys
import unicodedata
from itertools import combinations
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # also under python -I
from brazilian import BRAZILIAN_LEMMAS  # noqa: E402  (shared with validate_packs.py)

POS_MAP = {"noun": "noun", "verb": "verb", "adj": "adj"}
# Proper names, affixes and characters are not learner words.
DROP_POS = {
    "name", "prefix", "suffix", "infix", "interfix", "circumfix", "affix",
    "character", "letter", "symbol", "punct",
}
# Proper names kept as learner words (stored with pos 'other'): holidays,
# God, and the countries/places a pt-PT learner meets first. "Brasil" is the
# country's name, a fact rather than Brazilian usage.
KEEP_NAMES = {
    "Natal", "Páscoa", "Carnaval", "Deus",
    "Portugal", "Lisboa", "Porto", "Europa", "Inglaterra", "Espanha", "França", "Brasil",
    "Algarve", "Madeira", "Açores", "Coimbra",
}
# In a kept name, senses that are people's names ("a surname") are dropped.
PERSON_NAME_GLOSS = re.compile(r"^an? (?:[\w-]+ ){0,3}(?:surname|given name)\b", re.I)
# Glosses that mark Brazilian *usage* (a Brazilian word or spelling), as
# found in the extract. Senses merely *about* Brazil (capoeira, carioca,
# Brazilian dishes or parties) don't match and are kept.
BRAZIL_USAGE_GLOSS = re.compile(
    r"Brazil(?:ian)? (?:Portuguese )?(?:standard )?(?:spelling|form) of"  # "Brazilian Portuguese standard spelling of oxigénio", "Brazil spelling of skatista"
    # eye dialect / pronunciation spellings of Brazilian speech: "representing Brazil
    # Portuguese", "… Northeast Brazil …", "… rural Brazilian …", "… Caipira …",
    # "… Rio de Janeiro …", "… Minas Gerais …" (Lisbon, Porto, Azores etc. are not markers)
    r"|representing [\w ]*?(?:Brazil(?:ian)?|Caipira|Rio de Janeiro|Minas Gerais)\b[\w ]*?Portuguese"
    r"|of Brazilian usage"                                                # "a male given name of Brazilian usage"
    r"|Brazilian variant of"                                              # "Brazilian variant of Jerónimo"
)
# Display text that only points at another word: "European Portuguese
# standard form of gol", "alternative spelling of X", "obsolete form of X".
# The gloss must START with the pointer phrase, optionally after these
# modifiers (all seen in the extract), so "label in the form of a sticker"
# is a real sense.
POINTER_MODIFIERS = (
    "alternative", "pre-reform", "obsolete", "archaic", "dated", "nonstandard",
    "superseded", "rare", "uncommon", "informal", "proscribed", "prescribed",
    "standard", "european", "brazilian", "brazil", "portugal", "madeira", "portuguese",
    "eye", "dialect", "pronunciation", "letter-case", "honorific",
    "apocopic", "syncopic", "apheretic", "adapted", "unadapted",
    "filter-avoidance", "censored", "pet", "or", "rural",
)
POINTER_GLOSS = re.compile(
    r"^((?:(?:" + "|".join(re.escape(m) for m in POINTER_MODIFIERS) + r") )*)(?:form|spelling) of (.+)$",
    re.I,
)
MAX_HOPS = 2
# Pointers that name the pt-PT standard: "European Portuguese standard
# spelling of recepção", "European Portuguese form of gêiser", "Portugal form
# of anime". Their target is the Brazilian counterpart (see Resolver).
PT_STANDARD_GLOSS = re.compile(r"^(?:European Portuguese(?: standard)?|Portugal) (?:form|spelling) of ", re.I)
# Silent consonants AO90 removed from pt-PT spelling (detectar -> detetar,
# acção -> ação, óptica -> ótica): a c or p before c, ç or t.
SILENT_CONSONANT = re.compile(r"[cp](?=[cçt])")


def is_pre_ao90(current: str, older: str) -> bool:
    """True if `older` is `current` with one or more silent c/p put back, i.e.
    the pt-PT spelling before AO90. Brazilian counterparts differ otherwise
    (econômico, dezessete, registrar) and give False."""
    spots = [m.start() for m in SILENT_CONSONANT.finditer(older)]
    if not spots or len(older) - len(current) not in range(1, len(spots) + 1):
        return False
    for k in range(1, len(spots) + 1):
        for drop in combinations(spots, k):
            if "".join(ch for i, ch in enumerate(older) if i not in drop) == current:
                return True
    return False


# Tags of senses that are only history. An entry whose main (first) sense was
# dropped as Brazilian and that is left with only these (ônibus -> "horse bus")
# is dropped too. Requiring the first sense keeps tu ("you; thou" is tagged
# archaic, its Brazil sense comes second) and bobo ("jester", historical).
PAST_TAGS = {"historical", "obsolete", "archaic"}
# Senses that only point at another word ("alternative form of X"), by tag.
POINTER_TAGS = {"alt-of", "misspelling"}
# ...except these, which are words in their own right for a pt-PT learner:
# contractions (ao, pela), abbreviations/clippings (Sr., tele) and
# Portugal-tagged variants (aspeto, brócolos: the pt-PT form itself).
POINTER_KEEP_TAGS = {"contraction", "abbreviation", "Portugal"}
SKIP_FORM_TAGS = {"table-tags", "inflection-template", "romanization", "class"}
MAX_SENSES = 3
BRACKET = re.compile(r"\s*\([^()]*\)")  # innermost (...) only; applied until none left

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


# Inflection glosses the extract leaves untagged, e.g. every "-aram" entry:
# "third-person plural preterite/pluperfect indicative of achar".
INFLECTION_GLOSS = re.compile(r"^(first|second|third)-person (singular|plural)\b.* of \S+$")


def is_form_of(sense: dict) -> bool:
    if "form-of" in (sense.get("tags") or []):
        return True
    glosses = sense.get("glosses") or []
    return bool(glosses) and bool(INFLECTION_GLOSS.match(glosses[-1]))


# Tags that make a Brazil-tagged sense or form pt-PT as well.
PORTUGAL_TAGS = {"Portugal", "Azores", "Madeira"}


def is_brazil_tagged(tags: list | None) -> bool:
    """Brazil-tagged and not also tagged Portugal (or the Azores/Madeira)."""
    tags = tags or []
    return "Brazil" in tags and not PORTUGAL_TAGS.intersection(tags)


def is_brazil(sense: dict) -> bool:
    """Brazilian usage: Brazil-only by tag, or its gloss is a Brazilian-usage
    marker ("Brazilian Portuguese standard spelling of ..."). A sense that is
    only about a Brazilian thing ("a martial art developed in Brazil") is not."""
    if is_brazil_tagged(sense.get("tags")):
        return True
    glosses = sense.get("glosses") or []
    return bool(glosses) and bool(BRAZIL_USAGE_GLOSS.search(glosses[-1]))


def is_pointer(sense: dict) -> bool:
    """Only points at another word (see POINTER_KEEP_TAGS for exceptions)."""
    tags = sense.get("tags") or []
    return bool(POINTER_TAGS.intersection(tags)) and not POINTER_KEEP_TAGS.intersection(tags)


def strip_brackets(text: str) -> str:
    """Remove (...) notes, nested ones included: 'if (a (b) c)' -> 'if'.
    A bracket left unmatched by a source typo is dropped on its own."""
    while True:
        stripped = BRACKET.sub("", text)
        if stripped == text:
            break
        text = stripped
    return re.sub(r"\s+", " ", re.sub(r"[()]", " ", text)).strip()


def display_sense(sense: dict) -> str:
    """The last gloss with bracketed notes removed, trimmed ('' if none)."""
    glosses = sense.get("glosses") or []
    if not glosses:
        return ""
    return strip_brackets(glosses[-1])


GENDER_CODES = {
    "mf": {"m", "f"}, "mfbysense": {"m", "f"}, "mfequiv": {"m", "f"},
    "m": {"m"}, "m-p": {"m"},
    "f": {"f"}, "f-p": {"f"},
}
DROP_QUALIFIERS = ("obsolete", "nonstandard", "rare", "less common", "proscribed")


def _keep_qualifier(qualifier: str) -> bool:
    # Commas separate labels inside <...>; "<l:less,common>" means "less common".
    q = qualifier.lower().replace(",", " ")
    if "brazil" in q and "portugal" not in q:
        return False
    return not any(word in q for word in DROP_QUALIFIERS)


def _split_spec(value: str) -> list[str]:
    """Split on commas outside <...>: 'f,m<l:Brazil,Portugal>' -> ['f', 'm<l:Brazil,Portugal>']."""
    parts, depth, start = [], 0, 0
    for i, c in enumerate(value):
        if c == "<":
            depth += 1
        elif c == ">":
            depth = max(depth - 1, 0)
        elif c == "," and depth == 0:
            parts.append(value[start:i])
            start = i + 1
    parts.append(value[start:])
    return parts


def parse_gender(spec_values: list[str]) -> str | None:
    """Gender from Wiktionary gender specs like 'm', 'f-p', 'm<l:Brazil>,f<l:Portugal>'.

    Parts qualified as Brazil-only, obsolete, nonstandard, rare, less common or
    proscribed are ignored. Codes other than m/f/mf variants (n, ?, pt, ...) give nothing.
    """
    genders: set[str] = set()
    for value in spec_values:
        for part in _split_spec(str(value)):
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


def pointer_target(sense: dict) -> str | None:
    """The word a pointer sense points at, or None if it isn't a pointer gloss."""
    m = POINTER_GLOSS.match(display_sense(sense))
    if not m:
        return None
    alt = sense.get("alt_of") or []
    if alt and alt[0].get("word"):
        return alt[0]["word"]
    return re.split(r"[;:,]", m.group(2))[0].strip().rstrip(".") or None


class Resolver:
    """English senses of every word in the extract, to resolve pointer senses.

    Built in a first pass over all pt entries (dropped ones too: a pt-PT form
    may point at a Brazil-only lemma such as gol). Holds, per word and POS,
    the real senses (display, full glosses) and the pointer targets.
    Brazilian-usage senses (see is_brazil) are left out.
    """

    def __init__(self):
        self.real: dict[str, dict[str, list[tuple[str, list[str]]]]] = {}
        self.targets: dict[str, dict[str, list[str]]] = {}
        # Brazilian counterparts: (word, pos) named by a pt-PT-standard pointer.
        self.counterparts: set[tuple[str, str]] = set()
        # (word, pos) with a Portugal/Azores/Madeira-tagged sense: never a Brazilian counterpart.
        self.portugal: set[tuple[str, str]] = set()
        # (word, pos) of entries whose word is in BRAZILIAN_LEMMAS.
        self.listed: set[tuple[str, str]] = set()

    def add(self, entry: dict) -> None:
        word, pos = entry.get("word"), entry.get("pos")
        if word in BRAZILIAN_LEMMAS:
            for p in self.COMPATIBLE_POS.get(pos, (pos,)):
                self.listed.add((word, p))
        for s in entry.get("senses") or []:
            if PORTUGAL_TAGS.intersection(s.get("tags") or []):
                self.portugal.add((word, pos))
            if is_form_of(s) or is_brazil(s):
                continue
            d = display_sense(s)
            if not d:
                continue
            target = pointer_target(s)
            if target:
                self.targets.setdefault(word, {}).setdefault(pos, []).append(target)
                if PT_STANDARD_GLOSS.match(d) and (pos not in DROP_POS or word in KEEP_NAMES):
                    for p in self.COMPATIBLE_POS.get(pos, (pos,)):
                        self.counterparts.add((target, p))
            else:
                glosses = [g.lower() for g in s.get("glosses") or []]
                self.real.setdefault(word, {}).setdefault(pos, []).append((d, glosses))

    # A pointer resolves only within its POS, except nouns and adjectives
    # (many pt words are both). Any wider fallback picks unrelated homographs:
    # tou (verb) -> "hello", fêz (verb) -> "faeces".
    COMPATIBLE_POS = {"noun": ("noun", "adj"), "adj": ("adj", "noun")}

    def _by_pos(self, table: dict, word: str, pos: str) -> list:
        per_pos = table.get(word) or {}
        for p in self.COMPATIBLE_POS.get(pos, (pos,)):
            if per_pos.get(p):
                return per_pos[p]
        return []

    def is_counterpart(self, word: str, pos: str) -> bool:
        """Named by a pt-PT-standard pointer, and without a Portugal-tagged sense."""
        return (word, pos) in self.counterparts and (word, pos) not in self.portugal

    def drops_form(self, form: str, pos: str) -> bool:
        """A form row `form` of a lemma in `pos` is left out when `form` is a
        dropped Brazilian word of the same POS group (noun/adj together). A
        verb inflection that shares the spelling (anime, of animar) stays."""
        return self.is_counterpart(form, pos) or (form, pos) in self.listed

    def resolve(self, word: str, pos: str, hop: int = 1) -> list[tuple[str, list[str]]]:
        """Real senses of `word` in `pos` (or a compatible POS), following
        pointers for at most MAX_HOPS hops in all."""
        real = self._by_pos(self.real, word, pos)
        if real:
            return real
        if hop >= MAX_HOPS:
            return []
        for target in self._by_pos(self.targets, word, pos):
            found = self.resolve(target, pos, hop + 1)
            if found:
                return found
        return []


def lemma_row(entry: dict, resolver: Resolver | None = None):
    """Turn one kaikki entry into (row, forms, unresolved), or a reason string
    if it isn't a lemma. `unresolved` is True when the display still holds
    pointer text because no target sense could be found."""
    is_kept_name = entry.get("pos") == "name" and entry.get("word") in KEEP_NAMES
    if entry.get("pos") in DROP_POS and not is_kept_name:
        return "pos"
    senses = entry.get("senses") or []
    if is_kept_name:
        senses = [s for s in senses if not PERSON_NAME_GLOSS.match(display_sense(s))]
        if not senses:
            return "pos"
    real = [s for s in senses if not is_form_of(s)]
    if not real:
        return "form-of"
    kept = [s for s in real if not is_brazil(s)]
    if not kept:
        return "brazil"
    if is_brazil(real[0]) and all(PAST_TAGS.intersection(s.get("tags") or []) for s in kept):
        return "brazil-remnant"
    if resolver and resolver.is_counterpart(entry.get("word"), entry.get("pos")):
        return "brazil-counterpart"
    # Last, so the stat counts only what no Wiktionary signal caught.
    if entry.get("word") in BRAZILIAN_LEMMAS:
        return "brazil-listed"

    display = []
    for s in kept:
        d = display_sense(s)
        if d and d not in display:
            display.append(d)
    if not display:
        return "no-gloss"
    if all(is_pointer(s) for s in kept if display_sense(s)):
        return "pointer"

    # Replace pointer senses by their target's senses: own real senses first.
    own, resolved, resolved_glosses, unresolved_text = [], [], [], []
    for s in kept:
        d = display_sense(s)
        if not d:
            continue
        target = pointer_target(s)
        if target is None:
            own.append(d)
            continue
        found = resolver.resolve(target, entry.get("pos")) if resolver else []
        if not found:
            unresolved_text.append(d)
        for rd, rglosses in found:
            resolved.append(rd)
            resolved_glosses.extend(rglosses)
    display = []
    for d in own + resolved:
        if d not in display:
            display.append(d)
    unresolved = not display
    if unresolved:
        display = list(dict.fromkeys(unresolved_text))

    pos = POS_MAP.get(entry.get("pos"), "other")
    # Gender only means something for nouns; adjective head args hold
    # e.g. the feminine form, which must not be read as a gender.
    gender = gender_of(entry, kept) if pos == "noun" else None
    search_en = "\n".join([g.lower() for s in kept for g in (s.get("glosses") or [])] + resolved_glosses)
    word = entry["word"]
    forms = [
        (f["form"], json.dumps(f.get("tags") or [], ensure_ascii=False))
        for f in entry.get("forms") or []
        if f.get("form")
        and not SKIP_FORM_TAGS.intersection(f.get("tags") or [])
        and not is_brazil_tagged(f.get("tags"))
        and not (resolver and resolver.drops_form(f["form"], entry.get("pos")))
    ]
    # Ruling 13: the pre-AO90 spelling this pt-PT word replaced (detectar for
    # detetar) is dropped as a lemma but kept as a form, so lookups find it.
    for s in kept:
        if PT_STANDARD_GLOSS.match(display_sense(s)):
            older = pointer_target(s)
            if older and is_pre_ao90(word, older):
                forms.append((older, json.dumps(["pre-AO90"])))
    row = (word, pos, gender, json.dumps(display[:MAX_SENSES], ensure_ascii=False), search_en, fold(word))
    return row, forms, unresolved


def _pt_entries(jsonl_path: Path):
    """Yield the lang_code 'pt' entries; bad JSON fails loudly with its line."""
    with jsonl_path.open(encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            if not line.strip():
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError as e:
                raise ValueError(f"{jsonl_path}:{lineno}: bad JSON: {e}") from e
            if entry.get("lang_code") == "pt":
                yield entry


def build(jsonl_path: Path, out_db: Path) -> dict:
    jsonl_path, out_db = Path(jsonl_path), Path(out_db)
    if not jsonl_path.is_file():
        raise FileNotFoundError(f"kaikki extract not found: {jsonl_path}")
    # Build into <out>.tmp and rename on success, so a failed run never
    # leaves a partial dictionary.db behind.
    tmp_db = out_db.with_name(out_db.name + ".tmp")
    if tmp_db.exists():
        tmp_db.unlink()

    stats = {
        "lemmas": 0, "forms": 0,
        "dropped_brazil": 0, "dropped_pos": 0, "dropped_pointer": 0,
        "dropped_brazil_listed": 0, "dropped_brazil_counterpart": 0, "dropped_brazil_remnant": 0,
        "skipped_form_of": 0, "skipped_no_gloss": 0,
        "unresolved_pointer": 0, "bytes": 0,
    }
    reasons = {"brazil": "dropped_brazil", "pos": "dropped_pos", "pointer": "dropped_pointer",
               "form-of": "skipped_form_of", "no-gloss": "skipped_no_gloss",
               "brazil-listed": "dropped_brazil_listed", "brazil-counterpart": "dropped_brazil_counterpart",
               "brazil-remnant": "dropped_brazil_remnant"}
    conn = sqlite3.connect(tmp_db)
    ok = False
    try:
        # Pass 1: every word's English senses, for resolving pointers.
        resolver = Resolver()
        for entry in _pt_entries(jsonl_path):
            resolver.add(entry)
        # Pass 2: the lemmas.
        conn.executescript(SCHEMA)
        for entry in _pt_entries(jsonl_path):
            result = lemma_row(entry, resolver)
            if isinstance(result, str):
                stats[reasons[result]] += 1
                continue
            row, forms, unresolved = result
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
            stats["unresolved_pointer"] += unresolved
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
