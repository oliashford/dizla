# Where dizla's sentences should come from, and how to trust them (2026-12-25)

## Recommendation (10 lines)

1. **Write the sentences at build time with an LLM on the Mac, under tight constraints.** No open corpus offers clean pt-PT learner sentences with English translations at scale.
2. **Constrain every request:** give the allowed lemma list (known words plus one target word, i+1), the grammar point, the length band (3–6 or 8–15 words) and a register. Generate 3–5× more than needed and keep only what passes the checks.
3. **Gate 1, dictionary:** every token must lemmatise to an entry in our Brazil-filtered `dictionary.db` (`tools/dictionary/`). Unknown token → reject.
4. **Gate 2, pt-BR rules:** extend `brazilian.py` with grammar rules (estar + gerund, *você* as the default "you", proclisis in plain main clauses, *a gente*, *pra*, *fato/contato/recepção*). Any hit → reject or regenerate.
5. **Gate 3, classifier:** use LIAAD `PtVId` (MIT licence) as a soft score only. It is unreliable on short texts, so it can flag a sentence but must not pass or fail one on its own.
6. **Gate 4, independent review:** a second model pass checks meaning, naturalness and pt-BR features, and back-translates to English. AMALIA‑9B (Apache 2.0, pt-PT native) can run locally on the Mac for this.
7. **Gate 5, a native speaker:** someone who grew up with pt-PT reviews every flagged item, a random 5–10% of the rest, and **all dialogues**. No automated gate replaces this. It needs a person, so the users must arrange it.
8. **Mine Tatoeba (CC BY 2.0 FR) as a second pool:** run its `por` sentences that have English links through the same gates. They give real human sentences and a check on our generated ones. Keep the sentence ID and author for attribution.
9. **Use CETEMPúblico, OpenSubtitles, Europarl and Bosque as reference only:** frequency, collocations and test sets for the validators. Don't ship their sentences: wrong register, unclear licence, mixed variety or no English.
10. **Leave on-device generation for later.** If we try it, Gemma 4 E2B/E4B (Apache 2.0, about 2.6–3.7 GB) is the only credible candidate, and its output would need the same dictionary and rule gates on the phone.

---

## 1. Open corpora and datasets

