# Content model, checks and pilot content: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** dizla's content moves from four noun-heavy topic packs to a core path and scenarios. Every item is carried by checked pt-PT sentences, and a pilot ships: core units 1–3 and Shops and services, with dialogues.

**Architecture:**
- **Packs.** They stay JSON under `app-content/`, in a new v2 format: core units in `app-content/core/`, scenarios in `app-content/scenarios/`. Packs gain item kinds (chunk, frame, verb, word), sentences and dialogues.
- **The Mac validator.** `tools/dictionary/validate_packs.py` is the gate: shape, dictionary, Brazilian, length band, known-plus-one, teaches, frame match. A new `prune_pack.py` drops failing candidate sentences and counts rejections per gate.
- **The app loader.** `app/src/content/packs.ts` loads v2 packs into the existing `Item` type, with a new `type` field. It exports sentences and dialogues for later steps. The Topics screen groups the core path and scenarios, and word pages show example sentences.

**Tech stack:**
- Python 3.12 (standard library) and pytest, in `tools/dictionary/.venv`.
- TypeScript, Expo SDK 58, jest-expo, in `app/`.

**Spec:** `docs/superpowers/specs/2026-12-25-real-portuguese-design.md`. This plan is build step 1: "Content model and pipeline". Research behind it is in `docs/superpowers/research/2026-12-25-*.md`. Read `what-to-teach.md` for the starter lists and pt-PT rules, and `sentence-sources.md` for the gates.

## Global Constraints

- pt-PT only:
  - no Brazilian words;
  - no gerund for "-ing" (use *estar a* + infinitive);
  - no *você* as the default "you";
  - pronouns go after the verb in plain main clauses (*chamo-me*).
