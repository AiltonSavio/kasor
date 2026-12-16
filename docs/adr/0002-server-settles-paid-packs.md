---
status: accepted
---

# The server records and settles every paid pack, in one SQLite file owned by one process

A Card bought in a pack is delivered only when someone calls Collector Crypt's `openPack` with the purchase's memo. When only the browser knew the memo, a Player who paid and then closed the tab, cleared site data or changed device lost the Card. So the web server now keeps each purchase and finishes it itself. Ana taps Rip for a $50 pack: the server asks Collector Crypt for the pack, checks that the transaction can only move $50 of USDC from Ana to Collector Crypt's treasury, writes the memo and the payment's signature to disk, and only then lets her wallet sign. It takes the signed bytes, forwards them, reads the chain, calls `openPack`, and believes the answer only when the Card-sending transaction on chain carries that purchase's memo and moves that Card to Ana. Any browser with her wallet then reads the result from `GET /api/purchases`.

The record is one SQLite file per network (`node:sqlite`), opened in exclusive mode by the Next server process, with triggers that refuse every state the design does not allow. Decided by Ailton on 2026-11-30 ("Yes, VPS and build"): on mainnet the pack routes run on the Node server; Cloudflare may sit in front.

## Considered options

- **Keep settlement in the browser** (ticket 58). Rejected after five reviews: it cannot survive a lost browser, and two tabs or devices cannot be made to agree without a server.
- **Cloudflare D1 or a Durable Object now.** Rejected for this release: one process with real transactions removes whole families of races (two writers, leases, rolling migrations). A port is a later step with its own conditions.
- **Wait for a finalized delivery before showing the Card.** Rejected: it adds about 13 seconds to every rip. The Card is shown once its delivery is confirmed on chain under the purchase's memo; the purchase is final, and Rip is released, when that delivery is finalized.

## Consequences

- A server with no `PURCHASE_DB_FILE` sells no packs (`503 PACKS_PAUSED`); Cards can still be sold. Mainnet also needs `PURCHASE_RPC_URL`, a second independent `PURCHASE_RPC_URL_2`, and `PURCHASE_BACKUP_DIR`. The account a mainnet pack must pay, in `PACK_TEMPLATES`, is read from real finalized mainnet pack payments (`apps/web/test/fixtures/mainnet-pack-cycles.json`).
- "Nothing was paid" is said only when a complete run of finalized blocks shows the payment did not land and cannot: about 190 RPC requests per provider, a few seconds on a paid RPC, minutes on a public one. Until then the wallet cannot buy another pack. If no proof is possible, a person must look.
- A stranger who knows a wallet's address can read that it has a pack opening and which Card it gave. Reads are not signed, so a new device needs no wallet prompt to see the Card.
- Collector Crypt gives no promise that a repeated `openPack` awards once. It did in every case we tried on devnet; the server waits 30 seconds before repeating a call it never heard back from.
- The operator cannot open the purchase file while the server runs. Commands (adopt a payment found on chain, record a refund, write off) go through `scripts/purchase-admin.ts` and the folder named by `PURCHASE_ADMIN_DIR`.

## How to verify

From `apps/web`: `pnpm exec vitest run test/purchase-store.test.ts test/pack-tx.test.ts test/purchase-chain-proof.test.ts test/purchase-settle.test.ts test/pack-routes.test.ts test/rip-server-flow.test.ts`. Live on devnet, with a server started with `PURCHASE_DB_FILE` set and a funded throwaway key file: `BASE_URL=http://localhost:<port> WALLET_KEY_FILE=<file> pnpm exec tsx scripts/check-server-settle.ts pay` (then `refuse`, `second-device`; `pay-only` and `await-card <id>` around a restart with `PURCHASE_OPENER=off`; `expire` with `PURCHASE_FORWARD=off`), and `node scripts/check-settle-second-browser.mjs` for a fresh browser profile.
