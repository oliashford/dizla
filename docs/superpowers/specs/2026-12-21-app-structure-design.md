# dizla app structure: Home, Activities, Topics, Library

21 Dec 2026 · Oli, with Claude · clickable prototype: [2026-12-21-app-structure-prototype.html](2026-12-21-app-structure-prototype.html)

## Intent

dizla is a private European Portuguese (pt-PT) tutor for two people, Oli (Pixel 10) and Jo (iPhone 16 Pro). It runs fully on the phone, offline, at no running cost. The base design is `docs/European Portuguese tutor app design.md`.

Quality of learning is the only goal. **We aren't building Duolingo**: no streaks, points, badges, nagging or engagement tricks. The app should be calm, organised and clearly laid out, with a clear hierarchy of information.

This document fixes the app's structure (screens and navigation), the Library and its dictionary, Topics, and the learner data underneath them. The exercise screens (Listen, Speak, Vocab) get their own design next. This document only fixes how they're reached.

## Goals

- **Two halves:**
  - **Library** is reference: everything you've met.
  - **Activities** is active learning: Listen, Speak, Vocab.
- **Topics** ("At the restaurant", "Playing football") cut across both halves.
- **pt-PT only.** Nothing Brazilian: no Brazilian words, meanings or pronunciations.
- **The learning record runs underneath everything.** For each item, the app keeps how well you know it, separately for hearing it, saying it and understanding it, plus your actual mistakes. Activities use that record to choose what to give you. The Library uses it to show where you're weak.

## Non-goals (for now)

- An "All words" dictionary browser. The Library shows **Mine** only, meaning words you've met.
- The "Tonight" summary on Home. A placeholder for it is shown.
- The nightly session, the placement check and scenarios from the base design. They come back later, built on top of this structure.
- Sync between the two phones. Each phone has its own learner.

## Anti-goals

- Anything that rewards opening the app rather than learning: streaks, points, leaderboards, pushy notifications.
- Brazilian Portuguese appearing anywhere.
- Fake or placeholder learning content shown as real. Screens that aren't built yet must say so.

## Screens and navigation (agreed with the prototype)

- **Home** is where the app opens. It shows:
  - **Continue:** the last unfinished activity, with its topic and progress.
  - Later, a short **Tonight** summary (not in this round).
  - No duplicate "doors" to the tabs.
- **A tab bar with Activities · Topics · Library is on every screen, Home included.** No tab is lit on Home. A **⌂** at the top left of each tab's main screen goes back to Home.
- **Activities:**
  - **Continue** at the top.
  - A topic picker: topic chips plus **Mixed**.
  - Three activity rows: Listen, Speak, Vocab. Choosing one opens that exercise for the current topic.
  - **Mixed** draws on items you've met that are due or weak.
- **Topics:**
  - A grid of topic tiles, each showing "N of M met".
  - Opening a topic shows its Listen / Speak / Vocab chips and its words (see the Topics section below).
- **Library:**
  - Search in English or Portuguese.
  - Filter chips: All · Noun · Verb · Adj · Other, plus a Topic filter.
  - The list shows only words you've met.
  - Tapping a word opens its entry.
- **There is one current topic, shared app-wide.** Picking it in Activities and opening a topic in Topics set the same value. It persists across launches.
- **Word entry:**
  - The Portuguese with its article ("o comboio") and the English meanings ("train").
  - The topics it's in.
  - ▶︎ Hear it (live pt-PT TTS).
  - How well you know it for hearing and saying.
  - Your recorded mistakes on it, e.g. 'you said "a imenta"'.
  - Practise this word.

Display rule for words: **show the article and English meanings only.**
- Nouns are shown with their article: "o comboio train".
- Verbs are shown as the infinitive with their meanings: "jogar to play (a game) · to throw".
- No grammar labels or conjugation tables on screen.

## Data

**Dictionary (read-only, shipped data).** This is built from the English Wiktionary's Portuguese entries, as extracted by kaikki.org/wiktextract. Facts checked on 21 Dec 2026:
- The extract has 425,855 words and is 582 MB of JSON Lines.
- The licence follows Wiktionary's (CC BY-SA): credit Wiktionary, and the dictionary data stays shareable under the same terms.
- Entries include:
  - part of speech;
  - gender ("m"/"f");
  - plurals;
  - English meanings per sense, with region tags (*comboio* "train" is tagged Portugal; one sense of *puxar* is tagged Brazil);
  - about 80 conjugated forms per verb (*jogar*: 83);
  - IPA tagged Portugal/Brazil. pt-PT IPA is sometimes missing, e.g. *jogar*. We don't rely on IPA; speech comes from the TTS.
- Topic labels are **too sparse to build Topics from** (*golo* and *ementa* have none).

A build step, run on the Mac and committed as a script, turns the extract into a compact SQLite file:
- It drops Brazil-only words and senses, and form-of entries.
- It keeps lemmas, gender, English meanings and verb forms. The verb forms are hidden on screen but used to map a form to its lemma (*joguei* → *jogar*) and to generate likely-mistake candidates for the hearing scorer (dizla-9rk, e.g. *eu vai* vs *eu fui*).

