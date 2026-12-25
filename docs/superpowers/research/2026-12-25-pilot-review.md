# Pilot review: independent pt-PT check (2026-12-25)

Build step 1, Task 6: the design's "second model" language gate. The reviewer did not write the
pilot. It read every sentence, dialogue line, English gloss and item gloss in:
- `app-content/core/coping.json`
- `app-content/core/core-verbs.json`
- `app-content/core/connectors.json`
- `app-content/scenarios/shops-services.json`

## Verdict

**Good. Most of it can ship as is.** The Portuguese is European throughout:
- no gerunds, no *você*, no proclisis in plain main clauses;
- no Brazilian vocabulary or spelling (*comboio, autocarro, pequeno-almoço, casa de banho,
  ementa, talho, paragem, apanhar, está a 9 euros o quilo, quem é o último?, pronto, já está*);
- the register is right: shop staff say *o senhor / a senhora* and *o que deseja?*, and friends
  use *tu*.

Agreement, articles and contractions are clean: *quantas* agrees with *costeletas*, *às fatias*
and *de Inglaterra* have no stray article. No personal names appear.

The faults are small and fall into four kinds:
1. A few word orders a native wouldn't choose (*mas não hoje* for *mas hoje não*).
2. Sentences stacked or assembled to hit item counts (*Olá, com licença. Bom dia!*).
3. One sentence that needs an untaught tense (*Quando ele vem, eu vou com ele.*, the
   controller's own P13 example, still in the pack).
4. Some English glosses that are slightly off: *já vem* glossed "coming now", and an English
   politer than the Portuguese.

Two `teaches` lists claim items the sentence doesn't really practise.

I found nothing that would teach a learner wrong Portuguese.

## Counts

| | Count |
|---|---|
| Sentences reviewed | 550 |
| Dialogue lines reviewed | 24 (3 dialogues) |
| Item glosses reviewed | 128 |
| Sentences changed (pt, en or teaches) | 16 |
| Sentences dropped | 4 |
| Sentences added | 1 (to keep *a conta, por favor* at 3 after a drop) |
| Sentences kept as is | 530 |
| Dialogue lines changed | 1 |
| Items changed | 0 (no item `pt` was wrong) |

Final sentence counts: coping 42, core-verbs 109, connectors 106, shops-services 290 (547 in all).

## Problems and fixes

| Pack | Original | Issue | Fix |
|---|---|---|---|
| coping | *Olá, com licença. Bom dia!* | Unnatural order: a greeting, then *com licença*, then a second greeting. | Dropped. |
| coping | *Com licença, boa tarde. Desculpe, não percebi, pode repetir?* | Two conversational turns stacked into one utterance: you say *com licença* on entering, and *não percebi* only after you've been spoken to. | Dropped. |
| core-verbs | *Desculpe, pode dizer mais devagar, se faz favor?* | *dizer mais devagar* with no object is off. A native says *falar mais devagar* or *dizer isso mais devagar*. | *Desculpe, pode dizer isso mais devagar, se faz favor?* / "Sorry, can you say that more slowly, please?" |
| core-verbs | *O que é que o senhor quer?* = "What would you like, sir?" | The English is politer than the Portuguese, which is plain "what do you want". | en → "What do you want, sir?" |
| core-verbs | *Eles dizem que vem amanhã.* | The subject of *vem* is unrecoverable, but the English says "he". | *Eles dizem que ele vem amanhã.* |
| core-verbs | *Não vejo bem, pode dizer-me o que diz?* | *dizer-me o que diz* repeats the verb awkwardly and needs *aqui*. *aqui* would be a second unmet word, so it fails known-plus-one. | *Não vejo bem, pode dizer-me o que é?* / "…can you tell me what it is?" |
| connectors | *Sim, mas não hoje.* | pt-PT puts the adverb first in this ellipsis. | *Sim, mas hoje não.* |
| connectors | *Tenho de ir, mas venho mais tarde.* = "…I'll come back later" | *venho* is "come", not "come back" (*volto*). | en → "I have to go, but I'll come by later." |
| connectors | *Venho porque preciso de ajuda.* = "I'm coming because…" | The *venho* of a visit's purpose means "I've come (here) because". | en → "I've come because I need help." |
| connectors | *Ele já vem.* = "He's coming right now." | *já vem* means "he'll be here shortly". | en → "He'll be here in a moment." |
| connectors | *Quando ele vem, eu vou com ele.* | Needs the future subjunctive (*vier*). Ruling P13 bars it from unit 3, and a present rewrite isn't natural. | Dropped. |
| connectors | *Há quanto tempo?* teaches *Há ___?* | This is temporal *há* ("how long ago"), not the frame "Is there ___?". | Removed the frame from `teaches` (keeps *quanto*, *haver*). |
| connectors | *Eu também quero ir, mas não posso hoje.* | Unnatural order, as above. | *…mas hoje não posso.* |
| connectors | *Ela vem e eu fico, então está bem.* | Doesn't hang together. "so that's fine" doesn't follow. | *Então ela vem e eu fico, está bem?* / "So she comes and I stay, OK?" |
| shops-services | *O empregado já vem.* = "The waiter's coming now." | Same *já vem* gloss problem. | en → "The waiter will be here in a moment." |
| shops-services | *Já comemos, obrigado. A conta, por favor.* | Past *comemos* in an odd reply ("we've eaten, thanks"). | Dropped. Replaced by *Não queremos mais nada, obrigado. A conta, por favor.* / "We don't want anything else, thank you. The bill, please." |
| shops-services | *Meio quilo chega.* teaches *chegar* | Here *chegar* means "to be enough". The item is "to arrive", so this would mis-teach the item. | Removed *chegar* from `teaches` (keeps *o quilo*). *chegar* still has 4 arrival sentences. |
| shops-services | *De carne picada? Queria meio quilo, por favor.* | Reads as half of an exchange. *De carne picada?* on its own is unnatural from the customer. | *Da carne picada, queria meio quilo, por favor.* / "Of the mince, I'd like half a kilo, please." |
| shops-services | *Se faz favor, onde posso apanhar o táxi para o aeroporto?* | It should be *um táxi*, as the English "a taxi" already has it. | *…apanhar um táxi para o aeroporto?* |
| shops-services | *O talhante pode cortar o lombo às fatias finas?* | *cortar às fatias* is idiomatic, but with an adjective it is *em fatias finas*. | *…em fatias finas?* |
| shops-services, dialogue train-1 | *Só ida, ou ida e volta?* / "One way, or return?" | Stray comma before *ou*. | *Só ida ou ida e volta?* / "One way or return?" |

## Dialogue back-translations

The reviewer translated each line back from the Portuguese alone, then compared it with the pack's
English.

**cafe-1, Ordering a coffee.** The customer is male (*obrigado*), which matches *o senhor*.

| Who | pt | Back-translation | Pack en | Match |
|---|---|---|---|---|
| A | Bom dia! O que vai ser? | Good morning! What'll it be? | Good morning! What will it be? | yes |
| B | Bom dia. Queria um café, se faz favor. | Good morning. I'd like a coffee, please. | same | yes |
| A | O senhor quer mais alguma coisa? | Do you want anything else, sir? | Would you like anything else, sir? | yes (natural English politeness) |
| B | Sim, uma água, se faz favor. | Yes, a water, please. | same | yes |
| A | Fresca? | Cold? | Chilled? | yes |
| B | Não, obrigado. Quanto é? | No, thanks. How much is it? | same | yes |
| A | São 2 euros. | That's 2 euros. | same | yes |
| B | Aqui tem. Obrigado, bom dia! | Here you are. Thanks, have a good day! | same | yes |

**butcher-1, At the butcher's.** The customer is female (*obrigada*), which matches *a senhora*.

| Who | pt | Back-translation | Pack en | Match |
|---|---|---|---|---|
| A | Boa tarde! A senhora diga. | Good afternoon! Go ahead, madam. | Good afternoon! What can I get you, madam? | yes (idiomatic equivalent) |
| B | Boa tarde. Queria meio quilo de carne picada, se faz favor. | Good afternoon. I'd like half a kilo of minced meat, please. | same | yes |
| A | De vaca ou de porco? | Beef or pork? | same | yes |
| B | De vaca. E tem costeletas de borrego? | Beef. And have you got lamb chops? | same | yes |
| A | Tenho, sim. Quantas quer? | Yes, I have. How many do you want? | Yes, I do. How many would you like? | yes |
| B | Quatro, se faz favor. | Four, please. | same | yes |
| A | Aqui tem. Mais alguma coisa? | Here you are. Anything else? | same | yes |
| B | Não, obrigada. É tudo. Quanto é? | No, thank you. That's all. How much is it? | same | yes |

**train-1, Buying a train ticket.** The customer is male, which matches *o senhor*.

| Who | pt | Back-translation | Pack en | Match |
|---|---|---|---|---|
| A | Bom dia. O senhor diga. | Good morning. Go ahead, sir. | Good morning. What can I do for you, sir? | yes |
| B | Bom dia. Um bilhete para Lisboa, se faz favor. | Good morning. A ticket for Lisbon, please. | same | yes |
| A | Só ida ou ida e volta? (fixed) | Single or return? | One way or return? | yes |
| B | Ida e volta. A que horas parte o comboio? | Return. What time does the train leave? | same | yes |
| A | Parte às 10 e meia. | It leaves at half past ten. | same | yes |
| B | Está bem. Quanto é? | OK. How much is it? | same | yes |
| A | São 12 euros, se faz favor. | That'll be 12 euros, please. | same | yes |
| B | Aqui tem. Obrigado! | Here you are. Thank you! | same | yes |

All three dialogues are natural, well-registered pt-PT service exchanges. butcher-1 ends on the
customer's *Quanto é?* with no answer. That's acceptable within the 8-line budget, but a 9th line
(*São 8 euros e 50.*) would round it off. Keep `nativeChecked: false` until someone checks them.

## For a native speaker's ear

These were kept, but a native should confirm them:
- **core-verbs** *Faz frio, não faz?*: grammatical, but in small talk *Está frio, não está?*
  is probably the more usual choice.
- **core-verbs** *Vemos o jogo?* for "Shall we watch the match?": colloquial and fine, but
  *Vamos ver o jogo?* may be more common.
- **coping** *Como se diz bom dia em inglês?*: natural only from a Portuguese neighbour asking
  the learners. The author kept it for that reason. In writing, the quoted words would
  normally take quotes (*«bom dia»*).
- **connectors** *Venho porque preciso de ajuda.*: acceptable. *Venho cá porque…* or
  *Vinha porque…* may sound more natural.
- **shops-services** *Temos reserva.*: colloquial. *Temos uma reserva* is the safer textbook
  form.
- **shops-services** *Mais alguma coisa? Não, obrigado.*: two speakers in one "sentence". It
  works as a mini-exchange, but TTS will read it in one voice.
- **connectors** *Já percebi, obrigada.*: kept on purpose. *percebi* is one of the taught chunks
  that ruling P13 allows in the core units (*não percebi* is a unit 1 item), and *já percebi* ("got
  it") is the natural set reply. A present-tense rewrite (*já percebo*) would be less idiomatic.
- **shops-services** *Da carne picada, queria meio quilo, por favor.* (the rewrite): natural
  when pointing at the counter, but check it.
- **coping** *Bom dia, se faz favor.* = "Good morning, excuse me (please).": the
  attention-getting use is right, but the bracketed English is clumsy.

## Notes outside the content (no change made)

- Verb `forms` glosses still use "·" (*I go · I'm going*), though the pilot report says item glosses
  moved to ",". If Listen ever matches on form glosses, the same split problem applies.
- The gates still don't catch two kinds of fault found above:
  - an item's sense in a sentence that isn't the sense it's taught for (*chegar* as "to be
    enough", temporal *há*);
  - natural word order.
