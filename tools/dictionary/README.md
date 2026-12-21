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
- Gender (nouns only): `head_templates[0].args["1"]` (`mf`/`m-f` → `mf`, else
  leading `m`/`f`), falling back to `masculine`/`feminine` sense tags.
- `form` rows come from `forms[]`, skipping `table-tags`, `inflection-template`,
  `romanization`, `class`. A form can have several rows with different tag sets.
- `search_pt`: NFD, combining marks stripped, lowercased. `search_en`: all kept
  glosses, lowercased, newline-separated.

## Tests

```bash
tools/dictionary/.venv/bin/python -m pytest tools/dictionary -q
```

`fixtures/sample.jsonl`: real kaikki lines for comboio (noun + verb form-of
entry), jogar, puxar and pão, plus one synthetic Brazil-only line (`ônibus`).
