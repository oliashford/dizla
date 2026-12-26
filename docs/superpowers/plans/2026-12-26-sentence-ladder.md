# Sentence speech and the ladder: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn practice from single words into sentences. Speak scores whole sentences quickly and says which word was wrong. Hear, Say and Read each climb the ladder on sentences: meet, then options, then recall, then use.

**Architecture:**
- **Native (voice-lab, Android):** the joiner's 8,193-way normaliser moves into a small ONNX graph shipped as a module asset, so no full logits are copied to the JVM. Each take is encoded once. `score` also returns token counts and per-word alignment scores for the target.
- **TypeScript, pure functions:**
  - single-slot sentence candidates;
  - a sentence verdict with a per-token floor and a larger margin for dropped-word versions;
  - the ladder: which step a card is on, and which sentence carries it.
- **Learner schema v3** records each answer's step and sentence. A sentence has no record of its own: the item it carries is graded (design call 1).
- **One new route, `app/exercise/sentence.tsx`,** serves three new activities (Hear, Say and Read sentences) on the existing `useRound`.
- The word drills stay as they are, listed as "Words".

**Tech Stack:**
- Expo SDK 58, RN 0.88, expo-router, expo-sqlite, jest-expo (renderRouter).
- Kotlin + onnxruntime-android 1.32.0.
- Python 3 (`spikes/hearing-eval/.venv`: onnxruntime, numpy; add `onnx`) for building and checking the graph.

**Spec:** `docs/superpowers/specs/2026-12-25-real-portuguese-design.md`: "Skills and the practice ladder", "Activities tab", "Speech engine work this needs", and "Calls made after the builder check" 1–3 and 5. The research is `docs/superpowers/research/2026-12-25-speech-tech-sentences.md`, §1–3.

## Global Constraints
- European Portuguese only. No Brazilian words, no gerund for "-ing", no *você* default. Content shown to the learner never contains `_`.
- Offline, with no running costs. Hearing is Android-only and stays behind the `voice-lab` module interface (`hearing()`). On iOS, every Say screen shows the existing "not available" path; nothing crashes.
- No streaks, points, scores or "words learned" counts. End screens show only what came through (the existing Done card).
- **Credit (design call 1):** a sentence has no learner record. The card's item is graded in the card's skill. When a Say mistake's slot falls inside a *different* item that the sentence teaches, that item also gets a miss in `say`. Nothing else is touched.
- **Options rule (call 2):** options show until the item has **2 correct, unhelped answers in that skill** (any step, any day). A miss never brings options back. On a miss: one retry with a hint. Right on the retry = **helped** (`gradeHelped`). Wrong on the retry = wrong (`grade(..., false)`), then the answer is shown.
- Ruling 35 (no level change before due) and Ruling 50 (Speak `earlyUpTo`) still govern the level, exactly as in `grade()`.
- Existing learner ids and records are kept. The word drills (Listen, Speak, Vocab) keep working unchanged.
- The internal skill name stays `'understand'`. Every new screen labels it **Read** (ruling: renaming would need a `skill` table rebuild for no learner benefit).
- Speech thresholds are provisional. Every take logs `[dizla] speak-sentence` with scores, tokens, margins and the verdict (dev builds), as Speak does now.
- Agents: no `git stash`, no `npx expo lint`, never touch adb or a phone, and never stage `.beads/`. If the beads pre-commit hook stages it, unstage it and commit with `--no-verify`. Work on branch `sentence-ladder`.

## Review Focus
1. **An item whose sentences all carry unmet items, or that has only one sentence.** A card must still get a sentence (fall back by the documented order), never an empty card. Test in Task 5.
2. **A learner upgrading from schema v2** with existing attempts (step NULL). Old correct answers count toward the options gate. A v2 backup restores into v3. Test in Task 5.
3. **Dictation typed with missing accents, capitals or punctuation** ("nao tenho tempo"). It counts as right with the spelling shown, not as wrong. Test in Task 7.
4. **A long (12–15 word) sentence take on the phone.** The candidate count is capped (20), scoring completes, and `scoreMs` is logged. Test the cap in Task 3. Time it in the device check.
5. **Resuming a saved sentence round after the content changed** (the sentence last used is gone, or the item has no sentences now). The card gets another sentence, or is skipped with the existing "not in this version" note. Test in Task 7.

