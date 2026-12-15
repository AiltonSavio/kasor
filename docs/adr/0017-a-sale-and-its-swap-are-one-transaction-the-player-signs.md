---
status: accepted
---

# A sale and its swap are one transaction the Player signs

Ana pulled a Card from a BONK Pack and Collector Crypt buys it back for $38.25. She taps "Sell for 2,640,000 BONK". Kasor's server asks Collector Crypt for a signed Quote for her wallet selling the Card itself, asks Jupiter for a route that spends exactly $38.25 of USDC, and builds one transaction: the Quote's signature check, the Card's transfer to Collector Crypt, `authorize_and_pay` paying her $38.25, then the swap of that $38.25 into BONK with a least amount out. The server runs it on the chain unsigned, and only if it passes hands it to her. She approves once. Kasor keeps the signed bytes, sends them, and reads the result from the finalized chain. Either she holds BONK and the Card is sold, or nothing happened and she still holds the Card.

Before this, the sale was Collector Crypt's own transaction (their wallet signs and pays the fee) followed by a second approval for the swap. If the swap failed she held USDC she had not asked for.

## Decisions

**The Player's wallet is the only signer and pays the fee.** Collector Crypt's own sale transaction arrives signed by their wallet and cannot be extended. Their signed Quote can be checked on chain by anyone, so the sale is built from it (`saleSwapBytes` in `apps/web/src/lib/saleSwap.ts`) with the swap behind it. She pays about 0.00001 SOL plus the priority fee, and about 0.002 SOL of rent once if her wallet has no USDC account.

**Two approvals remain the fallback, and only they say so.** `POST /:id/sell-quote` answers `SALE_SWAP_UNFIT` when the two do not share a transaction: the route is too large (a token still on its pump.fun curve), the Card is not a Core Card, the unsigned run fails, or swaps do not run on the network. The browser then runs the old sale and shows "Two approvals: the sale, then the swap. If the swap fails you hold the USDC and can swap again." A refusal that is not about fitting (no route, a busy Jupiter, a token whose creator can still mint or freeze it) is shown as it is and falls back to nothing.

**The server issues, keeps, sends and settles it, as it does a swap.** `sell-quote` stores the transaction's message hash, its last valid block height, the sale's amount, the least amount out and when the Quote runs out. `POST /:id/sell` takes only that message signed by the session's wallet, before the block height, within a minute of issue and before the Quote runs out, and stores the bytes before sending them. Every later read settles it by the SDK's attempt rule at finalized only: refused or expired clears it, undecided sends the same bytes again, landed is proven.

**The proof does not need Collector Crypt's payer to sign.** A two-approval sale is judged by the buyback payer signing and the wallet gaining USDC. Here the payer does not sign and the wallet's USDC only passes through. A finalized, successful transaction is the message Kasor issued, and it is recorded only when it was signed by the wallet, moves the session's Card, takes at least the sale's amount from a buyback payer, leaves the wallet's own USDC unchanged, and brings the wallet at least the least amount of the token. Anything else that landed is held as unverified: the session records no sale, and offers no other sale, Keep or swap until Kasor has looked.

**One signature may be a session's sale and its swap (store version 4).** Version 3 inserted a row of `chain_signatures` for each, so one signature could not be both. Version 4 replaces the swap's trigger: it adds no row when the swap's signature is the sale's. The sale's row already keeps every other session from using that signature. The issued transaction and the pending send reuse the swap's columns (`swap_issued` with a `sale` part, `pending_swap`); `/swap` refuses an issued entry that carries a sale and `/sell` one that does not. Ending a session, by Keep or by a sale, clears what was issued under it. A session with a sale-with-swap on its way takes no `/sold` and no Keep.

**Kasor's sale lookup table.** The sale's twelve fixed accounts (`SALE_TABLE_ENTRIES`) in a frozen table take the sale from 1,001 bytes to 725, which is the room a two-pool route needs. The server reads its address from `SALE_LOOKUP_TABLE`; without it only one-pool routes fit.

## Rolling back

The migration copies the file to `<file>.v3.bak` first. Version-3 code refuses a version-4 file. Restoring the copy is safe only before version 4 accepts a `/sell`: after that the copy lacks a signed sale that may still land, so a fault is fixed forward.

## What was checked

- Devnet, 2026-12-15, through the server's own routes with a stand-in for Jupiter (a transfer of exactly the sale's USDC and a mint of a throwaway token): `apps/web/scripts/check-sale-one-transaction-devnet.ts`. Sale and swap are signature `5DJ1JH6bg2G2RVyRFhs1T2a4B2eeyyeRgoubAxNaDwoEc9PEs1imYZUyhb5NekRi69CZ5y9tCMaXK8Ra7EEHifJM`: 975 bytes with the devnet table `7auedErfSfxD9Qx78tghzqFyDq6RiM9gn1vv7BCLLjC5`, 84,221 compute units, the wallet the only signer.
- Mainnet, read-only: `apps/web/scripts/check-sale-one-transaction.ts` builds the transaction for a real Card its winner holds with Jupiter's real routes and simulates it without signatures.
- Not checked: a signed sale on mainnet. Mainnet checkout is closed until a buyback payer is listed, and no mainnet transaction was sent.

## Considered and not chosen

- **A separate table or columns for the combined transaction.** It would repeat the swap's issue, send and settle rules and still need the one-signature rule shared with sales.
- **A new role in `chain_signatures`.** Nothing reads a signature's role, and adding one rebuilds the table in place on the production file. The session's own row says the sale and the swap are one signature.
- **Trusting "it is the message we issued and it finalized".** It proves execution, not that the builder kept its contract: a swap that also spent the wallet's own USDC would pass. The proof reads the balances.
