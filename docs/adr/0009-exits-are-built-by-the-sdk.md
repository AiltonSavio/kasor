---
status: accepted
---

# Exits are built by the SDK, as a compiled transaction, under one lookup-table rule

A Loan ends by an Exit: a Reclaim, a Settle or a Forfeit. Which instructions that takes depends on the Card standard, and the Settle Bot, the Attestor and the app each chose them on their own. The pNFT rule-set fallback was written twice and lookup tables followed three different rules. Decided by Ailton on 2026-12-03: one SDK module builds the Exit for a Loan and returns a compiled, unsigned transaction.

## Walk-through

1. Ana holds a pNFT Card with a 20.20 USDC debt and repays with a token she holds.
2. The app asks Jupiter for the swap and hands the SDK the Loan plus "run these first": the swap's instructions, the compute units they need and Jupiter's lookup tables.
3. The SDK picks the pNFT Reclaim, finds the rule set the Card's Metadata names (trying the Foundation's and then none, each simulated, when the Metadata has a shape it cannot read), merges one compute budget, adds our lookup table to Jupiter's and compiles.
4. If the transaction does not fit, the SDK says so. The app asks Jupiter for a shorter route and asks the SDK again.
5. Ana signs once. The Settle Bot settling the same Loan at its Deadline goes through the same module with a Quote and its own signers.

## What the module owns

- The instructions for the Card standard, for a Reclaim, a Settle and a Forfeit.
- The rule set a pNFT passes, and the rule for when to try the next one: only a refusal by Token Metadata or Auth Rules.
- The compute budget, the memo bound, the Rent destination and, for a Player's own Settle, creating the Player's USDC account.
- Lookup tables, under one rule: our table for the standard is used when it can be loaded; when it cannot, the transaction is sent without it if it fits.

Callers pass the Quote for a Settle and any instructions to run first. Results a caller must act on ("the rule set was a guess", "the Card cannot be moved", "it does not fit") come back as data: the Bot turns them into alerts, the app into words for the Player.

## Why a compiled transaction, not instructions

Whether an Exit fits can only be known once it is compiled with its tables. Returning instructions would leave the lookup-table rule and the retry in every caller, which is where the three rules came from. The cost is that the Bot's chain port sends and simulates a compiled transaction instead of instructions and a standard.

## Considered options

- **Instructions plus a hint of which table to use.** Rejected for the reason above.
- **Cover the Deposit too.** Rejected: a Deposit has no Loan yet, only the app sends one, and the app's own routing for it is already in one place.
- **Build without a table first and retry with it when too large**, the Legacy NFT rule. Rejected as the one rule: it gives the larger transaction whenever both fit. The rule chosen keeps its guarantee, that an unreachable table never stops an Exit that fits.
