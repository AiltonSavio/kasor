---
status: accepted
---

# A pack checkout ends on a sale the server reads from the chain, and the app reads it with its own key

Another app can offer Kasor's Packs at its deposit. Ben's Perps is registered by hand: an id, a name, the return addresses it may send Players back to, its colours, its Packs and the SHA-256 of a server key (`scripts/checkout-app.ts` prints the key once). Ana presses "Deposit with a pack" on Ben's Perps. Ben's server opens a Checkout session with its key (`POST /api/checkout/sessions`, reference `ana-17`), and the package (`@kasor/checkout`) opens Kasor's window on it: a popup with a mouse, a redirect on a phone. Ana pays $25. The pack route reserves the Pack for that session and binds the Purchase to it, so the session reads paid and then revealed from the purchase record. Ana presses "Sell and deposit $32.30". The window sends her signed sale and reports its signature; the server reads the finalized transaction and ends the session sold for 32.30 USDC. Ben's server then claims the session with its key (`POST /:id/claim`) and gets a receipt: the wallet, the Pack's payment, the Card, the sale's amount and signature. The claim succeeds once.

A session is opened, paid or revealed, then sold, kept or abandoned. An opened session left 30 minutes is abandoned. A paid session never is: on Ana's next checkout from the same app, the window offers to continue it (`/waiting`, `/continue`).

## What the server checks before a session reads sold

The same proof applies to registered Apps and public token checkouts. The transaction finalized successfully and Ana signed it. A Core or Token Metadata instruction must name the session's Card. For a compressed Card the server derives the Card address from the tree and leaf nonce in Bubblegum’s TransferV2 and checks that Ana transfers it to another owner. The Purchase must still show the same paid Pack, wallet and Card after the chain read. The amount credited is Ana's actual USDC gain. Every owner whose USDC balance fell must be a listed buyback payer and must have signed this transaction. Their combined debit must cover her gain. The transaction must have a block time no earlier than two minutes before the session opened. Its signature can be used only once across sales and swaps.

## Considered options

- **Trust the window's report of the sale.** Rejected: the window runs in Ana's browser, so the amount could be anything.
- **Read the sale from the CcBuy program's instruction.** Rejected after reading a real devnet sale: Collector Crypt's buyback is a Core transfer to it plus a USDC transfer from its payer, with no CcBuy instruction.
- **Give the window the app's reference and the receipt.** Rejected: the window is public. It reads only what Ana sees; the reference, the receipt and the claim need the app's key.

## Consequences

- The sale's amount is what Ana received, not a deposit. The USDC is in Ana's wallet; a real app credits her account only when she deposits it with its own transaction, and uses the receipt's amount to suggest how much. The demo app credits the amount directly, as a pretend balance.
- Mainnet lists no buyback payer yet, so no mainnet sale could end a session sold, and no session opens there (`CHECKOUT_OFF`). The payer must be read from a real mainnet sale first.
- Only the app's server opens a session. The window takes nothing from its address but the session's id, so the address it returns the Player to is always one the app registered.
- When the window closes on its ×, it still tells the app how the session ended: a Player who sold and then closed it is reported sold. An app asks its server about every result that names a session.
- Every App offers Keep when the Card is revealed, so new rows write 0 to the existing `always_sell` column and reads ignore it even when it holds 1.
- Keep and the waiting list take no proof that the caller holds the wallet. A wallet's purchases are public already; a stranger could at worst end someone's revealed session as kept, which moves no money.
- The package and the demo are MIT, as the SDK is ([ADR 0001](0001-program-under-business-source-license.md)): other apps put the package and the demo's server code into their own.
- The receipt is version 1. A field changes only with a new version, as apps parse it. Fields are added without one: `depositToken` and `swap`.
- An App may name a deposit token. The window's swap into it after the sale is checked on the server like the sale, so the receipt's `swap` is read from the chain too: the transaction is finalized and did not fail, Ana's wallet signed it, it spent exactly the USDC the sale paid her (the window swaps the whole sale), it gave her the deposit token, it has a block time and that time is not more than two minutes before the session ended sold, and no other session holds it. A swap the chain does not show yet is answered `SWAP_PENDING` and stores nothing. Swaps run on mainnet only, where no session opens yet; the path is checked by `scripts/check-deposit-swap.ts`, which simulates a real quote on mainnet without signing.
- Every paid rip is recorded with its App and the Pack Fee rate of the moment it was bound (2%, stored per session, so a later rate rewrites no history); a rip bound before the record began carries no rate and owes nothing. The App's share is half of it, owed in two parts since ADR 0018: half for the rip, half once the Card is sold. Every Pack a session was bound to is its App's rip: when a slow payment lands after the window sold Ana a second Pack, the App is owed on both (decided 2026-12-16), the first for the rip alone, as its Card was not sold through the checkout. The record's dates are those its sessions opened. An App reads its own rips with its key (`GET /api/checkout/rips?app=<id>`); Kasor's operator reads every App's from the running server, which alone holds the purchase records (`/api/internal/checkout-rips` with `CHECKOUT_RECORD_KEY`, through `scripts/checkout-fees.ts`).

## How to verify

From `apps/web`: `pnpm exec vitest run test/checkout-session.test.ts test/checkout-sale-read.test.ts test/checkout-sale-signature.test.ts test/checkout-swap-read.test.ts test/checkout-deposit-token.test.ts test/checkout-record.test.ts test/checkout-demo-server.test.ts test/checkout-outcome.test.ts test/checkout-offer.test.ts test/pack-routes.test.ts test/checkout-window.test.tsx test/developer-page.test.tsx`; `pnpm --filter @kasor/checkout test` and `pnpm --filter @kasor/checkout-demo test`. On devnet: register the demo (`pnpm exec tsx scripts/checkout-app.ts <registry> ../checkout-demo/demo-app.json > <key file>`), start Kasor with `CHECKOUT_APPS_FILE=<registry>` and `CHECKOUT_DB_FILE`, start the demo (`DEMO_APP_KEY=$(cat <key file>) KASOR_URL=<Kasor> pnpm --filter @kasor/checkout-demo dev`), open `http://localhost:5174` at phone size, rip and sell; the balance grows by the sale.
