# dizla: teaching real Portuguese (design)

Date: 2026-12-25. Status: draft for Oli's approval. Beads: dizla-e9k.
Research behind it: `docs/superpowers/research/2026-12-25-*.md` (learning science, what to teach, sentence sources, prior art, speech tech on sentences).
Builds on: `2026-12-21-app-structure-design.md` (Home + Activities · Topics · Library, the learner record, Listen/Speak/Vocab).

## Intent and why

dizla today drills single words, mostly topic nouns. That gives the false progress Oli rejected ("I can say 100 animals"). The goal is **real spoken European Portuguese** for daily life in Portugal: understanding people at natural speed, and saying what you mean in sentences.

**Users:** Oli and Jo, both beginners (A1). Each has their own phone and learner record.

**First target: A2.** This is CIPLE level: routine exchanges and short social chat. It is also the level Portugal asks for residency.

**Situations that matter, all four:**
- shops and services;
- neighbours and social;
- trades and property;
- admin and officials.

**Sessions:** 20–30 minutes, most days.

## Goals
- The unit of learning is the **phrase and the sentence**. Words are always met inside them.
- Teach the **core** that carries most speech first: coping phrases, the top verbs, connecting words, question words, near-future and polite forms. Then use the core in the four life situations.
- Every practice step is a **recall attempt** with the answer shown after, spaced over days. The options go away quickly.
- Speaking is trained by going from **English to spoken Portuguese**, out loud and scored, not by recognition.
- Listening is trained at **natural speed** with dictation and dialogues that are about 95% known words.
- Progress is shown as **evidence**:
  - what you can say unaided a week later;
  - dictation of sentences you've never heard;
  - repeating unseen sentences.
- You can **add a word** to your learning list, and **create a topic** and fill it.

## Non-goals (for now)
- Hands-free audio mode (Oli: no).
- Graded free conversation. The on-device recogniser cannot grade free speech: it gets 21–36% of learner words wrong and drifts into other languages. Role-play is graded only against known lines.
- An on-device language model. It's a possible later experiment; today the only credible candidate is Gemma 4 E2B, at about 2.6 GB.
- **Jo's iPhone.** This design is Android-only. Jo starts once the speech recogniser is ported to iOS, which is the shelved iPhone work (Oli, 25 Dec: "Jo waits"). Nothing here should make that port harder: hearing stays behind the existing `voice-lab` module interface.
- Accent or pronunciation scores per sound.

## Anti-goals
- Streaks, points, "words learned" counts, same-session accuracy shown as progress.
- Brazilian Portuguese anywhere: words, the gerund for "-ing", *você* as the default "you", pronoun placement.
- Reciting the same sentence with the same cue until it's memorised rather than understood. Reviews vary the sentence that carries an item.
- Content shown as checked when it isn't. Dialogues not yet seen by a native speaker are marked "not yet checked by a native speaker" in their details.

## Decided with Oli (25 Dec)
1. **Structure: a core path plus scenarios.** The guided core path is the backbone. Scenario packs use it in real situations.
2. **Claude writes the sentences and dialogues on the Mac** when packs are built. Every one must pass the automatic pt-PT checks before it ships. The app stays offline with no running costs.
3. **A native-speaker check is "maybe later".** Ship on the automatic checks. Dialogues carry an "unchecked" flag until someone reviews them.
4. **Content comes from both sides.** Oli and Jo add words and topics on the phone. Claude builds the bigger packs on the Mac.
5. **Oli's options rule:** options for new items, then after 2 correct answers no options. You have to type or say it.

## Approaches considered
- **Core path + scenarios (chosen).** Covers the core words, which are the biggest gap, and keeps the situations real. Costs two kinds of content to author.
- **Scenarios only.** Feels relevant, but core verbs and connecting words would arrive patchily, and the same core would be re-taught in every pack.
- **One big sentence deck** (Glossika or Clozemaster style). Simple, but weak on situations and dialogue, and prone to reciting.

## Content model

Everything is an **item** with its own learner record per skill.

