# Dictionary build

Turns the kaikki.org Wiktionary Portuguese extract (JSON Lines) into the
read-only `dictionary.db` the app ships. Standard library only.

## Source and licence

- Source: <https://kaikki.org/dictionary/Portuguese/kaikki.org-dictionary-Portuguese.jsonl>
  (kaikki.org's wiktextract of English Wiktionary; the copy built from was
  610,118,098 bytes, fetched 2026-12-21).
- Licence: the content comes from [Wiktionary](https://en.wiktionary.org/) and is
  licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
  (and GFDL). `dictionary.db` is a derived work under the same licence; the app
  must credit "Wiktionary contributors (via kaikki.org), CC BY-SA 4.0".

## Setup

```bash
uv venv --python cpython-3.12-macos-aarch64-none tools/dictionary/.venv
uv pip install -p tools/dictionary/.venv pytest
```

## Build

```bash
cd tools/dictionary
curl -fL -o data/kaikki.org-dictionary-Portuguese.jsonl \
  https://kaikki.org/dictionary/Portuguese/kaikki.org-dictionary-Portuguese.jsonl
.venv/bin/python build.py data/kaikki.org-dictionary-Portuguese.jsonl data/dictionary.db
.venv/bin/python check_real.py data/dictionary.db   # prints the pointer count, then "OK <path> <size>"
```

`data/` is git-ignored: neither the extract nor the db is committed.

`build.py` reads the extract twice (pass 1 indexes every word's English
senses for pointer resolution) and prints stats as JSON: `lemmas`, `forms`,
`dropped_brazil` (entries left with no sense after Brazil filtering),
`dropped_pos` (proper names outside `KEEP_NAMES`, affixes, characters...),
`dropped_pointer` (entries whose senses only point at another word),
`skipped_form_of` (entries with only inflection senses), `skipped_no_gloss`,
`unresolved_pointer` (kept entries still showing pointer text), `bytes`.

`check_real.py` checks a real build: comboio (m, "train"), ementa (f), conta (f),
golo (m) with a non-pointer sense containing "goal", contacto (m) with
"contact", jogar (verb) with form joguei, tou without "hello" and fêz without
"faeces" (no cross-POS homographs), no display sense that is a
Brazilian-usage marker (`BRAZIL_USAGE_GLOSS`), capoeira with a martial-art
sense, and at most 1% of lemmas whose first sense is still a pointer (it prints
that count).

## Measured size and shipping decision

Build of 2026-12-21 (extract above): **58,679,296 bytes (58.7 MB)**, 61,239
lemmas, 561,518 forms (`dropped_brazil` 3,905, `dropped_pos` 12,200,
`dropped_pointer` 5,140, `skipped_form_of` 364,475, `skipped_no_gloss` 69,
`unresolved_pointer` 318 = 0.52%). The build already ends with `VACUUM`.

Decision: **≤ 60 MB, so the db is bundled in the app.** The margin is small
(1.3 MB); if a later extract pushes it over 60 MB, first drop `search_en` for
lemmas with no English, and if it is still over, download it on first run like
the hearing model.

## Rules

- Only `lang_code == "pt"`.
- POS `name`, `prefix`, `suffix`, `infix`, `interfix`, `circumfix`, `affix`,
  `character`, `letter`, `symbol`, `punct` are dropped (not learner words),
  except the names in `KEEP_NAMES` (Natal, Páscoa, Carnaval, Deus, Portugal,
  Lisboa, Porto, Europa, Inglaterra, Espanha, França, Brasil, Algarve, Madeira,
  Açores, Coimbra). Those keep their non-person senses ("a surname" and
  "a … given name" are dropped). Everything that isn't noun/verb/adj, kept names
  included, is stored as `other`.
- Senses tagged `form-of`, or whose gloss is an untagged inflection
  ("third-person plural preterite/pluperfect indicative of achar"), are not lemma
  senses; entries with only those are skipped.
- Brazilian *words* go, Brazilian *things* stay (Oli's decision). A sense is
  dropped when it is Brazilian usage: tagged `Brazil` (and not also
  `Portugal`), or its gloss matches `BRAZIL_USAGE_GLOSS`, the markers found in
  the extract: "Brazil[ian] [Portuguese] [standard] spelling/form of X",
  "representing … Brazil/Brazilian/Caipira/Rio de Janeiro/Minas Gerais …
  Portuguese" (eye-dialect and pronunciation spellings of Brazilian speech;
  Lisbon, Porto, Azores… are not markers), "of Brazilian usage", "Brazilian variant of".
  Senses merely about Brazil are kept: capoeira ("a martial art developed in
  Brazil"), carioca, Brazilian dishes, parties, gentilics. Entries left with no
  sense are dropped (e.g. berinjela, oxigênio).
- Entries whose every display sense is a pointer (tagged `alt-of` or
  `misspelling`: "alternative form of czar", "obsolete spelling of querosene")
  are dropped. Not pointers: senses also tagged `contraction` (ao, pela),
  `abbreviation` (Sr., tele, clippings) or `Portugal` (aspeto, brócolos).
  Entries with a mix keep all their senses.
- Pointer resolution: a kept sense whose display text starts with
  "form/spelling of X", optionally after modifiers from `POINTER_MODIFIERS`
  ("alternative", "pre-reform", "European Portuguese standard", "eye dialect"…;
  `POINTER_GLOSS`), so "label in the form of a sticker" stays a real sense,
  is replaced by X's English senses, taken from the whole extract (X may itself
  have been dropped, e.g. Brazil's gol), without Brazil-only senses or senses
  of Brazilian usage. X is `alt_of[0].word` if present, else the text after
  "of" up to `;`/`:`/`,`. X's senses are taken from the same POS only, except
  that nouns and adjectives may resolve to each other (a wider fallback picked
  homographs: tou → "hello", fêz → "faeces"). At most 2 hops
  (golo → gol, or X → pointer → real). Own real senses come first, then
  resolved ones, deduped, first 3; the resolved glosses are added to
  `search_en`. If nothing resolves, the pointer text stays and the entry counts
  in `unresolved_pointer` (mostly pre-reform spellings of inflected forms).
- Display senses: last gloss, bracketed notes removed (nested ones too; a
  stray unmatched bracket becomes a space), whitespace collapsed, trimmed,
  deduped, first 3.
- Gender (nouns only), via `parse_gender`: specs from `pt-noun` args `1`/`g2` or
  `head` args `g`/`g2`. Specs split on commas outside `<...>`. Each part's
  `<...>` qualifier (its own commas read as spaces) drops it if Brazil-only (not
  also Portugal), obsolete, nonstandard, rare, less common or proscribed.
  `mf`/`mfbysense`/`mfequiv` → m+f, `m`/`m-p` → m, `f`/`f-p` → f, anything else
  nothing; union → `mf`/`m`/`f`. Empty → `masculine`/`feminine` sense tags, else NULL.
- `form` rows come from `forms[]`, skipping tags `table-tags`, `inflection-template`,
  `romanization`, `class`, and any form tagged `Brazil` but not `Portugal`. A form can have several
  rows with different tag sets.
- The DB is built as `<out>.tmp` and renamed on success; a failed run leaves no DB.
- `search_pt`: NFD, combining marks stripped, lowercased. `search_en`: all kept
  glosses, lowercased, newline-separated.

## Tests

```bash
tools/dictionary/.venv/bin/python -m pytest tools/dictionary -q
```

`fixtures/sample.jsonl`: real kaikki lines for comboio (noun + verb form-of
entry), jogar, puxar, pão, se (nested brackets), Lisboa and -ção (dropped POS),
tsar and kerosene (pointer-only), ao (contraction), aspeto and Sr. (kept
pointers), tablete and mangá (Brazil+Portugal), síndrome and bicha (commas in
gender qualifiers), berinjela and fumo (Brazilian-usage markers), capoeira
and carioca (Brazilian things, kept), acharam (untagged inflection),
golo/gol and contacto/contato (pointer resolution), rótulo ("form of" inside a
real gloss), animar and pô (Caipira eye dialect), Natal, Páscoa (+ surname),
Brasil (+ surname) and Mekong (names), os (pronoun, not an inflection).
Synthetic lines carry `"_synthetic": true`: `ônibus` (Brazil-only), the
`zzgen*` gender cases, `feio` (adjective), `zzbrazilsense`, `zzbrazilwood`,
`zzformbrpt`, `zzunbalanced`, `zzchain0`–`zzchain3`, `zzorphan`, `zzmixedptr`,
`zzbracketjoin`, `zznogloss`, `zzverbptr`/`zzhomo` (no cross-POS fallback) and
`zznounptr`/`zzadjtarget` (noun → adj allowed).

## Topic packs

`app-content/topics/*.json` are the hand-written topic packs (format in
`validate_packs.py`'s docstring). Validate them against a real build:

```bash
cd tools/dictionary
.venv/bin/python validate_packs.py data/dictionary.db ../../app-content/topics/*.json   # ends "0 errors"
```

A word's lemma (`pt` without its leading article) must be in the dictionary with
the item's `pos`. Every phrase token not on `FUNCTION_WORDS` must be a lemma or
form. `BRAZILIAN` lists Brazilian choices the dictionary can't reject (trem,
banheiro, café da manhã, carne moída…); estar/andar/ficar + a gerund (found by
the db's `gerund` form tag: estou comendo, estou pondo) and a sentence-initial
clitic (me chamo) are also reported. `WARN` words (você) are printed as
warnings and don't fail the run. If a word fails, fix the pack, not the validator.

**Ruling 11 — the written article is a pack noun's gender.** `o`/`os`/`um` → m,
`a`/`as`/`uma` → f. The app shows a pack item's `pt` exactly as written and never
takes a pack item's article from the db (whose gender for the lemma may be `mf`
or have several rows: baliza is f "goal" and mf "baton twirler"). So every pack
noun item must start with an article, and the validator checks, as a sanity
check, that at least one db noun row for the lemma agrees (m or mf for `o`, f or
mf for `a`).

`test_validate_packs.py` builds its db from `fixtures/sample.jsonl` plus
`fixtures/packs_extra.jsonl` (real kaikki lines: ementa, baliza ×2, dia, lindo,
estar, pôr, comer, mesa, você; kept separate so
`test_build.py`'s counts don't change). `test_real_packs_validate` runs the CLI
on the real packs and is skipped when `data/dictionary.db` isn't built.
