---
status: superseded
---

> Superseded on 2026-12-01 by ADR 0006: Ailton chose a round decided by the pull over a SOL round.

# A Pack Split's round is decided by Pyth's SOL/USD price, read by our program, with the strike set when the round starts

In a Pack Split two Players each pay half a pack and a call on SOL decides who rips it. Ana opens a split of a $25 pack and takes UP with $12.50. Ben joins with $12.50 on DOWN. The round starts when Ben joins: the program records SOL's price then, say $72.04, as the strike. Fifteen minutes later our observer key asks the program to decide. It reads the first SOL/USD price Pyth published at or after the round's end, say $72.31, so UP wins. The program then pays Collector Crypt for a pack requested for Ana (ticket 77). Our observer key only submits Pyth's price (see Consequences). Decided by Ailton on 2026-11-30, after comparing it with a pm-AMM market per round: pm-AMM has no oracle, so our key would write every result, and each round would cost a market's rent.

The price is Pyth's sponsored SOL/USD feed account `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE`, owned by Pyth's receiver program `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`. It is the same account on devnet and mainnet. Read on 2026-11-30, it held fully verified prices for feed `ef0d8b6f…` (SOL/USD), published about 30 to 40 seconds apart on both clusters. The program checks the account's owner, the feed id and that the verification is full. It takes a price only if it was published inside a short window: at or after the round's start (the strike) and at or after its end (the result), and not more than a few minutes later. If nobody decides inside the window, both halves come back 1:1.

## Considered options

- **A fresh Kasor pm-AMM market per round.** This would put the $PREDICT pm-AMM in the split, and spectators could trade the same question. Rejected for rounds: each market costs about 0.035 SOL to create (devnet, ticket 39), about a tenth of a $25 pack's value at today's SOL price, and that rent is never returned. Our key would decide every round.
- **A split on an existing Kasor market** (the Predictions list, tickets 39 and 45). It costs nothing per round and keeps pm-AMM. Rejected because equal halves are fair only near even odds. An existing market drifts from 50%, and an open split becomes a free option: a joiner takes the cheap side once the price has moved. Rounds would also last as long as the market, 12 to 48 hours.
- **The price from Coinbase, decided by our crank** (ticket 44's duels). Rejected: our key would decide every round, and nobody can check that on chain.

## Consequences

- Rounds can be short (minutes), and every round starts near even odds, so equal halves are fair.
- The result is always a price Pyth published, checked on chain. After the cross-lab review (ADR 0005), only Kasor's observer key may record the strike and the result, each the first sponsored update after its boundary, so a Player cannot time a favourable price. The chain cannot prove the observer saw no earlier eligible update: Kasor can choose or withhold an observation inside the window. That trust is accepted (Decision A, Ailton, 2026-11-30). Kasor has no stake in either side, and a Hermes key would remove the trust.
- The program depends on Pyth's PriceUpdateV2 layout and on the sponsored feed staying funded. If Pyth stops updating it, rounds refund rather than decide.
- The split has no pm-AMM market. Kasor's $PREDICT story stays with the Predictions venue (tickets 39 and 45). A spectator market on a split ("Will Ana win?") could come later.
- Only SOL at first. Another asset is another feed id in the Config.

## Open

- How long the decide window is (a few minutes), and the round lengths offered (for example 15 or 60 minutes). Decision 4 of ticket 77.
- Whether to use the price's confidence interval, for example to call a round a tie when the move is inside it.
