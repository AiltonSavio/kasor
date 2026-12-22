---
status: accepted
---

# A game's Card is sold through a checkout opened when it is delivered

A Card remembers its token, and sells for it, through the token checkout its Pack was bought in (ADR 0016). A Mystery Pack Room or a Pack Battle buys its Packs itself, so its Cards had no checkout: they carried Kasor's ribbon and sold for USDC alone. The room server now opens a checkout for each Card it delivers, and there is still one way to sell a Card.

## Walk-through

1. Ana plays a Mystery Pack Room for Bonk. Her browser makes a secret when she pays her Entry, and sends its hash beside the signed payment.
2. The room gives her a Card worth $74. Once the network shows it delivered and in her wallet, the server writes a checkout for Bonk and her wallet, already kept.
3. The Card's page, its ribbon and Your Cards read that checkout and name Bonk. Ana is offered Sell for Bonk and Sell for USDC. Ben sees the same Card with the same ribbon, and no sale.
4. On another device Ana signs a message once to sell, as for any checkout opened elsewhere.

In a Pack Battle both Cards are delivered to the winner, so both take the winner's token.

## Rules

- **The checkout opens kept.** A kept token checkout can still be sold, is not listed as unfinished and offers no Keep.
- **It holds the pull as `room:<room>:<Slot>:<Seat>:<Card>`** where another checkout holds a Purchase. The Pack is read from the room's record, without its price: the Player paid an Entry. The Card is the one the program delivered; the Vault's answer, which can be lost, only names it.
- **It names the token only while the Seat's own wallet holds the Card.** A Player may have a held Card sent to another wallet, which this checkout could not sell for.
- **The newest pull decides a Card's token,** by when its delivery landed on chain, whether a room or a Pack bought alone gave it.
- **It adds to no count.** It pays no fee, and is left out of the tokens' Pack counts: the Leaderboard counts the game.
- **A Seat played for SOL or USDC gets a checkout that names no token,** so its Card sells for USDC. A checkout does not sell into SOL, and USDC needs no swap. It is still written, because it is the newest pull: a Card won for Bonk, sold back and won again for USDC must not say Bonk.

## A Pack Split's Card

The rules above hold for a Pack Split, whose runner keeps its own records:

- **It is opened for the holder of the true Answer,** and for the token of the page the Split was opened from, whatever each Player paid with. A Split opened from no page gets a checkout that names no token.
- **The pull is `split:<Split>:<Card>`.** The Pack, the rarity and the insured value come from the Split's stored outcome, as far as it has them. An outcome read back from the chain has no rarity.
- **The handover is dated by its own transaction.** When none on file landed, as for an outcome read back from the chain, the Split account's last transaction dates it: the runner closes a Split right after the handover, so the two are seconds apart.
- **The wallet signs a message once to sell,** on any device. Taking a Seat sends no secret.

## Costs

- The checkout file and the room's record must be on the same server, as they are.
- A release from before this one reads these checkouts as unreadable. Their Cards then sell for USDC, as they did.
- A server that no longer runs Pack Splits cannot read their checkouts. Those Cards then sell for USDC alone.
