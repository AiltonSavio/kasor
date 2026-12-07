---
status: accepted
---

# Pack Split asks balanced questions, priced from the pack's stock, with "How rare is it?" on every pack

Amends ADR 0006.

**Amended 2026-12-07 by Ailton: "How rare is it?" is not offered for now; the old grade question is asked instead.** Devnet's Cards mostly have no population, so rarity balanced on only 4 of the 37 devnet packs. Rarity stays built and decided (a split opened on it is still decided by its cuts), and offering it again is one line: put `"rarity"` back in `QUESTIONS` (`open.ts`). Offered now: "Single or dual type?" and "What grade?". Decided by Ailton on 2026-12-06: the value questions (tier, "beat the pack") felt like a bet on price, and the old questions' chances were far apart (Grade 22 to 89 points between its likeliest and least likely Answer). The rule is "balanced": 2 to 4 Answers, chances as equal as the pack's stock allows, broad natural groups.

## Walk-through

On `eipokemon_50` ($50), Ana, Ben, Carla and Dan open a split on "How rare is it?". The server has cut this pack's population at 300, 2,000 and 7,500 graded copies. Ana takes Common (7,500 copies or more) for $10.59, Ben Uncommon (2,000 to 7,499) for $12.18, Carla Scarce (300 to 1,999) for $14.10, Dan Rare (under 300, or no count) for $13.13. Their chances are 24, 27, 25 and 24%, and the prices add up to $50.00. The pack opens on a PSA 10 Pikachu. When the server confirms the Card, it reads Collector Crypt's record of it (`GET <marketApi>/cards/publicNft/<mint>`): 11,760 copies at its grade. Ana gets the Card. The count is kept in the split's outcome, so anyone can check it.

## The questions

| Question | Answers | Offered where | Decided by |
|---|---|---|---|
| How rare is it? | Common / Uncommon / Scarce / Rare, cut per pack | every pack whose cuts come within 10 points | `population.gradePopulation` in Collector Crypt's record of the Card when it is confirmed; no count is Rare |
| Single or dual type? | Single type / Dual type | where the two are within 10 points (the Pokémon packs) | the Card's first species' types in PokéAPI's tables (`pokemonTypes.json`); a trainer, an item or another game counts as single |
| What grade? | as in ADR 0006 | where its pulls price it | as in ADR 0006 |

Gen 1, value tier and "beat the pack" are no longer offered. Splits that opened on them are still decided under the rules they were signed with (`DECIDES_RULES`). The rules are published as `pack-split-answers-v4`.

## Why each part

- **The cuts are chosen per pack, from one fixed list, and saved in the split's hash.** The cuts can only be round numbers (1, 2, 3, ... 7,500, 10,000, 20,000). The server tries every choice of 3 cuts and keeps the one whose seats have the closest chances. If those are more than 10 points apart, it tries 2 cuts, then 1; if even that fails, the pack gets no rarity question. The cuts go into the question hash written on chain (`...|cuts=300,2000,7500`) and into the split's record, so a split keeps its bands when the stock changes, and a record cannot be given other bands later.
- **Priced from the pack's stock, not its pulls.** Collector Crypt's feed publishes no pulls for its partner packs, but every pack lists its whole stock. When the server reads that stock (`readPackStock`, the same reading as the tier question in ADR 0006), it now also counts each tier's Cards and their insured value per population band and per single or dual type. A seat's chance is the sum over tiers of the tier's stated odds times the share of that tier's Cards in the seat. Its price is the same sum over insured value, scaled to the pack price. A reading taken before these counts existed, or one that no longer describes the pack (the ADR 0006 tolerances), prices nothing and is read again.
- **Population is the default because it balances everywhere.** Over the 33 packs in the app (mainnet stock, research of 2026-12-06), four seats come within 10 points on 32 packs; the last pack falls back to three seats. Every pack carries the field: 76 to 99.6% of each pack's chance has a count, and Cards without one are counted in Rare.

## Consequences

- **Devnet's stock mostly has no population**, so on devnet the rarity question is offered only where the bands still balance with most Cards in Rare. Mainnet's stock carries a count for 92 to 99% of each franchise's chance.
- The listing's `gradePopulation` prices the question, and the Card's record decides it. On devnet the two can differ (one Card: 8 in the listing, 6 in its record). The published rule is the record's figure at the moment the Card is confirmed.
- No program change: rarity and type are server-decided questions (`question_kind` 0), as Grade and Gen 1 were.
