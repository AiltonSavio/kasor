---
status: superseded
---

> Superseded on 2026-12-01 by ADR 0006: Ailton chose a round decided by the pull over a SOL round.

# The winner signs the pack payment, which our server builds as a pack purchase whose money comes from the split

When Ana wins her split, she taps Rip. Our server asks Collector Crypt for a pack for Ana (`generatePack`) and records the purchase as for any pack (ADR 0002). It does not use Collector Crypt's transaction. It builds its own: the pack's `cc-…:open` memo, then our program's `pay_pack`, which moves the $25 pot from the split's escrow to Collector Crypt's treasury. Ana signs, the server forwards the transaction and calls `openPack`, and the Card lands in Ana's wallet. Decided by Ailton on 2026-11-30. The devnet spike of 2026-11-30 (ticket 44) showed Collector Crypt delivers a pack paid this way.

`pay_pack` refuses:
- any signer but the split's winner;
- a destination other than the treasury named in the Config;
- an amount other than the pot;
- a transaction without a `cc-…:open` memo instruction at its top level (read through the instructions sysvar), because a payment without the memo opens no pack and the money would be lost;
- a second payment for the same split.

## Why the winner, and not anyone

The program cannot tell whom a memo's pack was requested for: only Collector Crypt knows. If anyone could call `pay_pack`, Mallory could ask for a pack for herself and spend Ana's pot on it. Letting only the winner sign means the pot can only ever buy a pack the winner chose. She could even pick a pack for a friend, but never for someone else's benefit against her will.

## Considered options

- **Kasor's crank pays for the winner, with no tap.** Better for a winner who is away. Rejected for now: our key could then spend a pot on a pack requested for any address, ours included, so Players would have to trust Kasor with every pot.
- **The pot goes to the winner, who then buys the pack.** Rejected by Ailton on 2026-11-30: the prize must be the pack itself.
- **Collector Crypt builds the transaction with our instruction in it.** It would need their work, and the spike showed it is not needed.

## Consequences

- The winner must tap Rip (one signature). A winner who never does is handled by decision 3 of ticket 77.
- A split pack goes through the same purchase record, forwarding, `openPack` and delivery checks as any paid pack. Only the payment's shape differs, so the purchase service needs a second template.
- We depend on Collector Crypt opening a pack whose payment came from a transaction it did not build, which is not in its docs. Ticket 77 asks it to confirm this for mainnet.
- When a paid split pack is not delivered, Kasor reimburses the winner (Decision B, Ailton, 2026-11-30). Coverage is bound to the purchase record:
  - The reservation, the split id, the winner, the memo and the finalized `pay_pack` signature are stored together, and a memo is used by one split only (the store's memo uniqueness).
  - One reimbursement attempt is written down before it is sent.
  - A pack not delivered 24 hours after its finalized payment is reimbursed. A Card or a refund from Collector Crypt that arrives later is reconciled against that reimbursement.
