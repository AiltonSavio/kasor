---
status: accepted
---

# A Pack Split is decided by the Card it pulls: one Player per answer, at prices the app sets from the pack's odds, stock and pull history

Supersedes ADR 0003 (Pyth decides a SOL round) and ADR 0004 (the winner signs the pack payment). Decided by Ailton on 2026-12-01:
- the round is decided by the pull, not by SOL;
- a split can have more than two Players, one per answer;
- the app sets the prices, because people price badly;
- the first questions are value tier, "beat the pack", Grade and Gen 1.

Amended by ADR 0013 (2026-12-06, 2026-12-07): "Single or dual type?" and Grade are offered, and "How rare is it?" is built but not offered for now; Gen 1, value tier and "beat the pack" are not offered, though splits opened on them are still decided.

A round decided by a market needs either an oracle we must trust on timing or a pm-AMM market per round, at about 0.035 SOL of permanent rent each, which Ailton cannot carry now. He accepted that a bet on a random draw fits a "prediction market" hackathon less well.

## Walk-through

1. Ana opens a split on the $25 Pokémon machine with the question "Which tier will the Card be?". The app shows each answer's price, worked out from that machine's stated odds and the Cards it holds (see "The value tier question" below; the other questions use its last 1,000 mainnet pulls): Common $13.00, Uncommon $7.50, Rare $2.75, Epic $1.75. They add up to $25.
2. Ana takes Common and pays $13. Ben takes Uncommon ($7.50), Carla takes Rare ($2.75) and Dan takes Epic ($1.75). Every answer is taken.
3. Kasor's server asks Collector Crypt for a $25 pack from that machine, for the split's escrow address. The program pays for it only when Collector Crypt's signed pack transaction names the escrow as payer and Kasor's server confirms the machine and that the reservation is fresh.
4. The Card lands in the escrow: an Uncommon PSA 10 Pikachu, insured $42.
5. Kasor's server confirms which Card the pack delivered and which answer it makes true. For a value question the program also checks Collector Crypt's signed Quote against the machine's buyback rate.
6. The program sends the Pikachu to Ben.
7. If an answer is still empty when the join window closes, each Player takes their own stake back and no pack is bought.

## The first questions

| Question | Answers | Decided by |
|---|---|---|
| Value tier | Common / Uncommon / Rare / Epic | Insured Value against the machine's `tierRanges`; checked on chain against the Quote |
| Beat the pack | worth at least the pack price: yes / no | the same, against the pack price |
| Grade | PSA 10 / PSA 9 / PSA 8 or lower / not PSA | the grade's last number when the grader is PSA (8.5 and "Authentic" are 8 or lower), confirmed by our server |
| Gen 1 | Gen 1 Pokémon / anything else | the first species in the Card name, read against PokéAPI's species list; a Mega or regional form counts as its species, and a trainer is "anything else", including an item named after a Pokémon (the species followed by "Doll", "Bag" or "Phone": Clefairy Doll, Eevee Bag, Rotom Phone) |

