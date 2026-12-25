# Can dizla's on-device speech tech handle sentences? (25 Dec 2026)

**Summary**
1. Sentence scoring works when the sentence is known. A new Mac run (int8 ONNX, the same files the Pixel uses) gave the TTS voice 10/10 right, with margins of 7.8–14.2 against 4–6 wrong versions per sentence.
2. On learner (Oli) takes against 6–7 candidates: 7/10 right on the labelled takes. All 3 misses involve verb-form or dropped-word candidates. One take wrongly accused the learner of an error ("encontrar" instead of "encontrar-nos", margin 6.9).
3. The margin between two candidates does **not** need to grow with sentence length, because the words they share cancel out. The absolute floor does need to scale, and per token beats per word: `SINGLE_FLOOR` = −30 per word never triggers on sentences.
4. Candidates that drop or add a word are biased: a shorter candidate pays for fewer tokens. They need their own, larger margin.
5. Finding the wrong word works: every candidate differs from the target in one slot, and per-word scores from the Viterbi alignment put the error on the weakest word in 5/5 error takes. But the alignment also flags badly pronounced words (janta, destar), so it means "check this word", not "grammar error".
6. Comparing the free transcript word by word is unreliable. It garbled even the native TTS on 2/10 takes ("esta noite" dropped; "queria"→"crie").
7. The speed limit is the full 8,193-way log-softmax, done in Kotlin for every (frame, token) cell. Moving it into onnxruntime cut it from 0.61 s to 0.025 s on the Mac (24×). That should allow roughly 10–20 candidates per sentence on the phone (estimate, not measured).
8. Free speech: Parakeet gets 21–36 % of words wrong (WER) on the learner, drifts into Romanian, Spanish, English or Cyrillic, and has quietly "fixed" grammar. Show its transcript, but never grade from it.
9. TTS: the speed setting, SSML gaps and a different voice per call already work natively. Dialogue needs only JS (a voice choice in `say()`). Highlighting with gaps is broken (dizla-4wb). The fix is to render to a file and align it, which needs native work.
10. All the hearing code is Android-only. The iOS module does TTS only.

Experiment scripts and raw output (not committed): `/private/tmp/claude-501/s/114838563654/scratchpad/sent_exp.py`, `sent_exp.json`, `lse_bench.py`. No new audio was recorded. The existing takes in `spikes/hearing-eval/data/` (git-ignored) were reused.

---

## 1. Can it tell correct sentences from wrong ones?

**What exists.** `Parakeet.logProb` (`app/modules/voice-lab/android/.../Parakeet.kt:123-162`) computes the exact log P(text | audio), summed over every TDT alignment. `HearingModule.score` encodes the audio once and scores each candidate (`HearingModule.kt:305-333`). `verdict()` then needs best − runner-up ≥ `SPEAK_MARGIN` (1.0), with the winner above `SINGLE_FLOOR` × words (−30/word) (`app/src/learn/verdict.ts:34,42`; `app/src/config.ts:6,18`).

**Earlier results (pairs: correct vs one learner variant).** These are in `spikes/hearing-eval/results/candidates.json`. Oli's 5 error takes were all detected (margins 6.9–23.6). His 5 correct takes all scored right (margins 2.95–14.6). The TTS voice Joana had margins of 13–31. Note: on Oli's p02–p04, which were "correct" script readings, the pair scorer picked the *pronunciation* variant (precisa / deixar / caro). The free transcript agreed, so the scorer was hearing his real pronunciation. These takes were left out of the 15/15.

**New run: realistic sets of 5–7 candidates per sentence.** Each set holds the target plus article/gender, verb person/tense, ser/estar, a preposition, a dropped word and a clitic change (`sent_exp.py`):