- Learner data keys on item ids, `slug(fold(pt))`. **Every existing item id must survive.** Its `pt` can't change.
- The app is offline and has no running costs. Content is written in Claude Code sessions on the Mac, with no API key (design, "Calls made" #4).
- Sentence length bands, counted as word tokens: **short 3–6, long 7–15.** 1–2 tokens is a chunk, not a sentence. Over 15 is rejected. The spec says long is 8–15; 7 is folded into long so no length is left unclassified. That's a ruling, recorded in the ledger.
- **Known-plus-one.** Every sentence and dialogue line has at most **1** token outside what the learner has met by then:
  - the earlier core units' items;
  - this pack's items;
  - `GRAMMAR_WORDS`.
- Dialogues ship with `"nativeChecked": false`.
- Don't touch the learner schema (stays v2). No new exercise screens: those are step 3.
- Agents: no `git stash`, no `npx expo lint`, never stage `.beads/`, never touch adb or the phone.
- Tests:
  - app: `cd app && npx jest` and `npx tsc --noEmit`;
  - tools: `cd tools/dictionary && .venv/bin/python -m pytest -q`.

## Review Focus

1. **Old topic ids.** A phone whose saved current topic or unfinished round says `restaurant`, `butcher`, `travel` or `football` must open the matching new scenario, not "No topic in this version". Tested in Task 3.
2. **Frames.** A frame item (*Queria ___, se faz favor.*) must never be dealt into Vocab, Listen or Speak; text-to-speech would read the blank. Tested in Task 3.
3. **Every old item id survives the migration.** Tested in Task 3 against a fixture of today's ids, taken before any change.
4. **A sentence's `teaches` names a pt that isn't an item** (a typo). The validator reports it (Task 2), and the app loader throws at start-up with the pack and sentence named (Task 3).
5. **A word with no sentences.** Its page shows no empty "Examples" heading. Tested in Task 4.

---

## The v2 pack format (shared by every task)

```json
{
  "id": "coping",
  "name": "Coping and politeness",
  "group": "core",
  "order": 1,
  "level": "A1",
  "items": [
    {"pt": "pode repetir?", "en": "can you say that again?", "kind": "chunk"},
    {"pt": "Queria ___, se faz favor.", "en": "I'd like ___, please.", "kind": "frame"},
    {"pt": "ter", "en": "to have", "kind": "verb",
     "forms": [{"pt": "tenho", "en": "I have"}, {"pt": "tem", "en": "he/she has · you have (formal)"}]},
    {"pt": "mas", "en": "but", "kind": "word", "pos": "other"},
    {"pt": "a conta", "en": "the bill", "kind": "word", "pos": "noun"}
  ],
  "sentences": [
    {"pt": "Desculpe, não percebi. Pode repetir?", "en": "Sorry, I didn't understand. Can you say it again?",
     "teaches": ["desculpe", "não percebi", "pode repetir?"]}
  ],
  "dialogues": [
    {"id": "cafe-1", "title": "Ordering a coffee", "level": "A1", "nativeChecked": false,
     "lines": [{"who": "A", "pt": "Bom dia! O que deseja?", "en": "Good morning! What would you like?"},
               {"who": "B", "pt": "Queria um café, se faz favor.", "en": "I'd like a coffee, please."}]}
  ]
}
```

**Packs and files:**
- `group` is `"core"` or `"scenario"`.
- `order` is required for core packs (a unique integer from 1) and forbidden for scenarios.
- `level` is `"A1"` or `"A2"`.
- The file name is `<id>.json`. Ids are unique across both folders.

**Items:**
- `kind` is `chunk | frame | verb | word`.
- `pos` is only on `word` and is `noun | adj | other`. Verbs use `kind: "verb"`.
- A `word` noun starts with its article (Ruling 11, unchanged).
- A `frame` contains `___` exactly once.
- `forms` is only on `verb`. Each form must be a `form` row of that lemma in `dictionary.db`.

**Sentences:**
- `sentences` is optional and `teaches` is a non-empty list of item `pt`s.
- Those `pt`s come from this pack or from a core pack with a lower `order`. A scenario may use any core pack.
- A taught frame must match the sentence: `___` matches one or more words, ignoring case, accents and punctuation.

**Dialogues:**
- `dialogues` is allowed only in scenarios.
- Each has 2–10 `lines`, and `who` is `"A"` or `"B"`.

---

### Task 1: Validator v2, shape and language gates

**Files:**
- Modify: `tools/dictionary/validate_packs.py`, `tools/dictionary/brazilian.py`
- Modify: `tools/dictionary/fixtures/packs_extra.jsonl` (add the real kaikki lines the new tests need, taken from `data/kaikki.org-dictionary-Portuguese.jsonl`)
- Test: `tools/dictionary/test_validate_packs.py`

**Interfaces:**
- Produces:
  - `validate(pack: dict, db, context: list[dict] = []) -> list[str]`, where `context` is the other packs in the run;
  - `warnings(pack: dict) -> list[str]`;
  - `GATES = ("shape", "dictionary", "brazilian", "band", "known", "teaches", "frame")`;
  - `check_sentence(pt: str, pack: dict, db, context: list[dict]) -> list[tuple[str, str]]`, returning (gate, message) pairs; Task 2 completes it;
  - `tokens(pt: str) -> list[str]`, lowercased word tokens, keeping hyphenated clitics whole.
- Every error string starts with its gate name, e.g. `"dictionary: 'trem' is not in the dictionary"`.

- [ ] **Step 1: Rewrite the test helpers for v2 and write the failing tests.**
  - Helpers: `core(id, order, items, sentences=[])`, `scenario(id, items, sentences=[], dialogues=[])`, `chunk(pt)`, `frame(pt)`, `verb(pt, forms)`, `word(pt, pos)`.
  - Tests, each asserting the gate prefix and a key word in the message:
    - `test_v2_shape_ok`: a minimal core pack has no errors.
    - `test_kind_phrase_rejected`: `"shape:"` and "chunk".
    - `test_core_needs_order` and `test_scenario_rejects_order`.
    - `test_frame_needs_one_blank`: zero blanks and two blanks are both errors.
    - `test_verb_forms_must_belong`: `ter` with form `tenho` passes; with `vou`, a `"dictionary:"` error.
    - `test_word_pos_verb_rejected`: verbs use kind `verb`.
    - `test_dialogue_in_core_rejected`.
    - `test_dialogue_lines_2_to_10`.
    - `test_dialogue_native_checked_must_be_false_or_true`: a missing key is an error.
    - `test_sentence_unknown_token`: "Queria um trem" gives `"dictionary:"`.
    - `test_sentence_gerund`: "Estou comendo pão" gives `"brazilian:"`.
    - `test_sentence_clitic_first`: "Me chamo Ana" gives `"brazilian:"`.
    - `test_new_brazilian_rules`: "a gente", "pra", "fato" and "contato" in a sentence each give `"brazilian:"`.
    - `test_voce_warning_not_error`.
  - Keep and port today's word, noun-article and Brazilian-word tests to v2 helpers. Don't delete their assertions.
- [ ] **Step 2: Run them and check they fail.** `cd tools/dictionary && .venv/bin/python -m pytest -q test_validate_packs.py`. Expected: the new tests fail.
- [ ] **Step 3: Implement the v2 shape checks.**
  - Items: chunks and frames are checked with today's phrase token rules, and frames ignore `___`. Words use today's `_check_word`. Verbs need the lemma with pos `verb`, plus each form joined via `form.lemma_id`.
  - Sentences and dialogue lines run `check_sentence`, which in this task covers only dictionary and Brazilian.
  - Add `"a gente": "nós"`, `"pra": "para"`, `"fato": "facto"`, `"contato": "contacto"` to `BRAZILIAN` in `brazilian.py`. Check these keys don't break `build.py`'s use of `BRAZILIAN_LEMMAS`: `a gente` and `pra` are not lemmas there. Run `test_build.py` too.
  - The CLI accepts any mix of core and scenario files and passes the others as `context`.
- [ ] **Step 4: Run the tests and check they pass.** `.venv/bin/python -m pytest -q`. Expected: all pass, `test_build.py` included.
- [ ] **Step 5: Commit.** `git add tools/dictionary && git commit -m "Validator v2: core/scenario packs, chunk/frame/verb/word, sentences, dialogues"`

### Task 2: Band, known-plus-one, teaches, frame gates, and pruning

**Files:**
- Modify: `tools/dictionary/validate_packs.py`
- Create: `tools/dictionary/prune_pack.py`
- Test: `tools/dictionary/test_validate_packs.py`, `tools/dictionary/test_prune_pack.py`

**Interfaces:**
- Consumes: Task 1's `check_sentence`, `tokens`, `GATES`.
- Produces:
  - `known_lexicon(pack: dict, db, context: list[dict]) -> set[str]`, the lemmas and word forms known for this pack;
  - `prune(pack: dict, db, context: list[dict]) -> tuple[dict, dict[str, int]]`, returning the pack with failing sentences removed (and any dialogue with a failing line removed whole) and the rejection counts per gate;
  - CLI `prune_pack.py <db> <candidates.json> <out.json> [context.json...]`, which prints `kept K of N` and one `gate: count` line per gate.

- [ ] **Step 1: Write the failing tests.**
  - `test_band_short_and_long`: 3 and 6 tokens are short, 7 and 15 long. Expected: no band error for those. 2 tokens and 16 tokens give `"band:"`.
  - `test_known_plus_one_allows_one_new`: a unit-2 sentence using unit-1 chunks, a unit-2 verb form and one unknown noun passes. Two unknown nouns give `"known:"`.
  - `test_known_uses_lower_order_only`: an item from core order 3 used in an order-2 sentence counts as unknown.
  - `test_known_scenario_sees_all_core`.
  - `test_verb_lemma_makes_all_its_forms_known`: `ter` known lets `tínhamos` through.
  - `test_chunk_tokens_known`: the chunk *não faz mal* makes `faz` known.
  - `test_grammar_words_always_known`: articles, contractions and pronouns from `GRAMMAR_WORDS`.
  - `test_teaches_must_exist`: a `teaches` entry that isn't an item gives `"teaches:"` with the pt named.
  - `test_teaches_higher_order_rejected`.
  - `test_frame_must_match`: *Queria ___, se faz favor.* matches "Queria um café, se faz favor." but not "Quero um café." (`"frame:"`).
  - `test_item_with_fewer_than_3_sentences_warns`: this is a warning, not an error.
  - `test_prune_counts`: a pack with 1 good, 1 unknown-word and 1 too-long sentence keeps 1, counts `dictionary: 1` and `band: 1`, and the counts cover all `GATES` keys.
- [ ] **Step 2: Run them and check they fail.** `.venv/bin/python -m pytest -q`
- [ ] **Step 3: Implement.**
  - `GRAMMAR_WORDS` is today's `FUNCTION_WORDS` plus: `ao à aos às dos das nos nas num numa pelo pela pelos pelas eu tu ele ela nós vós eles elas lhe lhes nos vos te me se não sim que`.
  - A token is known when:
    - it is in `GRAMMAR_WORDS`, or
    - it is a token of a known chunk or frame, or
    - its lemma (the token itself, or `lemma.word` via `form`) is a known word or verb lemma. For nouns, the article is stripped as in `_check_word`.
  - A token is also known when it is one of the known verbs' forms.
  - The frame match is a regex built from the folded frame, with `___` turned into `.+`.
  - Warnings ("item has fewer than 3 sentences") go through `warnings(pack, context)`.
- [ ] **Step 4: Run all the tests and check they pass.**
- [ ] **Step 5: Commit.** `git commit -m "Validator: band, known-plus-one, teaches, frame gates; prune_pack with per-gate counts"`

### Task 3: Migrate today's packs and load v2 in the app

**Files:**
- Create: `app/src/content/__tests__/fixtures/ids-2026-12-25.json`. Generate it **first**, from today's `ITEMS.map(i => i.id)`, before any change.
- Create: `app-content/scenarios/shops-services.json` (today's restaurant, butcher and travel items) and `app-content/scenarios/neighbours.json` (today's football items). Phrases become `chunk`, `pos: "verb"` words become `kind: "verb"`, and `pt` stays exactly as written. No sentences are needed yet.
- Delete: `app-content/topics/*.json`.
- Modify: `app/src/content/packs.ts`, `app/src/learn/types.ts`, `app/src/learn/round.ts` (or wherever `pickRound` filters), `app/src/state/currentTopic.ts`, `app/src/ui/exercise.tsx` (`badTopic`), `app/src/ui/ContinueCard.tsx`
- Test: `app/src/content/__tests__/packs.test.ts`, plus the existing tests for currentTopic, round and exercise

**Interfaces:**
- Produces, in `packs.ts`:
  - `type ItemType = 'chunk' | 'frame' | 'verb' | 'word'`, added to `Item` as `type: ItemType`. `kind` stays derived: chunk and frame are `'phrase'`, verb and word are `'word'`. Existing screens are unchanged.
  - `Topic = { id; name; group: 'core' | 'scenario'; order?: number; level: 'A1' | 'A2' }`.
  - `TOPICS`: core packs by `order`, then scenarios in file-list order.
  - `type Sentence = { id: string; pt: string; en: string; teaches: string[] /* item ids */; topicId: string; band: 'short' | 'long' }`. `id` is `'s-' + slug(pt)`.
  - `SENTENCES: Sentence[]`, `sentencesFor(itemId: string): Sentence[]`.
  - `type Dialogue = { id; topicId; title; level; nativeChecked: boolean; lines: { who: 'A' | 'B'; pt: string; en: string }[] }`, `DIALOGUES: Dialogue[]`.
  - `TOPIC_ALIASES: Record<string, string> = { restaurant: 'shops-services', butcher: 'shops-services', travel: 'shops-services', football: 'neighbours' }`.
  - `resolveTopicId(id: string): string`.
  - `practisable(item: Item): boolean`, false for frames.

- [ ] **Step 1: Write the failing tests.**
  - `every id from the 2026-12-25 fixture is still an item id` (Review Focus 3).
  - `loads chunk/frame/verb/word with type and derived kind`.
  - `verb items get pos verb and gender null`.
  - `frames are never practisable and pickRound never deals one` (Review Focus 2).
  - `a sentence teaching an unknown pt throws, naming pack and sentence` (Review Focus 4).
  - `sentence ids are stable and unique; a duplicate pt across packs throws`.
  - `band is derived from token count (3–6 short, 7–15 long)`.
  - `TOPICS lists core by order, then scenarios`.
  - `resolveTopicId maps the four old ids and passes others through`.
  - `getCurrentTopic with saved "restaurant" returns "shops-services" without warning` (Review Focus 1).
  - `badTopic accepts "football" (alias)` and `a saved round with topicId "travel" loads and labels as Shops and services`.
- [ ] **Step 2: Run them and check they fail.** `cd app && npx jest src/content src/state src/learn src/ui`
- [ ] **Step 3: Implement.**
  - The loader validates shape the same way it does today: it throws with the pack and item named. It does **not** repeat the language checks, which are the validator's job.
  - Packs keep merging the same folded pt across packs (Ruling 19).
  - `topicItems` uses `resolveTopicId`.
  - Old topic ids are resolved at the three entry points: `getCurrentTopic`, `badTopic` with the round topic, and `ContinueCard`'s label.
- [ ] **Step 4: Run the whole suite, tsc and the validator.**
  - `cd app && npx jest && npx tsc --noEmit`. Expected: all pass, tsc is clean.
  - `cd ../tools/dictionary && .venv/bin/python validate_packs.py ../../app/assets/dictionary.db ../../app-content/scenarios/*.json`. Expected: `0 errors`. Warnings about fewer than 3 sentences are expected for now.
- [ ] **Step 5: Commit.** `git commit -m "Packs v2: scenarios replace topic packs, item types, sentences and dialogues loaded, old topic ids aliased"`

### Task 4: Topics grouped and example sentences on word pages

**Files:**
- Modify: `app/app/topics/index.tsx`, `app/app/word/[id].tsx`
- Test: the existing screen tests next to them (renderRouter), with new cases added

**Interfaces:**
- Consumes: `TOPICS` (with `group` and `order`), `sentencesFor`, `HearIt`.

- [ ] **Step 1: Write the failing tests.**
  - `Topics shows a "Core path" section in order, then "Scenarios"`.
  - `a core topic row shows "Unit N"`.
  - `word page lists up to 5 example sentences with pt, en and a ▶︎ each`.
  - `word page with no sentences shows no Examples heading` (Review Focus 5).
- [ ] **Step 2: Run them and check they fail.**
- [ ] **Step 3: Implement.**
  - Section headings: "Core path" and "Scenarios".
  - Under Examples on the word page, each sentence shows the pt (`accessibilityLanguage="pt-PT"`), the English under it, and a `HearIt` with the sentence pt.
  - Follow the existing styles in these files. Nothing else on the screens changes.
- [ ] **Step 4: Run the suite and tsc.** Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Topics grouped into core path and scenarios; word pages show example sentences"`

### Task 5: Pilot content, core units 1–3 and Shops and services

**Files:**
- Create: `app-content/core/coping.json` (order 1), `app-content/core/core-verbs.json` (order 2), `app-content/core/connectors.json` (order 3)
- Modify: `app-content/scenarios/shops-services.json` (add frames, sentences and 3 dialogues)
- Modify: `app/src/content/packs.ts` (import the three core files)
- Create: `docs/superpowers/research/2026-12-25-pilot-report.md`
- Scratch candidates go in `/private/tmp/claude-501/s/114838563654/scratchpad/pilot/`, not the repo.

**Content, taken from `docs/superpowers/research/2026-12-25-what-to-teach.md` §starter lists:**

- **coping** (A1), 10–14 items:
  - chunks: *olá, bom dia, boa tarde, obrigado, obrigada, se faz favor, desculpe, com licença, pode repetir?, não percebi, mais devagar, como se diz…?*. Write the last one as a frame: *Como se diz ___?*.
  - word: *sim, não*.
- **core-verbs** (A1): the 15 verbs *ser, estar, ter, ir, fazer, poder, querer, haver, dizer, saber, ver, dar, vir, ficar, precisar*.
  - Each verb's `forms` are the present tense for eu, tu, ele/ela/você-form, nós and eles. Add *há* for haver.
  - Write *precisar de* as the chunk *preciso de* in addition to the verb.
- **connectors** (A1): *mas, também, porque, então, ainda, já, e, ou, quando, onde, quanto, quantos, qual, quem, como, o que*, plus the frames *Onde fica ___?*, *Quanto custa ___?*, *Há ___?*.
- **shops-services:** keep all existing items. Add the frames *Queria ___, se faz favor.*, *Tem ___?*, *Pode dar-me ___?*, *Era ___, se faz favor.*.
  - 3 dialogues, A1: café order; at the butcher (asking for an amount); buying a train ticket. Each has 6–8 lines, uses *o senhor / a senhora* where a shop worker addresses a customer, and has `nativeChecked: false`.

- [ ] **Step 1: Write candidates.** For each pack, write sentences for every item in its own scratch file. Aim for 3–5 candidates for each sentence you need, so that every item can keep at least 3 that pass. Use both bands, with at least a third long. Register:
  - informal *tu* between equals;
  - *o senhor / a senhora* in shops;
  - never *você* as the default.
- [ ] **Step 2: Prune.** `cd tools/dictionary && .venv/bin/python prune_pack.py ../../app/assets/dictionary.db <candidates> <out> <context packs...>` for each pack, core in order. Copy the per-gate counts into the pilot report.
- [ ] **Step 3: Select and write the packs.**
  - Choose the kept sentences: at least 3 per item, varied, natural, with no two near-identical.
  - Write the final pack files.
  - Run `validate_packs.py` on all core and scenario files. Expected: `0 errors`, and no "fewer than 3 sentences" warnings for the four pilot packs. Neighbours may still warn.
- [ ] **Step 4: Write the pilot report.** It covers:
  - candidates written, kept and rejected per gate;
  - which gate rejected the most, and examples;
  - anything the gates let through that you think is wrong.
- [ ] **Step 5: Run the app suite.** `cd app && npx jest && npx tsc --noEmit`. Expected: pass. The loader accepts the pilot.
- [ ] **Step 6: Commit.** `git commit -m "Pilot content: core units 1–3 and Shops and services with sentences and dialogues"`

### Task 6: Independent pt-PT review of the pilot

A **separate** agent does this, not Task 5's author. It's the design's "second model review" gate.

**Files:**
- Create: `docs/superpowers/research/2026-12-25-pilot-review.md`
- Modify: the pilot packs, fixes only

- [ ] **Step 1: Review every pilot sentence, dialogue line and English gloss.** Check that each is:
  - natural European Portuguese, with nothing Brazilian;
  - in the right register for the situation;
  - matched by an English that means the same;
  - teaching the items it lists.
  Back-translate each dialogue and compare. List each problem with the pack, sentence and fix.
- [ ] **Step 2: Apply the fixes.** Rerun `validate_packs.py` on every pack. Expected: `0 errors`.
- [ ] **Step 3: Run the app suite.** `cd app && npx jest && npx tsc --noEmit`. Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "Pilot content: fixes from independent pt-PT review"`

## After the tasks

- The controller reloads the Pixel over USB, as before. Oli checks:
  - Topics shows Core path units 1–3 and the scenarios;
  - old topics open as Shops and services;
  - word pages show examples with ▶︎;
  - Vocab, Listen and Speak still work on the new items.
- Not in this step:
  - the European/Brazilian classifier, which the spec lists as optional: added only if the review finds Brazilian slipping past the rules;
  - SUBTLEX-PT ordering;
  - any new exercise screens.
