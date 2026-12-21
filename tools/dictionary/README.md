# Dictionary build

Turns the kaikki.org Wiktionary Portuguese extract (JSON Lines) into the
read-only `dictionary.db` the app ships. Standard library only.

## Setup

```bash
uv venv --python cpython-3.12-macos-aarch64-none tools/dictionary/.venv
uv pip install -p tools/dictionary/.venv pytest
```

## Build

```bash
tools/dictionary/.venv/bin/python tools/dictionary/build.py <kaikki.jsonl> <out.db>
```

Prints stats as JSON: `lemmas`, `forms`, `dropped_brazil` (entries dropped
because every non-form-of sense was Brazil-tagged), `bytes`.

Keep the downloaded extract in `tools/dictionary/data/` (git-ignored).

## Rules

- Only `lang_code == "pt"`.
- Senses tagged `form-of` are not lemma senses; entries with only those are skipped.
- Senses tagged `Brazil` are dropped; entries left with none are dropped.
- Display senses: last gloss, bracketed notes removed, trimmed, deduped, first 3.
- Gender (nouns only), via `parse_gender`: specs from `pt-noun` args `1`/`g2` or
  `head` args `g`/`g2`. Each comma part's `<...>` qualifier drops it if
  Brazil-only (not also Portugal), obsolete, nonstandard, rare or less common.
  `mf`/`mfbysense`/`mfequiv` → m+f, `m`/`m-p` → m, `f`/`f-p` → f, anything else
  nothing; union → `mf`/`m`/`f`. Empty → `masculine`/`feminine` sense tags, else NULL.
- `form` rows come from `forms[]`, skipping tags `table-tags`, `inflection-template`,
  `romanization`, `class`, and any form tagged `Brazil`. A form can have several
  rows with different tag sets.
- The DB is built as `<out>.tmp` and renamed on success; a failed run leaves no DB.
- `search_pt`: NFD, combining marks stripped, lowercased. `search_en`: all kept
  glosses, lowercased, newline-separated.

## Tests

```bash
tools/dictionary/.venv/bin/python -m pytest tools/dictionary -q
```

`fixtures/sample.jsonl`: real kaikki lines for comboio (noun + verb form-of
entry), jogar, puxar and pão. Synthetic lines carry `"_synthetic": true`:
`ônibus` (Brazil-only), the `zzgen*` gender cases and `feio` (adjective).