| Group | Right | Margins | Misses |
|---|---|---|---|
| Joana TTS, 10 sentences, 4–10 words | 10/10 | 7.8–14.2 | – |
| Oli error takes p16–20 | 4/5 | 14.6, 4.1, **1.2**, 10.1, 1.8 | p18 "eu vai" scored as "eu vou" (right slot, wrong form) |
| Oli correct takes p21–25 | 3/5 | 2.0, 7.5, 9.1, **0.4**, **6.9** | p24 → "Eu estou cansado." (dropped *hoje*): 0.4 is under the 1.0 margin, so "unsure", which is safe. p25 → "Nós vamos encontrar amanhã.": **a false accusation** |
| Oli p01–05 (script readings, his pronunciation varies) | 3/5 | – | p02 "precisa", p05 "quero" for "queria". The transcript heard the same, so most likely pronunciation, not a scorer fault |

**Conclusions.**
- **Margin: use a fixed number, not one scaled by length.** Candidates differ in one slot, so the shared words largely cancel. Joana's margins on 9–10-word sentences (7.8–13.9) match those on 4–5-word ones (8.1–12.6).
- **Floor: per token, not per word.** The best clear sentence takes scored −0.0 to −31.6 in total. That is at worst −6.2 per word (p25), so the −30/word floor never triggers on a sentence. Per token, genuine learner takes ranged −0.7 to −2.5, and the TTS stayed above −0.07. A provisional floor of about −3 per token would pass every genuine take seen so far. Silence and mumble still have to be measured before it can be set (`config.ts:14-16` already says so).
- **Candidates that drop or add a word need a penalty.** Both learner misses on correct takes, and the closest runner-up on p21, were "dropped word" candidates. Give them a bigger margin (e.g. +5), or compare only within the slot (see §2).
- **The open competitor still matters**: the transcript is scored alongside the candidates (`open.ts:66-70,87-112`). A sentence outside the candidate set must not be graded as the nearest candidate. `OPEN_MARGIN` and `OPEN_DISSIMILAR` were tuned on words (`config.ts:30,39`) and need re-checking on sentences: dissimilarity is per character over the whole string (`open.ts:44-53`), so one wrong word in 8 looks "similar".

## 2. Can it find WHICH word was wrong?

Three methods, all tested on the existing takes:

**A. Candidates that differ in one word slot (recommended for grading).** Every variant changes one slot, so the winning variant *is* the location. The spike already has `word_slots()`, which turns a sentence pair into single-slot variants (`spikes/hearing-eval/candidates.py:124-133`). It located 4/5 error takes exactly. The fifth (p18) landed on the right slot (verb) with the wrong form. Cost: one `logProb` per variant.

**B. Per-word scores from the target's Viterbi alignment (recommended for feedback).** Run the forward pass with back-pointers, then add up each word's token emission scores (a "goodness of pronunciation"-style measure). Results:
- Error takes: the weakest word was the error slot in **5/5** (p16 *a* −12.7; p17 *O* −5.5; p18 *fui* −9.3; p19 *estou* −11.8; p20 *encontrar-nos* −14.6, though *Nós* −13.6 was close).
- Native TTS: every word above −2.3.
- Oli's correct takes also flagged words: *jantar* −5.5 (said "janta"), *deitar-me* −21.4 ("destar"), *Vou* −7.3 ("Vu"), *amanhã* −17.9.

So it finds *where the audio didn't match*, but cannot tell grammar from pronunciation. That makes it ideal for a "these words need work" highlight, and wrong as a grammar verdict.

Feasibility: small native change. `logProb` already builds every table it needs (`Parakeet.kt:130-161`). Add a back-pointer array, a backtrace and a token→word map (BPE pieces starting with ▁). Frames are ~80 ms (38 frames for 3.0 s), which also gives word timings. It comes free with the target score, so no extra candidates.

**C. Comparing the transcript word by word against the target (not recommended for grading).** It found p17 exactly (o→a), but garbled Oli's correct takes ("You estu cansado ho", "Emaña"). It also garbled native TTS on 2/10 takes: it dropped "esta noite" and turned "queria" into "crie".

**Recommendation:** grade with A, highlight with B, and show C only as "what the machine heard".