| Kind | Example | Notes |
|---|---|---|
| chunk | *pode repetir?*, *não faz mal*, *tenho de* | Fixed phrase, learned whole |
| frame | *Queria ___, se faz favor.* · *Onde fica ___?* | A sentence with a slot. Topic nouns are practised through frames |
| verb | *ter* → tenho, tem, temos, tive… | Lemma plus the forms taught so far, from `dictionary.db`'s `form` table |
| word | *mas*, *também*, *já*, *maior*, *a torneira* | Connecting word, question word, adjective, noun |
| sentence | *Já não tenho tempo, mas amanhã posso.* | Carries items, so it has links to the items it practises. Two length bands: short (3–6 words), long (8–15 words) |
| dialogue | 4–8 lines, two voices | Belongs to a scenario. Each line is a sentence |

- **Every item has several sentences** (at least 3 when built on the Mac). A review picks a different one each time, so you learn the item, not one sentence.
- **Sentences only use items you've already met, plus at most one new one.** This keeps material at about 95% known. The build checks it against each unit's order. At run time the app prefers sentences whose other items are already in Mine.
- Packs stay JSON in `app-content/`. The core path is `app-content/core/NN-*.json`. Scenarios are `app-content/scenarios/*.json`. Exact fields are left to the builder.

### The core path (A1 → A2)
About 30 short **units**, in the research order:
1. Coping and politeness: *olá, obrigado/a, se faz favor, desculpe, pode repetir?, não percebi, mais devagar, como se diz…?*
2. 15 core verbs in the present (ser, estar, ter, ir, fazer, poder, querer, haver, dizer, saber, ver, dar, vir, ficar, precisar de). They always appear in sentences with a slot.
3. Connecting words and question words (mas, também, porque, então, ainda, já, quando, onde, quanto, qual…).
4. Fixed phrases for near future (*vou* + verb), "doing now" (*estou a* + verb) and polite *queria / podia*.
5. Comparing and placing (*maior do que, mais… do que, em cima de, ao lado de*).
6. Past tenses at A2 (pretérito perfeito, then imperfeito), first as chunks (*fui, tive, estive*).

- Each unit has 8–12 new items: one grammar point taught as chunks, and its sentences.
- The starter lists in `what-to-teach.md` are the first content drop: 40 verbs, about 75 connecting and function words, about 45 phrases.
- Word order and frequency are checked against **SUBTLEX-PT**, a European Portuguese frequency list. Its download link is broken and still needs finding.

### Scenarios
The four life situations replace the current packs:
- **Shops and services:** café, butcher, market, pharmacy, post office, bank.
- **Neighbours and social.**
- **Trades and property:** builders, plumber, builders' merchant, phone calls to arrange work.
- **Admin and officials:** Câmara, Finanças, doctor, school. This is formal register.

Each scenario has:
- key frames and nouns;
- 3–6 dialogues graded A1 → A2;
- "transfer" variations: the same exchange with different details.

Today's restaurant, butcher and travel items move into Shops and services; football moves into Neighbours and social. Learner data keys on item ids, so ids are kept wherever an item survives.

## Skills and the practice ladder

The learner record keeps three skills per item, as now:
- **hear** — understand it spoken;
- **say** — produce it from English;
- **read** — understand it written. This renames today's "understand".

Each skill climbs its own ladder. A correct answer at one step counts only for that skill.

| Step | Hear | Say | Read |
|---|---|---|---|
| 0 Meet | Hear it (natural, then slow), see it, see the English. Repeat aloud, scored against the known sentence | (same screen) | (same screen) |
| 1 Recognise (options) | Hear → pick the meaning from 4 | English → pick the Portuguese from 4, **then say it aloud** | Read → pick the meaning from 4 |
| 2 Recall | Hear → type the meaning, **or** dictation (type what you heard) | English → say it (scored) | Read → type the meaning |
| 3 Use | Long sentences, dialogue at natural speed, questions about it | Change it ("say it in the past", "say it for *nós*"), a new sentence carrying it, your line in a dialogue | Read a short dialogue, answer questions |

