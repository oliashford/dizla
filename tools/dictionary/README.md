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
`dropped_brazil_counterpart`, `dropped_brazil_remnant`, `dropped_brazil_listed`
(untagged Brazilian lemmas, see below), `skipped_form_of` (entries with only inflection senses), `skipped_no_gloss`,
`unresolved_pointer` (kept entries still showing pointer text), `bytes`.

`check_real.py` checks a real build: comboio (m, "train"), ementa (f), conta (f),
golo (m) with a non-pointer sense containing "goal", contacto (m) with
"contact", jogar (verb) with form joguei, tou without "hello" and fêz without
"faeces" (no cross-POS homographs), contato, recepção, pênalti, ônibus and
xícara, trem and torcedor absent while contacto, receção, penálti and tu are
present, detectar and recepção pre-AO90 forms of detetar and receção, econômico
no form, anime still a form of animar, no display sense that is a
Brazilian-usage marker (`BRAZIL_USAGE_GLOSS`), capoeira with a martial-art
sense, and at most 1% of lemmas whose first sense is still a pointer (it prints
that count).

## Measured size and shipping decision

Build of 2026-12-21 (extract above): **58,503,168 bytes (58.5 MB)**, 60,895
lemmas, 559,781 forms (`dropped_brazil` 3,896, `dropped_pos` 12,200,
`dropped_pointer` 5,134, `dropped_brazil_counterpart` 350,
`dropped_brazil_remnant` 3, `dropped_brazil_listed` 6, `skipped_form_of`
364,475, `skipped_no_gloss` 69, `unresolved_pointer` 317 = 0.52%). The build already ends with `VACUUM`.