## 3. Candidate generation and how many we can afford

**Generators today.** `candidates.ts` handles article/contraction gender and number swaps (`:20-29`), phrase article swaps (`:160`) and verb persons from the dictionary (`:222-241`), capped at `MAX_CANDIDATES` = 6 (`:10`). `speakCandidates` then adds every pack neighbour without a cap (`:331-342`). For sentences, add rule generators that each change one slot:
- articles and contractions (existing)
- adjective agreement (cansado/cansada, grande/grandes)
- verb person (existing) and verb tense (preterite vs imperfect vs present: fui/ia/vou)
- ser/estar
- por/para; a/em/de after verbs of motion ("fui *no*")
- clitic placement: enclisis vs proclisis (deitar-me / me deitar), and *se* vs *nos* agreement
- gerund vs *a* + infinitive (fazendo / a fazer)
- dropped articles or prepositions (penalised, see §1)

With 8–10 likely slots per sentence and 1–2 forms each, a sentence needs roughly **10–20 candidates**.

**Speed today.** These are Pixel figures (dizla-9rk): 0.36–0.72 s for encode + 2 candidates on 2.5–4.6 s phrases, and up to 1.9 s on 8 s sentences. That is about 0.8 s per candidate for long sentences, so **2–3 candidates fit in about 2 s**. That is not enough for sentence sets.

**The bottleneck (confirmed).**
- `logProb` asks the joiner for the full (T, U+1, 8198) logits (`Parakeet.kt:128`), copies them to the JVM, and runs `exp` in double precision over all 8,193 tokens for every cell (`:133-148`).
- For an 8 s, 19-token candidate that is 67 MB and ~16.7 M `exp` calls per candidate. The Mac run measured **joiner 0.006 s per candidate against 0.28 s for the normaliser** (numpy, p03).
- Memory grows as T·U. A 15 s answer with 40 tokens would be ~250 MB per candidate on the JVM heap: an OOM risk for free-length answers.

**Fixes, in order of value:**
1. **Do the normaliser in onnxruntime.** Append `ReduceLogSumExp` over the token axis, plus a `Gather` of blank and the candidate's next token, to the joiner graph (or run it as a small second graph). Only (T, U+1, ~8) floats then reach Kotlin. Mac benchmark: 0.61 s with `np.logaddexp.reduce`, 0.074 s vectorised in float32, **0.025 s with ORT `ReduceLogSumExp`** (`lse_bench.py`).
   - Note: a log-softmax over *only* the candidate tokens is not exact. The normaliser needs every logit. But it can be computed natively without leaving ORT.
2. **Reuse shared prefixes.** The joiner rows for decoder position u depend only on the tokens before u. Single-slot variants share everything before the slot, so cache the rows.
3. **Encode once per take.** Speak calls `transcribe` and then `score` (`app/app/exercise/speak.tsx:258,267`), and each one re-encodes (`HearingModule.kt:287,313`). Cache the `Encoded` object by URI.
4. Optional: limit the forward pass to a band around the diagonal for long audio.

With fix 1 alone, a phone-side estimate (not measured) is ~0.05–0.15 s per candidate for 8 s sentences, so 10–20 candidates in about 1–2 s.

## 4. Free transcription for open answers

**Evidence:**
- Learner WER is 21.6 % on the Pixel (int8) and 35.7 % on the Mac (mlx); native speakers get 0–4.4 % (dizla-99w).
- Drift: "Иусокансадо Хоя", Romanian "ești", Spanish "mañana", English "You" (dizla-9rk; and today p24 gave "You estu cansado ho").
- Grammar auto-correction: "A problema" → "O problema", seen twice on the Pixel (dizla-99w). Today's Mac int8 run kept "A problema", so it is *inconsistent*, which is worse than always correcting.
- There is no language forcing (`greedy` at `Parakeet.kt:93-113` has no mask). The Latin-only mask was shown insufficient (dizla-9rk).

