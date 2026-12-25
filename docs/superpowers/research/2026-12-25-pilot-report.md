# Pilot report: core units 1–3 and Shops and services (2026-12-25)

Build step 1, Task 5. Claude wrote every candidate sentence and dialogue by hand in a Claude Code
session (no API calls). The Mac gates in `tools/dictionary/prune_pack.py` filtered them. Then Claude
chose the final set by hand.

- **Packs:**
  - `app-content/core/coping.json` (order 1)
  - `app-content/core/core-verbs.json` (order 2)
  - `app-content/core/connectors.json` (order 3)
  - `app-content/scenarios/shops-services.json`
- **Candidate files:** in the session scratchpad, not the repo
  (`/private/tmp/claude-501/s/114838563654/scratchpad/pilot/*.candidates.json`, `*.prune.txt`,
  `*.drops.txt`).
- **Order:** packs were pruned in core order. Each later pack used the final earlier packs as
  context.

## Counts

"Rejected" is what the gates threw out, counted per gate. A sentence counts under every gate it
fails; no sentence here failed more than one. "Dropped" means it passed the gates but Claude left
it out: a near-duplicate, unnatural, or a clash with another pack (see below).

| Pack | Candidates (long) | Passed gates | Rejected | shape | dictionary | brazilian | band | known | teaches | frame | Dropped | Fix round 1 (dropped / rewritten) | Final (short / long) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| coping | 62 (18) | 54 | 8 | 0 | 0 | 1 | 1 | 6 | 0 | 0 | 10 | 0 / 0 | 44 (31 / 13) |
| core-verbs | 128 (40) | 122 | 6 | 0 | 0 | 0 | 0 | 6 | 0 | 0 | 10 | 3 / 0 | 109 (79 / 30) |
| connectors | 118 (33) | 117 | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 8 | 2 / 3 | 107 (77 / 30) |
| shops-services | 304 (97) | 303 | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 9 | 4 / 6 | 290 (194 / 96) |
| **Total** | **612 (188)** | **596** | **16** | 0 | 0 | 1 | 1 | **14** | 0 | 0 | **37** | **9 / 9** | **550 (381 / 169)** |

**Fix round 1 (ruling P13: units 2–3 teach the present only).** A pass over every token, looked up
in `dictionary.db`, found the sentences whose verb forms were neither present indicative, nor
infinitive, nor a taught chunk (*percebi, desculpe, queria, era*). In the core units every one was
dropped or rewritten in the present:
- **Dropped, core-verbs:** *O que é que ela disse?*, *Fique com o troco, obrigado.* and *Se puder,
  venha mais tarde, se faz favor.*
- **Dropped, connectors:** *Quando puder, venha cá, se faz favor.* and *Desculpe, não percebi o que
  disse, pode repetir?*
- **Rewritten, connectors:**
  - *Vim porque…* became *Venho porque preciso de ajuda.*
  - *Quando ele vier, vou com ele.* became *Quando ele vem, eu vou com ele.*
  - *O que é que disse?* became *O que é que diz?*

In Shops and services, the past forms were treated the same way:
- **Dropped:** *Já tomaste o pequeno-almoço?*, *O comboio já partiu?*, *A minha mala não chegou.*
  and *O horário mudou.*
- **Rewritten in the present:**
  - *O táxi já está à porta.*
  - *Já estamos em Lisboa?*
  - *O avião chega às 10 e o comboio chega às 11.*
  - *Desculpe, ainda estamos à espera da sopa.*
  - *Já pedimos, mas ainda estamos à espera.*
  - *O avião chega atrasado, mas a viagem é curta.*
- **Kept, as set phrases:**
  - *Como foi a viagem?* (one non-present form).
  - The shop offers *Quer que corte?*, *Quer que pique a carne?* and *Quer que corte a carne às
    fatias ou em bifes?* (subjunctive after *quer que*).
  - The dialogue formula *A senhora diga.* / *O senhor diga.*

  Participles used as adjectives (*incluído, atrasado, cortado, picada*) are words, not tenses. The
  rewritten sentences passed every gate (the validator run below). Every item still has at least
  3 sentences.