Untagged Brazilian usage can still slip through, because Wiktionary doesn't tag everything. The dictionary's size after filtering is to be measured, not assumed.

**Topics (shipped content packs).** Each topic is a written list of words and short phrases. The first four are:
- At the restaurant
- Playing football
- At the butcher
- Travel

Each entry in a pack must resolve to a dictionary lemma that isn't Brazil-tagged. Multi-word phrases ("a conta, por favor") are allowed as phrase items. The packs are drafted by Claude; there is no native-speaker reviewer (an earlier decision). The base design doc's scenario topics (builders' merchant, glamping guests) come later.

**Learner data (on the phone, private).** One learner per phone.
- An **item** is a dictionary lemma or a pack phrase.
- An item enters **Mine** the first time an activity presents it to you.
- For each item and each skill (hear, say, understand), the app keeps:
  - a knowledge level;
  - the review schedule (roughly 1 day, 3 days, 1 week, 1 month, from the base design);
  - the recent attempts, including the actual mistakes (what was heard or typed).
- The current topic and the "Continue" state are also stored.

## Approaches considered

1. **A new Expo app in `app/`, using file-based tabs and on-device SQLite (chosen).**
   - A clean app built alongside the spikes.
   - Same stack as the spike: Expo SDK 58, React Native 0.88, dev build, New Architecture.
   - It uses expo-router tabs, with Home as a route that keeps the tab bar but has no tab of its own.
   - expo-sqlite holds two databases: the read-only dictionary and the learner database.
   - The native `voice-lab` module (pt-PT TTS, Parakeet hearing) moves out of the spike so the app can use it.
2. **Grow the voice-test spike into the app.** Rejected. The spike is a test bench with measurement screens and logging, and keeping it separate keeps its numbers comparable.
3. **A web-first app.** Rejected. Speaking and hearing are native modules that don't run in a browser, and faking them is the mock-data path we're avoiding. The browser stays for design prototypes only.

## Decided with Oli

- Library / Activities split; Topics as a third tab; the tab bar on Home; Home without doors.
- Library is Mine only, with no All/Mine toggle for now.
- The Library filters are Noun · Verb · Adj · Other. Splitting Verb out was Claude's call, and Oli accepted it.
- Nothing Brazilian. Words show with article + English meanings; grammar is kept in the data, not on screen.
- Wiktionary as the dictionary source.
- No gamification.
- **Android first** (Pixel). Build, test and fine-tune there; the iPhone build comes later, after the structure settles. iOS hearing and the guided pt-PT voice setup (dizla-qps) are part of that later step.

## Calls made after review (Claude's, for Oli to check)

- **Meanings are short.**
  - A pack item carries its own short English gloss, written for its topic: *marcar* in Playing football = "to score".
  - Other dictionary words show up to three senses, with Brazil-tagged senses dropped and Wiktionary's bracketed notes ("(transitive)", "(figuratively)") stripped.
  - Library search matches the Portuguese and every stored English sense, not just the ones shown.
- **A topic's page lists all its words, with the ones you've met marked.** It's that topic's reference list. Opening an unmet word shows its entry but does **not** add it to Mine; only an activity does that. The Library tab stays Mine only.
- **Phrase items** ("a conta, por favor"):
  - Every word in the phrase must resolve to a non-Brazilian dictionary entry, and the English comes from the pack.
  - Phrases appear in the Library under **Other**.
  - Their entry shows the phrase, its English, ▶︎ Hear it and your record.
  - Meeting a phrase doesn't add its individual words to Mine.
- **How well you know something** is shown as plain dots (●●○○) per skill: hearing, saying, understanding. That's a level, not a score; there are no totals or points.
  - A Library row gets one quiet marker if any skill is weak.
  - There's no Weak filter yet.
- **Data safety:** learner data lives only on the phone, so reinstalls could wipe it. The app shell includes a plain export/import of the learner database to a file.

## Left to the builder

- Visual style, which is plain and calm for now. Proper visual design is a later pass.
- The exact database schema, keeping to the data rules above.
- Whether the dictionary file ships inside the app or downloads on first run like the speech model. Decide once its size is measured.
- How "Mixed" weights due items against weak ones, until the exercise design says otherwise.

## Build order (proposed)

Each step is its own plan.

1. **Dictionary build:**
   - the Mac script that filters the extract and writes the SQLite file;
   - checks that it contains the expected entries, such as *o comboio*, *jogar*, *a ementa*, with no Brazil-tagged senses;
   - a measurement of its size.
2. **App shell:**
   - the `app/` project, the voice-lab module moved;
   - Home + three tabs, the current topic, the learner database;
   - Library search and filters over Mine, word entries, the four topic packs.
   - Until step 3 exists, Mine is empty, and the screens say so.
3. **Vocab exercise** (designed first; the simplest way for items to enter Mine).
4. **Listen exercise.**
5. **Speak exercise**, using the on-device Parakeet candidate scoring (dizla-9rk).