The rules are published as `pack-split-answers-v3` (`apps/web/src/server/packSplit/answers.ts`; v2 added the item rule after the server's review, before any split was decided on v1 outside devnet tests). The Pokémon's name is the "Card Name" trait; a Card without it (devnet Cards carry none) is read by its full metadata name (`json_name`), where the Pokémon comes before the set. v3 (2026-12-01) also reads a plain name with no year and number ("Mega Dragonite EX", a newer Card), up to any grader in it: devnet split 17 waited on such a Card under v2. v3 reads every Card v2 read the same way, so it decides splits signed under v2 too (`DECIDES_RULES`). A question whose traits are missing from Collector Crypt's answer is not decided: the server waits, and the split is reimbursed if they never come. Two changes from the first draft, both made while pricing real pulls on 2026-12-01:

- **Gen 1 has two answers, not three.** The pack is bought only when every answer is taken, and "not a Pokémon" almost never comes out of a Pokémon machine, so nobody would take it and the split would never fill.
- **A question is offered on a machine only when each answer came out at least 3 times in its recent pulls**, for the same reason. Each answer also costs at least 1% of the pot.
- **A split opens only on a machine whose pulls are at least 98% Cards a split can hand over** (amended by ADR 0011, 2026-12-04; it was 98% Core assets). A split hands over a Core asset, a pNFT and a Legacy NFT; the share is the checked-in verdict that counts Core and pNFT Cards (`splitHandoverShare`), which counts a Legacy NFT against it, so it is never over-counted. A compressed NFT is never confirmed: its Players are reimbursed from Kasor's pool and the Card stays in the split, so a machine where one was seen stays shut (`eipokemon_250` and `onepiece_250` on devnet).

- **The value tier question is priced from what the pack states, not from pulls (2026-12-04).** Collector Crypt's feed publishes no pulls for its partner packs (the `ei...` codes, 30 of the 33 packs on devnet), so the 3-pulls rule hid Pack Split on almost every pack. A pack states each tier's odds and lists its whole stock, and within a tier the Card is a uniform pick, so a tier's price is its stated odds times the average insured value of the Cards the pack holds in it, scaled to the pack price. The stock averages are read by `apps/web/scripts/read-pack-stock.ts` into `apps/web/src/server/packSplit/pack-stock.json`, so anyone can check a split's prices against the repository. Collector Crypt's own expected value for a pack (`ev`) equals those odds times those averages (devnet `eionepiece_25`, 2026-12-04: $25.05 against a stated $25.06), which gives the check. A pack offers no tier question until its stock is read again once its stated expected value has moved more than 2% from the recorded stock, once any tier holds 5% more or fewer Cards than recorded (the expected value alone would let a small tier's average move far), or once a tier's range starts elsewhere (those edges decide the split). The server then reads that pack's stock again itself, by the same reading the script takes, and serves the new one; it raises an alert only when the reading cannot be taken (amended 2026-12-04: a recorded reading went stale within hours on a pack that sells, and the hosted run of 2026-12-04 found Pack Split missing from devnet's `eipokemon_25` for that reason; the alert alone waited for a person and a deploy). The reading in use is kept beside the server's split records and published by `GET /api/split/prices` (`stock`), so a split's prices can still be checked by anyone; the repository's file is where the server starts from. A pull feed that is down leaves the tier question offered. Grade, Gen 1 and "beat the pack" keep the pulls rule, since no pack states them. The gates that are not about prices stay: the 98% handover share above and the program's largest pot.

Research and odds are in the vault note "Research/Pack Split question options.md" (2026-12-01). Rookie, autograph, team and position questions are out: those fields are missing or unreliable.

## Why each part

- **One Player per answer, with every answer taken.** The prize is one Card, so exactly one Player can win, and only when every answer is held does a Player always win. A two-answer question is 1v1, a four-answer one has four Players.
- **The app sets the prices from mainnet pull history.** Collector Crypt's public pull feed gives 1,000 recent pulls per machine with full Card data. Pulled tiers match the published odds, and within a tier the Card is a uniform pick (its fairness docs). Each answer's price is its chance times the average value of Cards that make it true, scaled so the answers add up to the pack price. Kasor's server signs the price list when a split opens, so the program can check that each answer's price is the app's. Kasor takes no side, so a slightly wrong price moves value between Players, never to or from Kasor.
- **Kasor's server confirms three facts that the chain cannot prove:**
  1. which machine and which fresh reservation the pack was;
  2. which Card it delivered;
  3. for derived questions, which answer that Card makes true.

  These are the facts it already checks for every paid pack (ADR 0002), and anyone can check them afterwards against Collector Crypt's feed and the chain. It cannot move money anywhere but to Collector Crypt's treasury for a pack the escrow requested, and the Card can only go to the holder of the confirmed answer. For value questions, Collector Crypt's signed Quote is checked as well.

## Considered options

- **Ana prices, Ben picks (cut and choose).** Rejected by Ailton: people price badly.
- **Questions on SOL or on collector markets.** Rejected for cost or trust (ADR 0003, and the 2026-12-01 discussion on ticket 77).
- **Rookie, autograph, team or position questions.** Rejected: no field holds them, or the field is unreliable (the Autographed flag misses most autographs on one baseball machine).

## Consequences

- Per game: transaction fees and temporary rent, returned when the split closes.
- We trust Kasor's server for the machine, the delivered Card and derived answers until Collector Crypt signs those facts itself. Players can check each one.
- Pricing needs a recent pull history per machine from Collector Crypt's public feed, refreshed regularly.
- We depend on Collector Crypt keeping behaviour its docs do not state: packs for program addresses, payment from another transaction, and Quotes at each machine's buyback rate. Ticket 77 asks it to confirm these.
- It is a bet on a random draw with published odds, with stronger gambling optics than a market forecast. Ailton accepted this for the app.
