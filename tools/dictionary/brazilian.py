"""Brazilian vocabulary the dictionary build can't detect from Wiktionary tags.

One source of truth for:
- validate_packs.py, which reports a BRAZILIAN key in a pack and suggests the
  pt-PT word;
- build.py, which drops the BRAZILIAN_LEMMAS from dictionary.db.

Wiktionary tags many Brazilian senses (`Brazil`), and build.py drops those.
What it can't see are untagged vocabulary differences (xícara, sorvete,
pedágio): those are only caught when listed here. That is a known limit.
"""

# Brazilian choice -> pt-PT word to use. Each key is a real word (or phrase)
# that a Brazil-trained writer might reach for, which the dictionary can't
# reject: either it is also pt-PT with another meaning (banheiro = lifeguard,
# trem = set/kit), or it is built from pt-PT words (café da manhã).
BRAZILIAN = {
    "trem": "comboio",
    "time": "equipa",
    "banheiro": "casa de banho",
    "café da manhã": "pequeno-almoço",
    "goleiro": "guarda-redes",
    "gol": "golo",
    "garçom": "empregado (de mesa)",
    "cardápio": "ementa",
    "açougue": "talho",
    "açougueiro": "talhante",
    "ônibus": "autocarro",
    "suco": "sumo",
    "geladeira": "frigorífico",
    "ponto de ônibus": "paragem",
    "torcedor": "adepto",
    "pênalti": "penálti",
    "contato": "contacto",
    "recepção": "receção",
    "xícara": "chávena",
    "sorvete": "gelado",
    "carne moída": "carne picada",
    "filé": "bife do lombo / filete",
    "bonde": "elétrico",
    "aeromoça": "hospedeira",
}
# Keys of BRAZILIAN that stay in dictionary.db: their Brazilian sense is
# Brazil-tagged in Wiktionary (so already dropped), and what remains is a
# pt-PT meaning (banheiro = lifeguard, suco = gland secretion, açougue =
# slaughterhouse, geladeira = ice-cream maker). Not trem (its untagged
# "train"/"thingy" senses are Brazilian) nor torcedor (only a historical
# "garrote" would remain).
PT_PT_HOMONYMS = frozenset({"banheiro", "suco", "açougue", "geladeira"})

# Lemmas build.py drops: the Brazilian choices above, minus the pt-PT
# homonyms, plus Brazilian words no pack is likely to reach for.
BRAZILIAN_LEMMAS = frozenset(BRAZILIAN) - PT_PT_HOMONYMS | {"pedágio"}
