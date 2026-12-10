---
status: accepted
---

# A pack checkout ends on a sale the server reads from the chain, and the app reads it with its own key

Another app can offer Kasor's Packs at its deposit. Ben's Perps is registered by hand: an id, a name, the return addresses it may send Players back to, its colours, its Packs and the SHA-256 of a server key (`scripts/checkout-app.ts` prints the key once). Ana presses "Deposit with a pack" on Ben's Perps. Ben's server opens a Checkout session with its key (`POST /api/checkout/sessions`, reference `ana-17`), and the package (`@kasor/checkout`) opens Kasor's window on it: a popup with a mouse, a redirect on a phone. Ana pays $25. The pack route reserves the Pack for that session and binds the Purchase to it, so the session reads paid and then revealed from the purchase record. Ana presses "Sell and deposit $32.30". The window sends her signed sale and reports its signature; the server reads the finalized transaction and ends the session sold for 32.30 USDC. Ben's server then claims the session with its key (`POST /:id/claim`) and gets a receipt: the wallet, the Pack's payment, the Card, the sale's amount and signature. The claim succeeds once.

A session is opened, paid or revealed, then sold, kept or abandoned. An opened session left 30 minutes is abandoned. A paid session never is: on Ana's next checkout from the same app, the window offers to continue it (`/waiting`, `/continue`).

## What the server checks before a session reads sold

The transaction is finalized and did not fail; Ana's wallet signed it; an instruction of a Card program (Core, Token Metadata or Bubblegum) names the session's Card; Ana's wallet gained USDC; every other account that lost USDC is a buyback payer we list (devnet: Collector Crypt's payer, which co-signs every sale); its block time is not more than two minutes before the session opened; and no other session holds that signature.

## Considered options

- **Trust the window's report of the sale.** Rejected: the window runs in Ana's browser, so the amount could be anything.
- **Read the sale from the CcBuy program's instruction.** Rejected after reading a real devnet sale: Collector Crypt's buyback is a Core transfer to it plus a USDC transfer from its payer, with no CcBuy instruction.
- **Give the window the app's reference and the receipt.** Rejected: the window is public. It reads only what Ana sees; the reference, the receipt and the claim need the app's key.

## Consequences

- The sale's amount is what Ana received, not a deposit. The USDC is in Ana's wallet; a real app credits her account only when she deposits it with its own transaction, and uses the receipt's amount to suggest how much. The demo app credits the amount directly, as a pretend balance.
- Mainnet lists no buyback payer yet, so no mainnet sale could end a session sold, and no session opens there (`CHECKOUT_OFF`). The payer must be read from a real mainnet sale first.
- Only the app's server opens a session. The window takes nothing from its address but the session's id, so the address it returns the Player to is always one the app registered.
- When the window closes on its ×, it still tells the app how the session ended: a Player who sold and then closed it is reported sold. An app asks its server about every result that names a session.
- Keep and the waiting list take no proof that the caller holds the wallet. A wallet's purchases are public already; a stranger could at worst end someone's revealed session as kept, which moves no money.
- The package and the demo are MIT, as the SDK is ([ADR 0001](0001-program-under-business-source-license.md)): other apps put the package and the demo's server code into their own.
- The receipt is version 1. A field changes only with a new version, as apps parse it.

## How to verify

From `apps/web`: `pnpm exec vitest run test/checkout-session.test.ts test/checkout-sale-read.test.ts test/checkout-sale-signature.test.ts test/checkout-outcome.test.ts test/checkout-offer.test.ts test/pack-routes.test.ts test/checkout-window.test.tsx`; `pnpm --filter @kasor/checkout test` and `pnpm --filter @kasor/checkout-demo test`. On devnet: register the demo (`pnpm exec tsx scripts/checkout-app.ts <registry> ../checkout-demo/demo-app.json > <key file>`), start Kasor with `CHECKOUT_APPS_FILE=<registry>` and `CHECKOUT_DB_FILE`, start the demo (`DEMO_APP_KEY=$(cat <key file>) KASOR_URL=<Kasor> pnpm --filter @kasor/checkout-demo dev`), open `http://localhost:5174` at phone size, rip and sell; the balance grows by the sale.