---

### Task 1: Normaliser graph and parity on the Mac

**Files:**
- Create: `tools/hearing/make_joint_lp.py` (builds the graph)
- Create: `app/modules/voice-lab/android/src/main/assets/joint_lp.onnx` (committed output)
- Create: `tools/hearing/test_joint_lp.py`
- Create: `tools/hearing/README.md` (what the graph is, how to rebuild it, how to run the test)

**Interfaces:**
- **Produces** `joint_lp.onnx`. A rebuild by `make_joint_lp.py` must give an identical file.
  - Inputs: `logits` float32 `[1, T, U1, 8198]` (the joiner's `outputs`) and `targets` int64 `[U1]` (the next token at each decoder position; the last is `8192`, blank).
  - Output: `lp` float32 `[T, U1, 7]` = `[log P(blank), log P(targets[u]), log P(dur 0..4)]`.
    - Token and blank are normalised over logits `0..8192` (`ReduceLogSumExp`).
    - Durations are `LogSoftmax` over `8193..8197`.

- [ ] **Step 1:** Add `onnx` to the spike venv (`spikes/hearing-eval/.venv/bin/pip install onnx`) and record the version in the README.
- [ ] **Step 2: Write the failing test** `test_joint_lp.py::test_matches_exact_logprob`.
  - For every take in `spikes/hearing-eval/data/oli/*.wav` and `data/tts-joana/*.wav` with its script text (from the paired `.json`):
    - compute `logProb` the reference way (`onnx_scorer.py`'s numpy forward pass);
    - compute it with the joiner, then `joint_lp.onnx`, then the same forward recursion over `lp`;
    - assert `abs(a - b) < 1e-3`.
  - Also `test_shapes`: `lp.shape == (T, U+1, 7)`.
- [ ] **Step 3:** Run `cd tools/hearing && ../../spikes/hearing-eval/.venv/bin/python -m pytest -q`. Expected: FAIL (no graph).
- [ ] **Step 4: Implement `make_joint_lp.py`** with `onnx.helper`, opset 17. Use `Slice`, `ReduceLogSumExp` (keepdims), `Sub`, and `GatherElements` on the token block with `targets` reshaped to `[1,1,U1,1]` and `Expand`ed to `[1,T,U1,1]`; `LogSoftmax` axis 3 on the duration slice; `Concat` and `Squeeze` axis 0. Write it to the asset path.
- [ ] **Step 5:** Run the tests. Expected: PASS. Also time one 8 s take, reference vs graph, and put the figures in the README.
- [ ] **Step 6:** Commit: "voice-lab: normaliser graph for candidate scoring, with parity test".

### Task 2: Native scoring uses the graph; encode once; tokens and word scores

**Files:**
- Modify: `app/modules/voice-lab/android/src/main/java/expo/modules/voicelab/Parakeet.kt`
- Modify: `app/modules/voice-lab/android/src/main/java/expo/modules/voicelab/HearingModule.kt`
- Modify: `app/modules/voice-lab/src/HearingModule.ts`
- Test: `app/src/__tests__/hearing-types.test.ts` (type-level and shape guard, see Step 1)

**Interfaces:**
- **Consumes:** `joint_lp.onnx` (Task 1).
- **Produces:**
  - `ScoreResult` gains `tokens: number[]` (BPE token count per candidate, same order) and `targetWords: { text: string; score: number }[]`. The second is the Viterbi path of `candidates[0]`, with token emission plus duration log-probs summed per word; a word starts at a piece beginning with `▁`, and `text` is the decoded piece text.
  - New TS guard `checkScoreResult(r: unknown, n: number): ScoreResult` in `HearingModule.ts`. It throws, naming the field, if any field is missing or has the wrong length.

- [ ] **Step 1: Write the failing test** for `checkScoreResult`:
  - A good result passes.
  - `tokens` of the wrong length throws `/tokens/`.
  - A missing `targetWords` throws `/targetWords/`.
  - A non-finite score throws `/score 1/`.
- [ ] **Step 2:** Run `cd app && npx jest src/__tests__/hearing-types.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `checkScoreResult`, and use it wherever the app calls `hearing().score` (`app/exercise/speak.tsx`).
- [ ] **Step 4: Kotlin.**
  - `Parakeet(dir, threads, jointLp: ByteArray)` loads the graph with `env.createSession(bytes, opts)`. `HearingModule` reads `context.assets.open("joint_lp.onnx")`.
  - `logProb(enc, text)` runs the joiner and feeds its output `OnnxValue` straight into the graph without reading it into the JVM. It reads only `lp` and runs the existing forward recursion on it.
  - Keep the old normaliser as `logProbExact` (private, used only by `parity`).
  - `logProbWithWords(enc, text)` adds back-pointers to the recursion and returns `targetWords`.
  - The encoder output is cached for the last `uri` plus file length and mtime, so `transcribe` then `score` on one take encodes once.
  - `parity(uri, texts)` also returns `fast: number[]` and `exact: number[]`.
  - `score` returns `tokens` and `targetWords`.
- [ ] **Step 5:** Run `cd app/android && ./gradlew :voice-lab:compileReleaseKotlin`. Expected: BUILD SUCCESSFUL. Then run `cd app && npx jest && npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 6:** Commit: "voice-lab: score via normaliser graph, encode once, tokens and word scores".

### Task 3: Single-slot sentence candidates

**Files:**
- Create: `app/src/learn/sentenceCandidates.ts`
- Test: `app/src/learn/__tests__/sentenceCandidates.test.ts`

**Interfaces:**
- **Consumes:**
  - `Sentence` (`src/content/packs.ts`);
  - the existing article and contraction swap tables in `candidates.ts` (export them if they're private; don't copy them);
  - `formsOf(dict, lemma, 'verb')` and `lookupLemma` (`src/db/dictionary.ts`).
- **Produces:**
  - `type SlotCandidate = { text: string; slot: number; kind: 'article' | 'agreement' | 'verb' | 'ser-estar' | 'por-para' | 'clitic' | 'dropped' }`. `slot` is the index of the changed word in `words(sentence.pt)`.
  - `words(pt: string): string[]`: whitespace split, punctuation kept on the word.
  - `sentenceCandidates(sentence: Sentence, focus: Item, lex: { verbForms: (w: string) => string[]; adjForms: (w: string) => string[] }): SlotCandidate[]` (pure).
  - `MAX_SENTENCE_CANDIDATES = 20`.

- [ ] **Step 1: Write the failing tests:**
  - "Queria um café, se faz favor." → includes "Queria uma café, se faz favor." (article, slot 1).
  - "Eu estou cansado." → includes "Eu sou cansado." (ser-estar) and "Eu estou cansada." (agreement).
  - "Tenho de ir." with `verbForms('tenho') = ['tem','temos','tive']` → one candidate per form at slot 0, never the original.
  - "Dá-me um café." → includes "Me dá um café." (clitic).
  - "Vou para casa." → includes "Vou por casa."
  - "Quero o pão." → includes "Quero pão." (dropped, slot 1).
  - **Every candidate differs from the sentence in exactly one slot**, apart from clitic moves (two adjacent slots, with `slot` = the verb's index). There are no duplicates and never the original text.
  - **Cap (Review Focus 4):** a 15-word sentence gives ≤ 20 candidates. Slots inside `focus.pt` come first.
- [ ] **Step 2:** Run `npx jest src/learn/__tests__/sentenceCandidates.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Order: focus slots first, then left to right. Only the swaps listed in the tests, no others (the research lists more; they wait for calibration).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: "Sentence candidates: one slot changed at a time".

### Task 4: Sentence verdict and which word

**Files:**
- Create: `app/src/learn/sentenceVerdict.ts`
- Modify: `app/src/config.ts`
- Modify: `app/src/learn/open.ts` (add `wordDissimilarity` next to `dissimilarity`)
- Test: `app/src/learn/__tests__/sentenceVerdict.test.ts`

**Interfaces:**
- **Consumes:** `SlotCandidate` (Task 3), `ScoreResult` (Task 2), `heardNothing` and `squash` (`open.ts`).
- **Produces:**
  - Config, all PROVISIONAL with a comment pointing at the research §1:
    - `SENTENCE_FLOOR_PER_TOKEN = -3`
    - `SENTENCE_MARGIN = 1.0`
    - `DROPPED_MARGIN = 6`
    - `SENTENCE_OPEN_MARGIN = 4`
    - `SENTENCE_OPEN_DISSIMILAR = 0.5`
    - `WEAK_WORD = -5`
  - `wordDissimilarity(a: string, b: string): number`: word-level edit distance divided by the longer word count, after `squash` per word (0–1).
  - `type SentenceCall = { kind: 'correct' } | { kind: 'mistake'; heard: string; slot: number } | { kind: 'unsure' } | { kind: 'other' }`.
  - `callSentence(target: string, cands: SlotCandidate[], scores: number[], tokens: number[], transcript: string, transcriptScore: number | null): SentenceCall`. Index 0 of `scores` and `tokens` is the target; then `cands` in order.
  - `weakWords(targetWords: { text: string; score: number }[]): number[]`: indexes with `score < WEAK_WORD`.

- [ ] **Step 1: Write the failing tests:**
  - Target best by ≥ 1.0 and above `-3 × tokens[0]` → correct.
  - A same-length candidate best by ≥ 1.0 → mistake, with that candidate's `text` and `slot`.
  - A `dropped` candidate best by 5.9 → unsure; by 6.1 → mistake.
  - Best above the margin but under the per-token floor → unsure.
  - The transcript beats the best by more than 4 and `wordDissimilarity ≥ 0.5` → other.
  - One wrong word in 8 → `wordDissimilarity` = 0.125 → never other.
  - The transcript squash-equal to the target and verdict mistake → unsure (as `callTake`'s guard).
  - `heardNothing` → unsure.
  - NaN or a length mismatch → throws, naming it.
  - `weakWords([{text:'Eu',score:-1},{text:'fui',score:-9.3}])` → `[1]`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Reuse the structure of `verdict()` and `callTake()`; don't change them, since word Speak keeps its own thresholds.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: "Sentence verdict: per-token floor, dropped-word margin, which word".

### Task 5: Schema v3 and the ladder

**Files:**
- Modify: `app/src/db/learner.ts`
- Modify: `app/src/data/backup.ts` (only if `COLUMN_ADDED_IN` isn't already enough; check)
- Create: `app/src/learn/ladder.ts`
- Modify: `app/src/learn/round.ts` (`PickRoundOptions.eligible?: (item: Item) => boolean`)
- Test: `app/src/db/__tests__/learner.test.ts` (extend), `app/src/learn/__tests__/ladder.test.ts`, `app/src/learn/__tests__/round.test.ts` (extend)

**Interfaces:**
- **Consumes:** `Sentence`, `sentencesFor` (`packs.ts`), `Attempt`, `saveGrade`.
- **Produces:**
  - `SCHEMA_VERSION = 3`. `attempt` gains `step INTEGER NULL CHECK (step IN (0,1,2,3))` and `sentence_id TEXT NULL`. Add `'attempt.step': 3, 'attempt.sentence_id': 3` to `COLUMN_ADDED_IN`. The v2 → v3 upgrade keeps every row, with NULL for both.
  - `Attempt` gains `step?: 0 | 1 | 2 | 3` and `sentenceId?: string`. `saveGrade` and `updateGrade` write them.
  - `type History = { attempts: number; correct: number; recallDays: number; lastSentence: string | null }`.
    - `attempts`: every attempt in the skill.
    - `correct`: correct and not helped, any step.
    - `recallDays`: distinct local days with a correct, unhelped answer at step 2 or NULL.
    - `lastSentence`: `sentence_id` of the latest attempt, or null.
  - `histories(db, skill: Skill, itemIds: string[]): Promise<Map<string, History>>`.
  - `type Step = 0 | 1 | 2 | 3`.
  - `ladderStep(state: SkillState | undefined, h: History | undefined): Step`:
    - 0 when `state` is undefined and `h` is absent or `h.attempts === 0`;
    - 1 while `h.correct < 2`;
    - 3 when `h.recallDays ≥ 2`;
    - else 2.
  - `pickSentence(item: Item, step: Step, mine: Set<string>, last: string | null, sentences?: Sentence[]): Sentence | null`.
    - Candidates: `sentencesFor(item.id)`. The `short` band at steps 0–2; `long` preferred at step 3.
    - Order: fewest `teaches` items not in Mine (the card's own item excluded), then not equal to `last`, then pack order.
    - Falls back across bands. Returns null only when the item has no sentence.
  - `pickRound({..., eligible})`: when given, only items passing `eligible` are dealt.

- [ ] **Step 1: Write the failing tests:**
  - **learner (Review Focus 2):** open a v2 fixture database with attempts. After `initLearner`: `user_version` is 3, old rows have NULL step and sentence id, and `saveGrade` with `step: 1, sentenceId: 's-x'` round-trips. Restoring a v2 backup into v3 succeeds (extend the existing backup test).
  - **histories:** two correct step-1 answers → `correct` 2, `recallDays` 0. A helped answer doesn't count. Two correct step-2 answers on the same day → `recallDays` 1; on two days → 2. NULL-step correct answers count toward both.
  - **ladderStep:** never seen → 0; one correct → 1; two correct → 2; two recall days → 3; a miss after two correct stays 2 (options never come back).
  - **pickSentence (Review Focus 1):**
    - prefers the sentence with all other items in Mine;
    - avoids `last` when another exists;
    - returns `last` when it's the only one;
    - returns a long sentence at step 3 when one exists, and short otherwise;
    - returns null for an item with no sentences.
  - **pickRound:** `eligible` filters both topic and mixed rounds.
- [ ] **Step 2:** Run `npx jest src/db src/learn`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. The migration follows the existing v1 → v2 pattern (a `pragma_table_info` check and `ALTER TABLE ... ADD COLUMN`, in one exclusive transaction).
- [ ] **Step 4:** Run `npx jest && npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5:** Commit: "Learner schema v3 (answer step and sentence) and the ladder".

### Task 6: "Change it" pairs (authored on the Mac)

**Files:**
- Modify: `tools/dictionary/validate_packs.py`, `tools/dictionary/test_validate_packs.py`, `tools/dictionary/README.md`
- Modify: `app/src/content/packs.ts`, `app/src/content/__tests__/packs.test.ts`
- Modify: `app-content/core/core-verbs.json`

**Interfaces:**
- **Produces:**
  - Pack sentence field `change?: { cue: string; pt: string; en: string }`. `cue` is a short English instruction, such as "for nós", "for ela" or "negative". `pt` is the changed sentence.
  - `Sentence` gains `change?: { cue: string; pt: string; en: string }`.

- [ ] **Step 1: Write the failing tests:**
  - **validator:** `change.pt` runs every sentence gate (shape incl. the `_` check, dictionary, brazilian, known with the same context, band). A `change.pt` equal to `pt` is a shape error. A missing `cue` is a shape error.
  - **loader:** `change` is loaded. A `change` with a `_`, or that isn't an object, throws, naming the pack and sentence.
- [ ] **Step 2:** Run pytest and jest for those files. Expected: FAIL.
- [ ] **Step 3:** Implement both sides.
- [ ] **Step 4: Author** 2 changes for each of the 15 verbs in `core-verbs.json` (30 in all) on short sentences, present tense only (ruling P13). Person changes ("for nós", "for eles") and negatives. Every changed sentence must be natural pt-PT and change the verb form. A separate agent reviews them (the plan's language gate).
- [ ] **Step 5:** Run the validator (`cd tools/dictionary && .venv/bin/python validate_packs.py ../../app/assets/dictionary.db ../../app-content/core/*.json ../../app-content/scenarios/*.json`). Expected: 0 errors. Then run `pytest -q`, and `npx jest && npx tsc --noEmit` in `app`. Expected: pass.
- [ ] **Step 6:** Commit: "Change-it pairs: validator, loader and 30 for the core verbs".

### Task 7: The sentence screen, with Hear

**Files:**
- Create: `app/app/exercise/sentence.tsx`
- Create: `app/src/learn/dictation.ts`
- Create: `app/src/ui/SentenceCard.tsx` (the shared card: sentence text with an optional highlighted item, the English, HearIt normal and slow, hint line)
- Modify: `app/src/learn/activities.ts` (activities `hear-sentences`, `say-sentences` and `read-sentences`, with skills `['hear']`, `['say']` and `['understand']`; labels "Hear sentences", "Say sentences" and "Read sentences")
- Modify: `app/src/state/round.ts` (only if `checkRound` needs the new ids; it validates against `ACTIVITIES`)
- Test: `app/src/learn/__tests__/dictation.test.ts`, `app/src/__tests__/sentence-hear.test.tsx`

**Interfaces:**
- **Consumes:** `useRound`, `pickRound({eligible})`, `histories`, `ladderStep`, `pickSentence` (Task 5); `grade`, `gradeHelped`; `say()` (with a slow rate: add `rate?: number` to `say` and `HearIt`); `meaningMatch`.
- **Produces:**
  - `type DictationResult = { ok: boolean; words: { said: string; typed: string | null; status: 'right' | 'typo' | 'wrong' | 'missing' }[] }`.
  - `markDictation(target: string, typed: string): DictationResult`.
    - Word alignment by edit distance over folded words, with case, punctuation and accents ignored.
    - A word with only an accent missing, or Damerau–Levenshtein ≤ 1 for 5+ letters, is `typo`.
    - `ok` = no `wrong` or `missing` word.
  - Route `/exercise/sentence?skill=hear|say|understand&topic=…` (the same params as the word exercises, plus `skill`). The card's `face` holds the step, the sentence id, the retry or hint state and the typed text.
  - **Each card:**
    - Step 0 shows the Meet panel (sentence, English, ▶︎ normal and slow; "Continue" goes on to step 1 on the same card).
    - Then the card's step.
    - The answer is saved with `step` and `sentenceId`.
    - Ruling: Hear step 2 is dictation only (the spec also lists a meaning question with options there); the English is shown after the answer. Cost: no separate meaning check at step 2.

- [ ] **Step 1: Write the failing tests:**
  - **dictation (Review Focus 3):**
    - "nao tenho tempo" for "Não tenho tempo." → ok, with "Não" as typo.
    - "tenho tempo" → not ok, with "Não" missing.
    - "Não tenho tempos" → ok (typo).
    - "Não temos tempo" → not ok ("temos" wrong: a different real word is never a typo).
  - **screen, hear:**
    - **Step 1:** a new item shows Meet, then 4 meaning options (the target sentence's English plus 3 from other sentences in the same topic that don't teach the item). Picking right saves `correct` with step 1.
    - **Step 2** (item with 2 correct): a dictation box. Wrong once → hint (the first letter of each wrong word) and retry. Right on the retry → saved helped, with step 2.
    - **Step 3** (2 recall days): a long sentence is used when the item has one.
    - **Resume (Review Focus 5):** a saved round whose item's last sentence id no longer exists gets another sentence. An item with no sentences is skipped with the existing note.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `dictation.ts`, `SentenceCard`, the route and the Hear flows. Deal = `pickRound({ skill, topicId, items: ITEMS, states, mine, now, size: ROUND_SIZE, eligible: (i) => sentencesFor(i.id).length > 0 })`. Use the word exercises' message helpers (`badTopic`, `nothingToPractise`) for empty cases.
- [ ] **Step 4:** Run `npx jest && npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5:** Commit: "Sentence practice: the screen, Meet, and Hear (options, dictation)".

### Task 8: Read

**Files:**
- Modify: `app/app/exercise/sentence.tsx`
- Test: `app/src/__tests__/sentence-read.test.tsx`

**Interfaces:**
- **Consumes:** `SentenceCard` with `highlight` = the card item's `pt` inside the sentence (case- and accent-insensitive find; a verb highlights whichever listed form appears), `wrongAnswers(item)`, `meaningMatch`.

- [ ] **Step 1: Write the failing tests:**
  - **Step 1:** the sentence is shown with the item highlighted, plus 4 options (the item's first gloss plus 3 from `wrongAnswers`, same topic first). Right → correct, step 1.
  - **Step 2:** type the item's meaning. A typo is accepted with the spelling shown (existing behaviour). Wrong → hint (first letter of the first gloss) and retry. Wrong again → wrong, answer shown.
  - **Step 3:** a long sentence, same as step 2.
  - The label reads "Read sentences", never "understand".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx jest && npx tsc --noEmit`. Expected: pass.
- [ ] **Step 5:** Commit: "Sentence practice: Read".

### Task 9: Say

**Files:**
- Modify: `app/app/exercise/sentence.tsx`
- Create: `app/src/ui/useTake.ts` (the record → transcribe → score hold-to-talk logic, moved out of `speak.tsx` so both screens share it, with no behaviour change to `speak.tsx`)
- Modify: `app/app/exercise/speak.tsx` (use `useTake`)
- Test: `app/src/__tests__/sentence-say.test.tsx`, plus the existing `speak` screen tests unchanged and passing

**Interfaces:**
- **Consumes:** `sentenceCandidates` (Task 3), `callSentence`, `weakWords` (Task 4), `checkScoreResult` (Task 2), `Sentence.change` (Task 6), and the credit rule (Global Constraints).
- **Produces:** `useTake(): { phase; start(); stop(): Promise<string | null> }`, returning the take's file URI.

- [ ] **Step 1: Write the failing tests** (hearing mocked as in the existing speak tests):
  - **Step 1:** English shown → 4 Portuguese options (the target plus 3 same-topic sentences). Right pick → correct, step 1. Then "Now say it" records a take and shows the call; that take is not saved.
  - **Step 2:** English only → hold to say.
    - correct → saved correct, step 2;
    - mistake → the slot word is highlighted ("You said *uma* here"), with a retry and hint (the first word shown);
    - correct on the retry → helped;
    - unsure or other → the existing notes, nothing saved.
  - **Credit:** a mistake whose slot is inside another item that the sentence teaches (e.g. "o café" in a sentence carried for *queria*) saves a `say` miss for that item too, with the variant heard.
  - **Weak words:** on a correct take, words at indexes from `weakWords` are listed under "These words didn't come through clearly". That's never shown as a mistake, and nothing is saved for them.
  - **Step 3:** when the carrying sentence has `change`, show the sentence, the cue and "Say it changed". The target is `change.pt`, with candidates from `sentenceCandidates` of the changed sentence. No change → step 2 behaviour.
  - **Meet with speech:** on Android the Meet panel (Task 7) gains "Say it after me": hold to say the sentence, scored with `callSentence` and shown, never saved.
  - **iOS** (`Platform.OS = 'ios'`): shows the existing not-available message.
  - The log line `[dizla] speak-sentence` carries `scores`, `tokens`, `margin` and `verdict`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. First move the take logic into `useTake` and run the existing speak tests (Expected: pass). Then build Say.
- [ ] **Step 4:** Run `npx jest && npx tsc --noEmit`. Expected: pass.
- [ ] **Step 5:** Commit: "Sentence practice: Say (options, say from English, change it, which word)".

### Task 10: Activities: Sentences and Words

**Files:**
- Modify: `app/app/activities/index.tsx`
- Modify: `app/src/ui/ContinueCard.tsx` (only if needed to label the new activities)
- Test: `app/src/__tests__/topics-activities-home.test.tsx` (extend)

- [ ] **Step 1: Write the failing tests:**
  - Activities shows a **Sentences** section (Hear sentences, Say sentences, Read sentences) above a **Words** section (Listen, Speak, Vocab).
  - Each row opens its route for the current topic.
  - Continue shows and resumes a saved sentence round with its label.
  - A topic with no sentences (e.g. Neighbours) opens the existing "nothing to practise" message, worded for sentences: "No sentences for this topic yet".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx jest && npx tsc --noEmit`. Expected: pass.
- [ ] **Step 5:** Commit: "Activities: Sentences and Words sections".

## After the tasks
- Final whole-branch review on the most capable model.
- **Device check with Oli, after building and installing a release APK over Wi-Fi adb:**
  - Say sentences on 3 short and 1 long sentence, with `[dizla] speak-sentence` read from logcat: `scoreMs` under about 2 s, and the calls sensible.
  - Hear dictation.
  - Read options.
  - The word drills still work.
- Retune the provisional thresholds from those logs in a follow-up issue, not in this plan.