Decision: **≤ 60 MB, so the db is bundled in the app.** The margin is small
(1.5 MB); if a later extract pushes it over 60 MB, first drop `search_en` for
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
  `Portugal`, `Azores` or `Madeira`), or its gloss matches `BRAZIL_USAGE_GLOSS`, the markers found in
  the extract: "Brazil[ian] [Portuguese] [standard] spelling/form of X",
  "representing … Brazil/Brazilian/Caipira/Rio de Janeiro/Minas Gerais …
  Portuguese" (eye-dialect and pronunciation spellings of Brazilian speech;
  Lisbon, Porto, Azores… are not markers), "of Brazilian usage", "Brazilian variant of".
  Senses merely about Brazil are kept: capoeira ("a martial art developed in
  Brazil"), carioca, Brazilian dishes, parties, gentilics. Entries left with no
  sense are dropped (e.g. berinjela, oxigênio).
- Brazilian lemmas that Wiktionary leaves untagged (contato, recepção, gol):
  - Counterparts: if an entry has a sense "European Portuguese [standard]
    form/spelling of Y" or "Portugal form of Y" (`PT_STANDARD_GLOSS`), Y is the
    Brazilian counterpart and is dropped in that POS (noun/adj together),
    unless Y has a sense tagged Portugal/Azores/Madeira (on the real data this
    guard spared 0 words; it is exercised by fixtures only). contacto → contato,
    receção → recepção, penálti → pênalti, golo → gol. AO90 note: this also
    drops pre-AO90 spellings that Portugal used before 2009 (detectar,
    óptica), since Wiktionary points from the current pt-PT standard to them.
  - Pre-AO90 spellings as forms (Ruling 13): when Y is X with one or more
    silent c/p put back before c, ç or t (`is_pre_ao90`: detectar → detetar,
    recepção → receção, perspectiva → perspetiva), Y is stored as a form of X
    with tags `["pre-AO90"]`, so an older spelling finds the current word.
    Wiktionary has no tag or category for this (checked: none on detectar,
    recepção, perspectiva), so the signal is the spelling itself. Brazilian
    counterparts differ otherwise (econômico, dezessete, registrar, contato)
    and are not added. Real data: 44 of 355 pt-PT-standard pointers are
    pre-AO90, 311 Brazilian.
  - Remnants: an entry whose first sense was dropped as Brazilian and that is
    left only with senses tagged historical/obsolete/archaic is dropped
    (ônibus → "horse bus"). Requiring the first sense keeps tu ("you; thou" is
    tagged archaic; its Brazil sense is second) and bobo ("jester").
  - Listed: `BRAZILIAN_LEMMAS` in `brazilian.py`, the one source of truth
    shared with `validate_packs.py` (its `BRAZILIAN` map minus
    `PT_PT_HOMONYMS`, plus pedágio). **Known limit:** untagged vocabulary
    differences (xícara, sorvete, pedágio) are only caught when listed there.
    `PT_PT_HOMONYMS` (banheiro, suco, açougue, geladeira) stay: their
    Brazilian sense is tagged and already dropped, and what remains is a pt-PT
    meaning (banheiro = lifeguard). trem and torcedor are dropped.
  - Counterparts and listed words are not stored as forms of lemmas in their
    own POS group (noun/adj together) either; a verb inflection with the same
    spelling stays (anime, subjunctive of animar).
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
Brasil (+ surname) and Mekong (names), os (pronoun, not an inflection),
aspecto, recepção/receção, pênalti/penálti, xícara and ônibus (Task 2b),
animé/anime/animar, detectar/detetar, económico/econômico and trem.
Synthetic lines carry `"_synthetic": true`: `ônibus` (Brazil-only), the
`zzgen*` gender cases, `feio` (adjective), `zzbrazilsense`, `zzbrazilwood`,
`zzformbrpt`, `zzunbalanced`, `zzchain0`–`zzchain3`, `zzorphan`, `zzmixedptr`,
`zzbracketjoin`, `zznogloss`, `zzverbptr`/`zzhomo` (no cross-POS fallback) and
`zznounptr`/`zzadjtarget` (noun → adj allowed), `zzptcounter`/`zzbrcounter`
(Portugal guard), `zzoldonly`, `zzremnant`, `zztulike` (remnant rule) and
`zzazores` (Azores + Brazil is pt-PT).

## Content packs

`app-content/core/*.json` and `app-content/scenarios/*.json` are the hand-written
v2 packs (format in `validate_packs.py`'s docstring). Validate them against a real build:

```bash
cd tools/dictionary
.venv/bin/python validate_packs.py data/dictionary.db ../../app-content/core/*.json ../../app-content/scenarios/*.json   # ends "0 errors"
```

Always include the core packs in the run: a scenario comes after every core
pack, so its known-plus-one and teaches gates need their items (validating
scenarios alone reports words the learner hasn't met and taught items that
aren't found). `prune_pack.py` likewise needs every earlier unit as context.

Items have a `kind` (chunk, frame, verb or word). A `word` item's lemma (`pt`
without its leading article) must be in the dictionary with the item's `pos`
(noun, adj or other); a `verb` item's `pt` must be a verb, and each of its
`forms` a form of it. Every token of a chunk, frame, sentence or dialogue line
not on `GRAMMAR_WORDS` must be a lemma or form. `BRAZILIAN` lists Brazilian choices the dictionary can't reject (trem,
banheiro, café da manhã, carne moída…); estar/andar/ficar + a gerund (found by
the db's `gerund` form tag: estou comendo, estou pondo) and a sentence-initial
clitic (me chamo) are also reported. `WARN` words (você) are printed as
warnings and don't fail the run. If a word fails, fix the pack, not the validator.

v2 packs also pass the band (3–6 or 7–15 word tokens; dialogue lines exempt),
known-plus-one (at most one word the learner hasn't met), teaches and frame
gates; see `validate_packs.py`'s docstring. A sentence may carry a `change`
(`{"cue": "for nós", "pt": "...", "en": "..."}`) for the "change it" activity:
changes are authored here, never generated by the app, and the change's `pt`
must differ from the sentence and pass the same shape, dictionary, brazilian,
band and known gates in the same known-word context. To filter candidate sentences
written for a pack, drop the failing ones and count rejections per gate:

```bash
.venv/bin/python prune_pack.py data/dictionary.db candidates.json out.json [earlier-unit.json...]   # every earlier unit
# prints "kept K of N", one "<gate>: <count>" line per gate, then warnings
```

**Ruling 11 — the written article is a pack noun's gender.** `o`/`os`/`um` → m,
`a`/`as`/`uma` → f. The app shows a pack item's `pt` exactly as written and never
takes a pack item's article from the db (whose gender for the lemma may be `mf`
or have several rows: baliza is f "goal" and mf "baton twirler"). So every pack
noun item must start with an article, and the validator checks, as a sanity
check, that at least one db noun row for the lemma agrees (m or mf for `o`, f or
mf for `a`).

`test_validate_packs.py` builds its db from `fixtures/sample.jsonl` plus
`fixtures/packs_extra.jsonl` (real kaikki lines: ementa, baliza ×2, dia, lindo,
estar, pôr, comer, mesa, você, ter, querer, café, custar, euro, favor, fazer,
mal, obrigado, bom, tar, olho, ôlho, preto, prêto, sair, sahir; kept separate so
`test_build.py`'s counts don't change). `test_real_packs_validate` runs the CLI
on the real packs and is skipped when `data/dictionary.db` isn't built.
