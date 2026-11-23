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
| Grace Period | The seven days after a Loan's Buyback Window ends (and never fewer than ten days from the Draw) in which the Player can still take the Card back or settle; after it anyone may forfeit the Loan. |
| Forfeiture | What happens to a Card whose Loan was not repaid or settled once the Grace Period is over: anyone may call `forfeit`, the Card goes to the Treasury, the debt is cleared and the Player receives nothing above it. The Pool's principal stays counted against the cap as forfeited principal until the admin pays it back. |
| Treasury | The one wallet named in the Config that receives every forfeited Card, never the caller. |
| Receipt account | The Custody's own USDC account, where `cc_buyback` pays a Settle and which the same instruction sweeps and closes. USDC sent there from outside a Settle reduces no debt and goes to the Player of whichever Loan next sweeps it. |