**Dialogues.** Shops and services has 3 A1 dialogues, all with `nativeChecked: false`. Each has 8
lines, 24 lines in all. All 3 passed the gates on the first try (dictionary, Brazilian and
known-plus-one; dialogue lines are exempt from the length bands).
- `cafe-1`: ordering a coffee.
- `butcher-1`: at the butcher's, asking for half a kilo and a number of chops.
- `train-1`: buying a return train ticket.

The shop worker says *o senhor* or *a senhora* in each one ("O senhor quer mais alguma coisa?",
"A senhora diga.", "O senhor diga.").

**Sentences per item** (validator count, including sentences in later packs):

| Pack | Items | Fewest sentences per item | Most |
|---|---|---|---|
| coping | 14 | 4 | 37 |
| core-verbs | 16 | 6 | 37 |
| connectors | 19 | 5 | 17 |
| shops-services | 79 | 3 | 25 |

`validate_packs.py` on all five packs: **0 errors**. No warnings for the four pilot packs: no
"fewer than 3 sentences", no *você*. Neighbours still warns, as expected.

**Long share.** 188 of 612 candidates are long (31%), just under the "at least a third" target. By
pack:

| Pack | Long candidates |
|---|---|
| coping | 29% |
| core-verbs | 31% |
| connectors | 28% |
| shops-services | 32% |

In units 1–2, a long sentence with at most one unmet word is hard to write. Unit 1 knows about 20
words, and unit 2 adds only verb forms. In the final packs, 31% are long (169 of 550).

## Which gate rejected the most

**Known-plus-one rejected 14 of 16.** It bites only in the first two units, where the known words
are few. Examples (the unmet words in brackets):

- *Como se diz isto em português?* (isto, português). This is the most natural repair sentence, and
  it can't be written in unit 1.
- *Olá! Tudo bem?* (tudo, bem). *Desculpe, não falo bem.* (falo, bem).
- *Com licença, posso passar?* (posso, passar). *Não, não é isso.* (é, isso: unit 1 has no verbs yet).
- *Há muito tempo que não te vejo.* (muito, tempo). *Hoje fico em casa, não posso ir.* (hoje, casa).
- *Eles são de Lisboa, mas nós somos de cá.* (lisboa, mas, cá).
- *Pode trazer outra garrafa?* (trazer, outra): the only rejection in Shops and services.

The other two rejections:
- **Brazilian:** *Me desculpe, não percebi.* The sentence starts with a clitic; pt-PT says
  *Desculpe(-me)*. Rightly rejected.
- **Band:** *Não, obrigado.* Two words is a chunk, not a sentence. Rightly rejected.

Shape, dictionary, teaches and frame rejected nothing. Claude wrote within the dictionary and
checked each frame sentence by hand while writing. So these gates were a safety net here, not a
filter.

## Items added

- **Shops and services:** only the four frames the brief asks for: *Queria ___, se faz favor.*,
  *Tem ___?*, *Pode dar-me ___?* and *Era ___, se faz favor.* Every existing item could reach 3
  natural, passing sentences without help, so no extra noun or chunk was needed. All 75 existing
  items are unchanged, with the same `pt`, `en`, `kind` and `pos`.
- **Core packs:** as in the brief, with two rulings:
  - **haver** has only the form *há* ("there is, there are"). Its personal forms (*hei, hás,
    havemos, hão*) exist only in *haver de* and would mislead an A1 learner as "present tense".
  - **o que** is a chunk, not a word. The validator reads a word "o que" as the article *o* plus
    the word *que*, which is an error. The frame is *Como se diz ___?* (no chunk), and *se faz
    favor* is not repeated.