- **Options:** step 1 until 2 correct answers in that skill, then step 2 (Oli's rule; supported by research). Distractors come from the same unit and scenario, and are never synonyms.
- **On a miss:** one retry with a hint first. Hints: the first letter, the wrong word highlighted, or a slowed replay. Then show the answer and have you say or type it. That counts as **helped**, which is already in the schema.
- **Spacing:** keep today's scheduler, with steps of 1/3/7/30 days. Two changes:
  - an item keeps coming back after it's first right (no retiring after one success);
  - step 3 only unlocks once step 2 has been right on two separate days.
- **Interleaving:** only between things that get confused (ser/estar, por/para, o/a), not unrelated words.

## The session (Home → "Today")
Home's **Continue** becomes **Today**: one tap starts a 20–30-minute session in four parts. You can stop anywhere and the place is saved (the existing resume).

1. **Review (about 8 min):** items that are due, mixed across skills, all recall.
2. **Next core step (about 8 min):** the next 4–6 items of the current unit: meet → options → recall.
3. **Scenario (about 8 min):** listen to a dialogue at natural speed, answer 2–3 questions, then **take a role**. You say your lines from English prompts, scored. The script fades over repeats: full text, then first words, then English only.
4. **Recap (about 2 min):** everything missed today, said once more.

The session never shows a score. Its last screen says what came through, for example: "Said unaided: 14. Needed help: 3. Back tomorrow: 9."

## Activities tab (free practice)
- **Listen:**
  - dictation (short sentences, then long);
  - dialogues;
  - sound pairs (*o/a problema*, *caro/carro*), using the scorer's strongest case.
- **Speak:**
  - repeat after the model;
  - say it from English;
  - change it;
  - dialogue lines.
- **Read:**
  - read and understand;
  - read aloud (scored).
- **Vocab:** today's flip cards, kept for quick review.

All of them can be filtered by topic or core unit, as today.

## Tests ("Check my level")
A 10-minute check, first run as placement and then monthly or on demand. It uses **only sentences you've never practised**:
- **Speaking:** repeat 20 unseen sentences that get longer (elicited imitation, about r ≈ .66 with proficiency). Scored per sentence.
- **Listening:** dictation of 10 unseen sentences at natural speed, scored per word.
- **Reading:** 10 unseen sentences, pick or type the meaning.

The result is a rough level per skill (A1 low … A2), with the trend over time shown as a simple chart. This replaces any "words learned" figure. It's honest about uncertainty: "rough, not an exam".

## Library and Topics: adding your own
- **Library search covers the whole dictionary.** Words not yet met show **Add to learning**. This lifts the "Mine only" limit from the 21 Dec spec.
- **An added word:**
  - comes in at step 0, with its dictionary meaning and forms;
  - is practised as a word straight away;
  - is marked **"waiting for sentences"**: the phone cannot write checked sentences offline.
  - The next Mac content build writes sentences for every waiting word. The request goes from the phone to the Mac in the backup file, which already exists.
- **New topic:** give it a name and pick words from the dictionary or your Library. It works at once with the words alone. Its sentences and a dialogue come with the next Mac build.
- **Word pages show:** example sentences (tap to hear), verb forms you've met, and the hear/say/read dots.

## Content pipeline (Mac, build time)
1. **Write:** Claude writes items, sentences and dialogues for a unit or scenario, with constraints:
   - the allowed items (known items plus the new ones);
   - the grammar point;
   - the length band;
   - the register (tu/você/o senhor by situation).
   It writes 3–5× what's needed.
2. **Gates.** Any failure rejects or regenerates.
   - Every word form is in `dictionary.db`'s `form` table, which is already Brazil-filtered.
   - Brazilian grammar and spelling rules, extending `tools/dictionary/brazilian.py`.
   - The known-words-plus-one check.
   - The length band.
   - An optional soft score from a European/Brazilian classifier (LIAAD PtVId).
   - A separate model reviews naturalness and back-translates the English.
3. **Ship:** a pack JSON with an "unchecked by native speaker" flag on dialogues.
4. **Pilot first:** about 300 sentences, counting rejections per gate, before writing at scale.

## Speech engine work this needs (from the speech-tech report)
- Encode each take once; Speak currently encodes twice.
- Move the log-softmax into onnxruntime. That cut it 24× on the Mac and is what makes 10–20 candidate versions per sentence affordable.
- Thresholds for sentences:
  - the floor per **token** (provisionally about −3), not per word;
  - a larger margin for versions that drop or add a word;
  - re-check the "open" competitor on sentences, since one wrong word in 8 currently looks "similar".
- Candidate versions for sentences, one place changed at a time:
  - article and gender;
  - verb person and tense;
  - ser/estar;
  - por/para;
  - pronoun placement;
  - a dropped word.
- **Which word was wrong:** that slot is highlighted. Weak words from the alignment are shown as "these words didn't come through clearly", never as grammar errors.
- Calibrate from real takes, logged as now with `[dizla] speak`.

## Build order (proposed; each step is its own plan)
1. **Content model and pipeline:**
   - the new item kinds and pack formats;
   - the validator gates;
   - a pilot of core units 1–3 plus the Shops and services scenario.
2. **Speech engine for sentences:** the speed fix, sentence thresholds, single-slot candidates, which-word highlighting.
3. **The ladder:** options → recall → use, for hear, say and read, on sentences. New screens: options, dictation, say from English, change it.
4. **Today session:** Home's Today, the four parts, the end summary.
5. **Scenarios:** dialogue listening and role-play with fading script.
6. **Check my level:** the three tests, level per skill, trend chart.
7. **Adding your own:** whole-dictionary search, add word, new topic, the request list in the backup file.
8. **Content at scale:** the remaining core units and all four scenarios.

## Calls made after the builder check (Claude's, for Oli to check)
1. **What gets the credit when you practise a sentence.** A sentence has no learner record of its own. The item it was chosen to practise gets graded, for that skill. If the which-word highlight points at a *different* item in the sentence, that item gets a miss too, because it's evidence. Other items in the sentence aren't touched. "Due" stays per item. Review picks due items, then a sentence to carry each one.
2. **Oli's options rule can finish within a day.** The 2 correct answers on options can come in the same session, so a new item reaches typing or saying in minutes, as the research suggests (options only for the first 1–2 exposures). Ruling 35, where an answer before the due date doesn't move the level, still governs the level. The options gate is separate. A later miss **never brings options back**: you get one retry with a hint, then the answer, recorded as helped or wrong. **A right answer on the retry, after a hint, counts as helped, not unaided.** The level stays the same and the item is due tomorrow, as `gradeHelped` does today. The level drops as it does today.
3. **How "understand it" is marked for sentences.**
   - **Hearing a sentence:** step 2 is **dictation**, typing what you heard and marked per word with small typos allowed, plus a question about its meaning with options.
   - **Reading a sentence:** you're asked the meaning of the **highlighted item** in it, typed and marked by today's matcher.
   - Single words keep typed meanings.
   - Nothing is marked from a free English translation of a whole sentence. It can't be checked reliably offline.
4. **How "Claude writes on the Mac" runs.** In Claude Code sessions like this one, with no API key and no cost per build:
   - Claude, or agents, write the pack JSON.
   - The gates are a script that rejects whatever fails.
   - The "separate model" review is a separate reviewing agent.
   It isn't an unattended pipeline. A content build is a session you ask for.
5. **Existing progress and word drills.**
   - Every current learner record is kept: same ids.
   - Topic nouns keep coming up as single words until they have frames and sentences, and then sentences carry them.
   - Today's word-level Listen, Speak and Vocab stay under Activities as "Words", next to the new sentence practice. Nothing that works is removed.
6. **Your own words and topics are personal.**
   - Each phone already has one learner. Topics and words you add are tagged with that learner's id and appear only on that phone.
   - Sentences written for them ship in a separate `app-content/personal/<learner>.json` that only that phone shows.
   - Requests travel by hand: you export the backup, I read it on the Mac, and the next build or Metro reload brings the content. That's fine while there are two users and a dev build.

## Left to the builder
- Exact JSON fields, schema migration (v3), and item id rules for sentences and dialogues.
- How distractors are chosen, as long as they come from the same unit and are never synonyms.
- How "change it" prompts are worded on screen.
- The chart's look, following the existing UI.

## Open questions
- Where to get SUBTLEX-PT now (the link in the paper is dead). Davies & Preto-Bay is the fallback, with a European check.
- Whether CETEMPúblico registration is worth it. Recommendation: no, at least for now.
