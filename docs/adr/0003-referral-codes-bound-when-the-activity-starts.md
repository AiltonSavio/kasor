---
status: superseded
---

# A referral code is bound on the server when the rip or borrow starts, and credited from our own record and the chain

Streamers and partners such as cards.io are to earn a share of the volume their links bring. Ana opens `kasor…/?ref=cardsio`; the browser keeps `cardsio` for 30 days. When she taps Rip, the pack's reservation carries the code and the server binds it to the Purchase it just made. When she borrows $10, the Attestor's request carries it and the server binds it to the hash of the Draw message the Attestor signed. Ana then signs that exact message. The server's referral lane credits the rip when the purchase record shows its Card delivered to Ana's wallet, recording the paid amount and the delivery time. It credits the borrow when a finalized transaction on that Loan has the same message hash, recording the principal, the assessed $0.10 fee and the block time. `scripts/referrals-report.ts` sums each code's credited activity for a period.

The record is its own SQLite file per network (`REFERRAL_DB_FILE`), one row per bound activity (`pending`, then `credited` or `void`). Without the variable nothing is bound and the sale and the borrow go on as before.

## Considered options

- **The browser reports each completed rip or borrow with its Purchase id or Draw signature, and the first report wins.** Rejected after an outside review (Codex, 2026-11-30). A Draw's signature and wallet are public, and `GET /api/purchases` lists a wallet's Purchase ids, so anyone could report Ana's activity under their own code first. A closed tab between the payment and the report also lost the credit.
- **Read the purchase file from the payout script.** Not possible: the server holds it in exclusive mode (ADR 0002). The server reconciles inside its own process; the script only reads the referral file, which is in WAL mode and not exclusive.

## Consequences

- One attested Draw message is one borrow. If a later integration batches several Draws in one transaction, or calls `draw` through another program, the key must become the signature plus the instruction's place.
- A borrow is credited only once finalized. An attestation whose Draw never lands is dropped an hour later; a rip refunded or written off, or whose payment failed, is dropped.
- The 30-day window is kept by the browser, not proven by the server. A Player can open any link before buying, their own included: a code shows which link a buyer came through, not who they are.
- The fee is the fee assessed at the Draw. A forfeited Loan never pays it, so a share of fees must be worked out from what was collected, not from this total.

## How to verify

From `apps/web`: `pnpm exec vitest run test/referral.test.ts test/referral-attribution.test.ts test/referral-wiring.test.tsx test/pack-routes.test.ts`. Live on devnet: start a server with `REFERRAL_DB_FILE` and `PURCHASE_DB_FILE` set, open it with `?ref=<code>`, rip and borrow with a demo wallet, wait two minutes, then run `REFERRAL_DB_FILE=<file> pnpm exec tsx scripts/referrals-report.ts`.
