# 0019. Partner payouts are signed by the operator and recorded from the chain

## Context

A token page's owner is owed a share of the Pack Fee (ADR 0018). Collector Crypt pays Kasor that fee later, in lump
sums, to one wallet, so no program can split it as it arrives; and a program cannot be shown that a Pack was bought,
since the purchase is Collector Crypt's own signed transaction. Paying partners therefore stays Kasor's act. What can
be taken away from Kasor's server is the money, the choice of what to pay, and the last word on what was paid.

Ana buys a $25 Pack from Ben's FROG page and sells its Card: the record owes Ben $0.25. On payout day the operator
opens the operator board on their own machine, which reads the record, checks Ana's payment and sale on chain, and
builds one transaction that pays Ben $0.25 with the memo `kasor:payout`. The operator signs it in their own wallet. The
server then reads that transaction from the chain and records Ben as paid $0.25.

## Decision

**The server holds no payout key and sends nothing.** The operator signs each payout in their own wallet, from the
operator board (`scripts/operator-board.ts`), which runs on the operator's machine, listens on that machine only and
holds no key either. The operator may put it behind their private network's HTTPS proxy to reach it from their
phone; it answers that one address and its own, and a payout still needs the operator's signature.

**A payout is a finalized transaction with the memo `kasor:payout`** in which one signing wallet's USDC fell and every
other change is a rise, together exactly what that wallet paid. The server records what each wallet received from its
own read of the chain (`POST /api/internal/checkout-payouts { signature }`, with the record's key); it takes no amount
from the request, and a payout reported twice is recorded once. What a wallet is still owed is everything the record
owes it less everything recorded as paid to it.

**The board checks before it pays.** Each row it would pay is checked against the chain through the board's own RPC:
the buyer signed a payment of exactly the Pack's price, and a row that claims a sale names one the buyback paid. A
wallet with a row that fails is left out of the round and shown as a fault. So are a wallet under the minimum, one with
no USDC account (the round opens none), one switched off, and one with a payout sent but not yet recorded.

**A debt is never paid twice.** The board writes each payout to its disk before sending it. A payout it sent stays
spoken for until finalized history decides it: paid once finalized, dead only when it failed in a finalized block or
the finalized height has passed its last valid block and the whole history still does not show it. A confirmed answer
decides nothing, as its fork can be dropped. Just before a round is sent the record is read again, and the round goes
only if every wallet in it is still owed exactly what it pays. The board plans, builds and sends one at a time, and one
board runs for a state folder.

**An owner is owed nothing for a Pack they bought from their own page**, one recorded before this rule included. This stops only the plainest self-dealing: a
second wallet gets around it, and which page a buyer came from is never on chain. The operator's switch
(`POST /api/internal/operator { target, blocked }`: a page, an owner's wallet or a token's mint) closes a page and
leaves its owner out of payouts.

## Schema version 8

Two tables are added and nothing else changes: `payouts` (one row for each wallet a payout transaction paid) and
`blocked`. The step from version 7 takes a copy at `<file>.v7.<UTC time>.bak` first, as every step of the checkout
file does (ADR 0016). The version 7 build refuses a version-8 file; the way back keeps the two tables' rows, drops the
tables and writes version 7 (`apps/web/README.md`), so a later return to version 8 loses no payout.

## Consequences

- A server that is broken into cannot move partners' money; it can falsify the record, which the board's check and the
  operator's reading of each round are there to catch. The page a Pack came from is the one fact the chain cannot bear out.
- An App has no payout wallet in the registry yet: its share is listed and not paid from the board.
- A Card sold on Collector Crypt's own site is not seen by the checkout, so its sale's part is not owed.