**Verdict:** for "say anything about your day" the transcript is good enough to *show* ("I heard: …") and as a rough intelligibility signal. It is **not good enough to grade**: it misses learner errors, invents errors in correct speech, and cannot tell accent from mistake.

**What is feasible:** make "open" tasks *semi-open* so the space of answers can be listed. Either:
- templates × lexicon ("Ontem fui ao/à {lugar}"), scored as candidates (needs the §3 speed fix), or
- **grammar-constrained decoding**: greedy or beam TDT decoding limited to a finite-state grammar of allowed sentences. This reuses the step-wise `decode`/`joint` calls `greedy()` already makes. Moderate native work.

Truly free role-play with grammar feedback needs an on-device LLM to propose what the learner meant. That is out of scope today.

## 5. TTS for sentences and dialogues

| Feature | Status | Code / evidence |
|---|---|---|
| Speed | Works. A rate is passed per call; the app fixes it at 1.0 | `VoiceLabModule.kt:125`; `app/src/voice/voice.ts:5,98` |
| Word gaps | Works on the Pixel (SSML `<break>`, and word by word) | dizla-d83; `toSsml` escapes text only (`voice.ts:37-39`), so a gap builder is JS-only |
| Two voices (dialogue) | Native side ready: `setVoice` per call (`VoiceLabModule.kt:117-123`); 4 offline pt-PT voices (jfb/jmn/pmj/sfs) | `say()` always uses `bestPtVoice()` (`voice.ts:70`). Add a voice parameter and chain lines on `onDone` (`say()` already awaits it, `:84-91`). JS only. Voice genders and switching delay untested |
| Highlight current word | Plain mode only. Broken with SSML gaps and word by word | `onRangeStart` → `onWord` (`VoiceLabModule.kt:61-63`); dizla-4wb open |
| Replay one word / slow replay without re-synthesising | Missing | Needs native work |

**The robust route for highlighting (native work):** render with `synthesizeToFile` (not used yet), take word times from `onRangeStart` frames, or **force-align the rendered audio with Parakeet Viterbi** (§2B, ~80 ms). Then play back with our own player. That gives a highlight that survives SSML gaps, tap-a-word-to-hear, and cached dialogue audio. iOS: AVSpeechSynthesizer reports word ranges while rendering (dizla-d83), but the iPhone is untested.

## 6. Which sentence activities the tech supports

**Works today** (app-level work only):
- Listen to a sentence at normal or slow speed, with word gaps (no highlight while gaps are on).
- Listen to a dialogue in two voices (JS: voice parameter + chaining).
- Read aloud / repeat after the model with a **yes/no verdict on a known sentence** against ≤3 candidates (current speed), using the existing `verdict`/`openCheck` with a per-token floor.
- Minimal-pair hearing drills with full sentences ("A problema" vs "O problema"): the scorer's strongest case.
- Speak with prompts, where the learner says a fixed target sentence.

**Moderate work:**
- 10–20-candidate grammar checking of spoken sentences with **"which word was wrong"** (§3 fix 1–3 + single-slot generators + §2A). This is the core sentence-speaking activity.
- Highlight of words that need work, via Viterbi per-word scores (§2B), shown as "these words didn't come through".
- Transformation drills ("say it in the past", "make it feminine"): the target is known, so these are candidates by construction.
- Semi-open answers from templates (or grammar-constrained decoding).
- Shadowing with live word highlighting and tap-to-hear (synthesizeToFile + alignment + our own player).
- A way to retune thresholds: log per-token scores and margins from real use (`speak.tsx` already logs `[dizla] speak`).

**Not feasible now:**
- Grading truly free speech or role-play for grammar (transcript unreliable; no on-device LLM).
- Reliable pronunciation *diagnosis* per sound (the per-word score mixes grammar and accent).
- Any hearing feature on iOS until the Parakeet runner is ported.
- Very long answers (over ~15 s) until the joint tensor's memory problem is fixed (§3).