| Source | Size | Licence (private personal app) | pt-PT purity | Learner register | English |
|---|---|---|---|---|---|
| **Tatoeba `por`** | about 400k Portuguese sentences ([Clozemaster forum count](https://forum.clozemaster.com/t/is-the-portuguese-used-in-clozemaster-european-or-brazilian/29790)); a smaller subset links to English | CC BY 2.0 FR by default, some CC0 ([downloads](https://tatoeba.org/en/downloads)). Fine with attribution | **Mixed, mostly untagged.** No variety split. Only about 89 sentences are tagged Portugal and about 145 Brazil ([same thread](https://forum.clozemaster.com/t/is-the-portuguese-used-in-clozemaster-european-or-brazilian/29790); [Tatoeba wall](https://tatoeba.org/eng/wall/show_message/124)) | Excellent: short, everyday, made for learners | Yes, through `links.csv` |
| **CETEMPúblico** | about 180M words of Público, 1991–98 ([Linguateca](https://linguateca.pt/CETEMPublico/whatisCETEMP.html)) | Research and development; no direct commercial exploitation; registration required ([LDC terms](https://catalog.ldc.upenn.edu/docs/LDC2001T62/UserCond.html)). Private use is probably within the terms, but check with Linguateca | High (Portuguese newspaper), but written before AO90 spelling | Poor: journalistic, long, dated | No |
| **OpenSubtitles (OPUS)** | Very large. `pt` and `pt_br` are separate codes ([HF card](https://huggingface.co/datasets/Helsinki-NLP/open_subtitles)) | Listed as "unknown". The subtitles are amateur translations of copyrighted films | `pt` is only uploader-labelled. *Inference:* expect pt-BR leakage and noise | Conversational, which is good, but full of slang, errors and alignment problems | Yes (aligned) |
| **Europarl pt–en** | About 2M sentence pairs (1996–2011) ([ELRA](https://catalogue.elra.info/en-us/repository/browse/ELRA-W0090)) | Openly redistributed (e.g. CC BY 4.0 copies at [Språkbanken](https://spraakbanken.gu.se/en/resources/europarl-svpt)) | High (EU translators in Portugal) | Poor: parliamentary speech | Yes |
| **UD Portuguese-Bosque** | About 9.4k sentences ([UD page](https://universaldependencies.org/treebanks/pt_bosque)) | CC BY-SA 4.0 | **Mixed:** CETEMPúblico (PT) plus CETENFolha (BR). Sources can be told apart, reportedly by sentence-ID prefix (CP/CF); verify on the files | Newspaper | No |
| **PtBrVarId / PtBrVId** | 7.3M documents in 6 domains, silver-labelled ([paper](https://arxiv.org/html/2502.14394); [HF](https://huggingface.co/datasets/liaad/PtBrVId/blob/main/README.md)) | Built from permissively licensed sources | Labels come from source metadata. The authors warn not every document is guaranteed mono-variety | Mixed | No |
| **DSL-TL** | 12.9k Portuguese instances with native-speaker labels, including "both/neither" ([paper](https://ar5iv.labs.arxiv.org/html/2303.01490)) | Research | Gold labels | News | No |

**Takeaways**
- Tatoeba is the only corpus whose register suits learners. Its variety problem can be handled with a user-based heuristic, because the export files make one possible:
  - `sentences_detailed.csv` gives the author of every sentence.
  - `user_languages.csv` gives each user's self-declared level and a free-text "Details" field, which often names Portugal or Brazil.
  - Score each contributor by how often their sentences contain pt-PT or pt-BR markers (section 2). Keep sentences only from contributors who are clearly pt-PT and pass every sentence through the gates anyway.
  - Most short sentences are variety-neutral ("O gato está em cima da mesa."). Those are fine once the gates pass them.
- The other corpora are useful in their own ways but are not sources of shippable sentences:
  - **CETEMPúblico:** pt-PT frequency lists and collocations, such as which connectors (*aliás*, *ou seja*, *portanto*) and verb + preposition pairs are common.
  - **Bosque PT half:** a labelled test set for our validators.
  - **OpenSubtitles `pt`:** a guide to which colloquial phrases are frequent, not something to ship.

## 2. Detecting the variety

**Classifiers**
- **LIAAD PtVId** ([model](https://huggingface.co/liaad/PtVId), MIT): fine-tuned from BERTimbau-large on PtBrVarId. Reported F1 is **84.97% on DSL-TL and 77.25% on FRMT** ([Sousa et al. 2025](https://arxiv.org/html/2502.14394)). The state of the art on DSL-TL is about 0.79–0.85 F1.
  - Short texts are the hardest case. Social-media items average about 18 tokens, and even human annotators labelled 42% of those "undetermined" (Fleiss κ 0.53).
  - A 4-word sentence is usually *genuinely* neutral. So the classifier can't certify short sentences: use it to flag long sentences and dialogues.
  - It runs fine on a Mac.
- **ALBA / P3B3** combine classifiers with an LLM-as-judge setup ([P3B3](https://arxiv.org/html/2606.16753); [ALBA](https://arxiv.org/html/2603.26516v1)). That design is worth copying for our review gate.

**Rules (high precision, cheap, explainable).** P3B3 lists the features through which models leak pt-BR: **proclisis, gerund constructions, pronominal *você*, pt-BR vocabulary (*geladeira*, *ônibus*), orthographic and accent inconsistencies, hybrid output** ([P3B3](https://arxiv.org/html/2606.16753)). Rules to add next to the existing `BRAZILIAN` vocabulary map:
- **Progressive:** *estar / ficar / andar / continuar* + *-ndo* → reject; pt-PT uses *a* + infinitive (*estou a fazer*). Allow gerunds only in adverbial uses, after review.
- **Clitics:**
  - A clitic placed before the verb at the start of a sentence, or in an affirmative main clause with no trigger word → reject (*Me dá* ✗ / *Dá-me* ✓).
  - Mesoclisis and future forms with a clitic → flag for review.
- **Address:** *você* as the neutral "you" → flag. pt-PT prefers *tu*, or a dropped pronoun with the 3rd-person verb. *A gente* used as "we" → flag. *Pra / pro* → reject.
- **Spelling (AO90 pt-PT):**
  - *fato* when it means a fact (pt-PT *facto*), *contato*, *recepção*, *ação* vs *acção* (AO90 pt-PT is *ação*; *facto* and *contacto* keep the c), *econômico* vs *económico*, *ônibus*. Circumflex vs acute accent is a strong signal: *tênis/ténis*, *gênero/género*, *bebê/bebé*.
  - Pre-AO90 spellings are already handled as variants (Ruling 13).
- **Vocabulary:** keep extending `brazilian.py`. Our Kaikki/Wiktionary build already drops senses tagged `Brazil`.
- **Article before possessives:** *meu carro* without *o* → flag in pt-PT contexts.

## 3. Writing sentences with an LLM at build time

**Quality and drift (evidence).** P3B3 scores models from 0 = fully pt-BR to 100 = fully pt-PT. Selected models, with no instruction → with "write pt-PT" ([P3B3, Table 2](https://arxiv.org/html/2606.16753)):

| Model | No instruction | "Write pt-PT" |
|---|---|---|
| Gemini‑3‑Flash | 63.7 | 99.8 |
| Gemma‑4‑31B | 49.2 | 98.0 |
| AMALIA‑9B | 91.2 | 95.9 |
| Gemma‑4‑E4B | 21.9 | 94.4 |
| Gemma‑3‑12B | 23.4 | 92.9 |
| Qwen3‑8B | 10.4 | 32.7 |
| Gervásio‑8B‑ptpt | 12.7 | 46.6 |
| Llama‑3.1‑8B | 12.6 | 47.7 |

- **Every model defaults to pt-BR unless told otherwise**, except AMALIA.
- Models with weak alignment **drift back toward pt-BR over multi-turn conversations**. "A single initial instruction is often insufficient." A tutoring study found the same decay of prompt constraints over time ([arXiv 2505.08351](https://arxiv.org/pdf/2505.08351v1)).
- Claude was not in these benchmarks, so we have **no published pt-PT score for Claude**. The large frontier models score 98–99.8 when instructed, so instructed Claude is probably strong. We should *measure* this rather than assume it: run a pilot of about 300 sentences and report the gate-rejection rate by rule.

**Best practice for graded learner sentences**
- **Controlled vocabulary, i+1:** pass the allowed lemma set explicitly. Ask for **one** new target word or structure per sentence. Then verify coverage with code, not by trusting the model.
  - Reading research suggests about 98% known-word coverage for unassisted comprehension (Hu & Nation, 2000).
  - For short drill sentences, aim for 100% known words except the target.
- **Over-generate, then filter and rerank:** CEFR grammar-controlled generation doubled the grammatical constructions covered at each level by reranking candidates rather than trusting one sample ([BEA 2024](https://aclanthology.org/2024.bea-1.24.pdf)). LLMs also have trouble hitting *low* readability targets ([cited in arXiv 2602.07499](https://www.arxiv.org/pdf/2602.07499)). Expect A1-level output to need the most filtering.
- **Fresh context per batch:** send the pt-PT instruction and a few pt-PT examples with every request. Don't run long chat sessions, because of the drift findings above.
- **Structured output:** each item is JSON with:
  - `pt`, `en`, `target_lemma`, `grammar_tag`, `length_band`, `register`, and a per-token `lemma` list.
  - Our code re-lemmatises the sentence and compares with the model's list. A mismatch means a hallucinated form.
- **Meaning check:** a second, independent pass translates pt→en without seeing the original English. A large meaning difference is flagged.
- **Usage over word lists:** generate *around* constructions (connectors *mas, também, além disso, mais … do que*, verb + preposition, clitic patterns, fixed phrases), not only nouns. Then pick real collocations using CETEMPúblico frequencies.
- **Dialogues:** generate them as short scripted exchanges (4–8 turns) on a scenario. Every dialogue goes to the native-speaker reviewer: multi-turn text is exactly where drift shows up.

**Validation pipeline (in order)**
1. Tokenise and lemmatise every token, then look it up in `dictionary.db`. Any miss rejects the sentence.
2. Run the rule pack from section 2. Any hit rejects the sentence.
3. Check length band, known-word coverage and target-word presence.
4. Score long sentences and dialogues with PtVId; flag anything below the threshold.
5. Review pass: a second model, preferably a different one such as AMALIA‑9B locally, looks for pt-BR features, errors and unnatural phrasing, and back-translates.
6. Native-speaker review of everything flagged, a 5–10% random sample and all dialogues. Track the error rate per batch and stop shipping a batch if its sample error rate exceeds about 2%.
7. Store where each item came from (`generator`, `batch`, `gates_passed`, `reviewer`) so a bad batch can be pulled.

## 4. Generating on the phone

| Model | Params / size | pt-PT evidence | Licence | Phone verdict |
|---|---|---|---|---|
| **Gemma 4 E2B / E4B** | LiteRT-LM files 2.58 GB / 3.65 GB; E2B can run in <1.5 GB RAM on some devices ([LiteRT-LM](https://ai.google.dev/edge/litert-lm/models/gemma-4); [Google blog](https://developers.googleblog.com/bring-state-of-the-art-agentic-skills-to-the-edge-with-gemma-4/?dejam_ab=i9-rtC)) | E4B **94.4** on P3B3 when instructed (E2B not tested) | Apache 2.0 | **The best candidate.** Google reports about 52 tok/s decode on Android GPU and 56 on iOS for E2B. Third parties measured about 51 tok/s on an A19 Pro ([Beebom](https://gadgets.beebom.com/stories/i-tested-on-device-ai-on-android-and-iphone-results-not-even-close)). Pixel 10 decode not confirmed ([forum, prefill only](https://discuss.ai.google.dev/t/pixel-10-pro-xl-tensor-g5-benchmarks-gemma-4-e2b-it-tpu-vs-cpu-ai-edge-gallery-1-0-23/200708)) |
| Gemma 3n E2B | Similar footprint | Not tested; Gemma 3‑12B scores 92.9 instructed | Gemma terms | Superseded by Gemma 4 |
| Qwen3 1.7B / 4B | 4B Q4 is about 4.2 GB at about 14.5 tok/s on an iPhone 16 Pro ([llmrun](https://llmrun.dev/device/iphone-16-pro?featured=0)) | Qwen3‑8B only **32.7**, so poor | Apache 2.0 | No |
| Llama 3.2 1B/3B | 1B about 40–50 tok/s (unverified) | Llama‑8B 47.7, so poor | Llama licence | No |
| EuroLLM‑1.7B‑Instruct | Q4_K_M about 1.05 GB ([GGUF](https://huggingface.co/mradermacher/EuroLLM-1.7B-Instruct-GGUF/tree/main)) | 1.7B untested; EuroLLM‑22B scores 88.5. Not preference-aligned | Apache 2.0 | Maybe, if a pilot passes |
| Gervásio PT* | 7B/8B/70B; no small current model ([HF](https://huggingface.co/PORTULAN/gervasio-8b-portuguese-ptpt-decoder)) | 8B **46.6**, despite its "ptpt" label | MIT / open | No |
| GlórIA 1.3B | GPT-Neo base, 35B pt-PT tokens ([HF](https://huggingface.co/NOVA-vision-language/GlorIA-1.3B)) | Base model, not instruction-tuned | **Research-only** (ClueWeb22) | No |
| AMALIA 9B | 9B, BF16; no official small or GGUF version ([HF](https://huggingface.co/amalia-llm/AMALIA-9B-1225-DPO)) | **91–96** on P3B3, the best on pt-PT tests ([report](https://arxiv.org/html/2603.26511)) | Apache 2.0 | Too big for the phone. **Excellent as the build-time reviewer/generator on the Mac** |

**Verdict.** On-device generation is technically feasible with Gemma 4 E2B and costs nothing to run. But:
- it adds about 2.6 GB to the app;
- small models drift over multi-turn role-play;
- every output must pass the dictionary and rule gates *on the phone* before the learner sees it.

A wrong sentence taught to a beginner costs more than a missing one. Keep the core content pre-written and checked. Treat on-device role-play as a later spike with its own success measure: the pt-PT gate pass rate on 200 generated dialogues.

## 5. Recommended pipeline for dizla

1. **Inventory (build, Mac):**
   - target lemmas from our dictionary plus a pt-PT frequency list (CETEMPúblico, recent subtitle counts);
   - a grammar syllabus (connectors, comparatives, clitics, tenses);
   - scenario list for dialogues.
2. **Generate:** Claude on the Mac in batches of 20–50, a fresh context each time, the allowed-lemma list, JSON output, 3–5× over-generation. Optionally a second generator (AMALIA‑9B locally) for variety.
3. **Mine:** Tatoeba `por`↔`eng` pairs, filtered by contributor heuristic plus all gates; keep attribution (CC BY 2.0 FR).
4. **Gate:** dictionary → rules → coverage and length → PtVId on long items → independent model review with back-translation.
5. **Human:** a native pt-PT reviewer checks flagged items, a 5–10% sample and all dialogues. Track error rate per batch.
6. **Ship:** sentences go into the content packs with `target_lemma`, `grammar_tag`, `length_band`, `source` and `review_status`. `validate_packs.py` re-runs gates 1–3 in CI so hand edits can't slip pt-BR back in.
7. **Later:** a Gemma 4 E2B on-device spike for open role-play, behind the same gates.

**Open items for the users:**
- find a native pt-PT reviewer (the one step nothing automated replaces);
- confirm that build-time Claude usage on their own subscription is acceptable;
- decide whether to register for CETEMPúblico access.
