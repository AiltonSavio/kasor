# Glossary

One term per thing.

| Term | Meaning |
|---|---|
| Card | A Collector Crypt asset (Metaplex Core) that its gacha sent out. |
| Reveal | The screen right after a pack is opened, where the Player chooses what to do with the Card. |
| Buyback Window | The time after the gacha sent a Card during which Collector Crypt buys it back: 72 hours on mainnet, 30 days on devnet. Collector Crypt reports its end as `buybackExpiresAt`. |
| Buyback Price | The USDC Collector Crypt pays for a Card, a set share of its insured value. |
| Quote | Collector Crypt's signed offer to buy one Card from one named seller at one price. It lives 600 seconds. |
| Player | The person who deposits a Card. |
| Custody | The program-owned address that holds one deposited Card and receives its sale money. One per Card. |
| Pool | The USDC the program lends. Ours, for the hackathon. |
| Loan | The record for one deposited Card: who owns it, what was drawn, and the exit terms. |
| Deposit | Move a Card into Custody. Nothing is owed yet. |
| Draw | Borrow USDC from the Pool against a deposited Card. Once per Loan. |
| Reclaim | Pay back what is owed, if anything, and get the Card back. |
| Settle | Sell the Card to Collector Crypt, repay the Pool and pay the Player the rest. |
| Deadline | The moment after which anyone may Settle a Loan. It is the end of the Buyback Window minus a buffer, or the Longest Loan after the Draw, whichever comes first. |
| Floor | The lowest sale price at which a stranger may Settle. It is the Buyback Price in the Quote used for the Draw. |
| Venue | The perps exchange where the Player's Position lives. Jupiter Perps on mainnet. |
| Position | The Player's perp position at the Venue, in the Player's own wallet. |
| Attestor | Our service key that co-signs a Draw to state when the Card's Buyback Window ends. |
| Settle Bot | Our service that calls Settle at each Deadline. |
| Grace Period | The seven days after a Loan's Buyback Window ends (and never fewer than ten days from the Draw) in which only the Player can take the Card back. |
| Default Sale | The sale of a Card whose Loan was not repaid or settled, open to anyone once the Grace Period is over. The buyer pays the Sale Price; the Pool gets the debt and the Player everything above it. |
| Sale Price | What a buyer pays in a Default Sale: four times the Floor, then halved every two days, never below the debt. Each halving is an integer shift (an odd amount loses its half unit) and between two halvings the price falls in a straight line with the decrease rounded down. |
| Receipt account | The Custody's own USDC account, where `cc_buyback` pays a Settle and which the same instruction sweeps and closes. USDC sent there from outside a Settle reduces no debt and goes to the Player of whichever Loan next sweeps it. |