- **Glosses changed after pruning:** "·" became "," in item glosses, because Listen's
  type-the-meaning matcher splits senses on commas only. With "·", *sorry · excuse me* would make
  a learner type both. Also:
  - *ficar* is "to stay (or: to be located)".
  - *haver* is "there is, there are (há)".
  - *qual* is "which (what, in qual é…?)". As "which, what", it shared a sense with *o que*.

## What the gates let through that I think is wrong

1. **Known-plus-one treats every form of a known verb as known.** All tenses count, not just the
   present forms taught. So these passed as having no unmet words:
   - *O que é que ela disse?*
   - *Se puder, venha mais tarde.*
   - *Quando ele vier, vou com ele.*
   - *Fique com o troco.*
   - *Como foi a viagem?* and *o prato ainda não veio*.

   For an A1 learner, *puder*, *vier* and *venha* are new words. The design says "verb: lemma plus
   the forms taught so far". The gate should count only a verb's listed `forms` (plus the
   infinitive) as known, or treat other tenses as the one allowed new word. I kept a few of these
   at first because each is a common fixed chunk (*se puder*, *fique com o troco*). Fix round 1
   (ruling P13) removed them all from the core units. The gate itself is unchanged, so the next
   unit can make the same slip.
2. **In a scenario, known-plus-one barely filters (1 of 304 rejected).** A scenario counts every
   core item and all 79 of its own items as known. So any mix of restaurant, butcher and travel
   words passes, even in a sentence that throws five topic nouns at the learner. The gate checks
   that a word was *met somewhere in the pack*, not that it was met *before this sentence*. Within
   a scenario there is no order.
3. **No grammar agreement check.** The gates check tokens, not agreement. *Queria o mesa* or
   *as costeleta* would pass (every token is a known form). Claude checked article, noun and
   adjective agreement by hand. The validator can't catch a slip.
4. **No naturalness or translation check.** For example, *Como se diz obrigado em inglês?* passed
   every gate, but a learner would never ask it. The natural sentence, *Como se diz "bill" em
   português?*, can't be written at all: the dictionary gate rejects any English word. Claude
   kept one *… em inglês?* sentence (a neighbour asking) and dropped three. The English `en` lines
   are not checked at all. The design's "separate model reviews naturalness and back-translates"
   step is Task 6.
5. **Sentence ids can clash across packs, and the validator doesn't check.** Connectors had *Há um
   problema?* and core-verbs had *Há um problema.* Both slug to `s-ha-um-problema`. The validator
   passed both. The app loader threw at start-up, and every screen suite failed. I dropped the
   connectors one. The validator should reject two sentences whose folded slugs are equal, across
   all packs in the run.
6. **`teaches` isn't checked against the sentence for non-frames.** A sentence can claim to teach
   *o bilhete* without the word in it. A heuristic check over the final packs found no such case,
   but the gate doesn't enforce it.
7. **Chunk tokens become known words.** The chunk *queria um café* makes *café* a known word, so
   *Vai ao café?* counts as having no unmet word. Likewise:
   - *a que horas parte o comboio?* makes *horas* known.
   - *um bilhete para Lisboa* makes *Lisboa* known.

   That's as designed, and mostly harmless, but it is looser than "met as a word".

## App-side effects found while shipping the pilot

The pilot exposed four places where the app's practice logic had never met these item kinds.

- **Listen** (type the meaning):
  - Items whose whole meaning is a stopword (*e* "and", *ou* "or", *se faz favor* "please") could
    never be answered correctly.
  - *como* ("how") accepts "how much" and "how many". This comes from the matcher's coverage rule,
    which allows extra typed words. It is a known false positive, tracked in beads issue
    dizla-19w, and the test allow-list says so.
- **Speak** (candidates):
  - For *ter* and *vir*, the verb variant list lost a slot: *têm* and *vem* fold to the same text
    as *tem* and *vêm*.
  - *obrigado* and *obrigada* share the meaning "thank you", so saying one for the other is
    accepted (Ruling 48).

The task report covers the fixes and the test changes.
