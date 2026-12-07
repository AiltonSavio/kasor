---
status: accepted
---

# Pack Split asks fandom questions priced from the pack's stock, with "How rare is it?" on every pack

Amends ADR 0006. Decided by Ailton on 2026-12-06 and 2026-12-07. The value questions (tier, "beat the pack") felt like a bet on price. The new set is about the Card's world, and each pack type gets its own questions. An uneven question is still offered ("it's not a big deal"); where the Answers are cut per pack, the cuts are chosen to be as even as the stock allows.

## Walk-through

On `eipokemon_50` ($50), Ana, Ben, Carla and Dan open a split on "How rare is it?". From the pack's stock, the server has cut its population at 300, 2,000 and 7,500 graded copies:

- Ana takes Common (7,500 copies or more) for $10.73.
- Ben takes Uncommon (2,000 to 7,499) for $12.22.
- Carla takes Scarce (300 to 1,999) for $13.58.
- Dan takes Rare (under 300, or no count) for $13.47.

Their chances are 24, 27, 25 and 24%, and the prices add up to $50.00. The pack opens on a PSA 10 Pikachu. When the server confirms the Card, it reads Collector Crypt's record of it (`GET <marketApi>/cards/publicNft/<mint>`): 11,760 copies at its grade. Ana gets the Card, and the count is kept in the split's outcome.

On the same pack, a split on "Which region?" pays Kanto, Johto to Sinnoh or Unova to Paldea. The answer comes from the Pikachu's species: Kanto.

## The questions

| Pack type (by the pack's code) | Question | Answers | Decided by |
|---|---|---|---|
| Every pack | How rare is it? | Common / Uncommon / Scarce / Rare, cut per pack | the Card's graded population when it is confirmed; no count is Rare |
| Pokémon | Single or dual type? | Single type / Dual type | the first species' types in PokéAPI's tables (`pokemonTypes.json`) |
| Pokémon | Which region? | Kanto / Johto to Sinnoh / Unova to Paldea | the species' generation (1 / 2 to 4 / 5 to 9) |
| Pokémon | Which type family? | Fire and Fighting / Water and Sky / Grass and Bug / Mystic | the species' first type |
| One Piece | Straw Hat or not? | Straw Hat / Not a Straw Hat | the character's name against the ten crew members (Wikidata P463) |
| Riftbound | What role is the champion? | Frontline / Damage / Casters | the champion before " - " and its first League tag (Riot's Data Dragon, `riftboundChampions.json`) |
| Baseball, basketball, American football | Which era is it from? | 2 to 4 year bands, cut per pack | the Card's year |

A Card with no species, crew member or champion has a fixed home. In Pokémon packs, a trainer or a Card from another game counts as single type, Johto to Sinnoh, and Grass and Bug. In One Piece packs, a DON!! or event card counts as Not a Straw Hat. In Riftbound packs, a rune, spell or battlefield counts with the Casters. The table is `STOCK_QUESTIONS` in `apps/web/src/server/packSplit/questions.ts`, and the rules are published as `pack-split-answers-v4`.

Grade, Gen 1, value tier and "beat the pack" are no longer offered. Splits opened on them are still decided under the rules they were signed with (`DECIDES_RULES`).

## Why each part

- **Priced from the pack's stock, not its pulls.** Collector Crypt's feed publishes no pulls for its partner packs, but every pack lists its whole stock. The stock reading (`readPackStock`) counts each tier's Cards and their insured value by every fact a question asks about (`factKeys`). An Answer's chance is the sum over tiers of the tier's stated odds times its share of Cards making the Answer true. Its price is the same sum over insured value, scaled to the pack price. A reading taken before these counts existed, or one that no longer describes the pack (the ADR 0006 tolerances), prices nothing and is read again.
- **Cut questions choose their cuts per pack, and the split's hash keeps them.** Rarity cuts come from one fixed list of round numbers (1, 2, 3, ... 7,500, 10,000, 20,000); era cuts come from the years the pack holds. The server tries 3 cuts, then 2, then 1, every Answer with some chance. It takes the first count whose most even cuts are within 10 points; when none is, it takes the most even of any count. The cuts go into the question hash written on chain (`...|cuts=300,2000,7500`) and into the split's record. So an open split keeps its bands, and a record cannot be given other bands later.
- **An Answer is checked by its label when the Player opens.** If a reread moves the cuts between the price list and the open, the open is refused and the Player chooses again.
- **A question is asked by the pack's code.** Devnet's two $25 Pokémon packs show as Mixed because a third of their Cards are One Piece. They still get the Pokémon questions, with those Cards in the trainer seats.

## Consequences

- Devnet's Cards mostly have no population (36 to 97% of a pack's chance). On devnet, "How rare is it?" is often two lopsided Answers ("Common: 1+ copies" against "Rare: no count"). Mainnet's stock carries a count for 92 to 99% of each franchise's chance.
- The listing's `gradePopulation` prices rarity, and the Card's record decides it. On devnet the two can differ (one Card: 8 in the listing, 6 in its record). The published rule is the record's figure at the moment the Card is confirmed.
- No program change: every new question is server-decided (`question_kind` 0), as Grade and Gen 1 were.
