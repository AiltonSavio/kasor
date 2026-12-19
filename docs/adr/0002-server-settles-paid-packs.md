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
- A paid Pack that never opened is refunded by Collector Crypt, not by Kasor. From 2 h 10 min after it was made, up to a day after its refund was due, the server asks Collector Crypt's pack status about it (`tickRefunds`, three Packs every five minutes, each at most every ten). It records the refund that answer names only when the finalized transaction shows the buyer's own token accounts gained the Pack's price, that much left Collector Crypt's account, the buyer did not sign it, it is not a buyback, and it is no other purchase's refund or payment; and only while no Card is chosen, delivered or being opened (`refund.ts`, `refundedByVault`). Anything less records nothing and alerts `refund-unproven`; a Pack with no refund a day after it was due alerts `refund-missing`. `PURCHASE_REFUNDS` says what the lane may do: `report`, the default, sends `refund-found` naming a proven refund and leaves the purchase as it is; `record` records it; `off` asks nothing. The refund command records one by hand in every mode. Until 2026-12-19 no refund was ever seen on chain, so the shape it proves comes from Collector Crypt's written rule, not from a real refund: it stays on `report` until a real mainnet refund has been checked against it.

## Opening and rolling back a version 1 purchase file

The server checks the complete schema and every Purchase's network read-only before
opening the file for writes. An unknown schema, a mixed file or a conflicting
network stops the open. The owner selects exclusive locking, WAL and full sync,
reads the version and takes an exclusive transaction before adoption.

Version 1 covers the historical trigger sets and additions to the same tables.
Before adoption the server saves a verified snapshot including committed WAL
frames at `<file>.v1.<UTC timestamp>.bak`. The server syncs the snapshot before
publishing it and syncs the parent directory before starting adoption. Each retry
takes a fresh snapshot because another build may have recorded payments in between.
One transaction brings known earlier schemas up to date, preserves `issued_sales`
records and stamps SQLite's `application_id` with KASD for devnet or KASM for mainnet.
The server leaves a complete trigger set alone and refuses a missing trigger unless
the entire schema matches a known earlier version 1 layout. An empty file
takes the server's network. The table format remains readable at version 1.

To roll back, stop the server and start the previous version 1 build on the same
file and network. No SQL is needed. That build refreshes its triggers and ignores
the stamp, so verify the configured network even for an empty file. Keep the
current file. Restoring the snapshot could discard payments accepted since
adoption. Restarting the current build checks the stamp and rows again.

## Version 2: the open refusal

Version 2 adds `purchases.open_refusal`: what Collector Crypt's last open answer refused
with (`PACK_NOT_COVERED`, the machine is out of cards), so the buyer is told why the Pack
has not opened. Opening a version 1 file adopts it as above, then saves another snapshot
at `<file>.v1.<UTC timestamp>.bak` and adds the column. A new file is made the same way,
so both have the same schema.

A version 1 build refuses a version 2 file. To roll back, stop the server, back up the
live file and run, in one transaction with a client that stops on the first error
(`sqlite3 -bail`):

```sql
BEGIN EXCLUSIVE;
ALTER TABLE purchases DROP COLUMN open_refusal;
PRAGMA user_version = 1;
COMMIT;
```

Then start the previous build. Run apart, a crash between the two statements leaves a
file neither build opens. Only the refusals are lost: a Pack still
out of cards shows as opening until its two hours end, then as not opened.

## How to verify

From `apps/web`: `pnpm exec vitest run test/purchase-record-file.test.ts test/purchase-store.test.ts test/pack-tx.test.ts test/purchase-chain-proof.test.ts test/purchase-settle.test.ts test/pack-routes.test.ts test/rip-server-flow.test.ts test/composed-payment.test.ts test/pack-tx-composed.test.ts`. Live on devnet, with a server started with `PURCHASE_DB_FILE` set and a funded throwaway key file: `BASE_URL=http://localhost:<port> WALLET_KEY_FILE=<file> pnpm exec tsx scripts/check-server-settle.ts pay` (then `refuse`, `second-device`; `pay-only` and `await-card <id>` around a restart with `PURCHASE_OPENER=off`; `expire` with `PURCHASE_FORWARD=off`), and `node scripts/check-settle-second-browser.mjs` for a fresh browser profile. A composed payment (version 3 below): `BASE_URL=http://localhost:<port> WALLET_KEY_FILE=<file> pnpm exec tsx scripts/check-composed-pack.ts`.

## Version 3: a payment Kasor composed

A Pack can be paid by one transaction the Player alone signs: a swap into USDC, then
the Pack's memo and transfer exactly as the vault issued them, under the issued
transaction's blockhash, so it can land no later than the vault's own payment could (the
server refuses another blockhash). Its signature and message are not known when the Pack
is reserved, so version 3 lets them, with the blockhash and the slot it was seen valid at,
take the place of the issued transaction's once,
in the write that moves the payment from `unsigned` to `accepted`. The memo, the amount,
the mint, the destination and the issued bytes stay fixed, and after that write the
signature is fixed again. A separate table for the composed transaction was not chosen:
every reader follows a payment by the one signature and blockhash of its row, and two
places for them would need each reader to pick.

The server accepts a composed payment only when the Player is its one signer and fee
payer and it holds the issued memo, as its only memo instruction, with the issued
transfer straight after it, so one that lands pays the vault exactly what the vault's own
payment would. Instructions before the pair (the swap) and after it (a wallet's guard)
are allowed: neither can change what the pair pays. The swap's accounts are loaded from
lookup tables at their real positions; a table entry the payment names is skipped in
place, never removed, because an entry's position is what the chain reads. A wallet may
recompile the transaction before it signs and load the pair's own accounts from those
tables too (Seed Vault Wallet does, seen on mainnet 2026-12-19): the server then reads the
tables the transaction names from the chain, at finalized, and checks the pair as the
chain will read it. An entry never changes once written, and a closed table's address
cannot be made again, so the address read is the one the chain loads; a table that is not
there or not active leaves the pair unread and the payment refused, and a read that fails
is answered "try again" with nothing sent. On devnet on 2026-12-19 a payment whose
transfer loaded the Player's USDC account, the mint and the treasury's account from a
table was taken by the server and opened by the vault. It sends it
through its own RPC alone: the vault's submit endpoint refuses a payment it did not
build (seen on devnet: 400, "no top-level ed25519 quote instruction"). That the vault
opens such a Pack was seen on devnet on 2026-12-18, with instructions before and after
the pair, as a legacy and as a versioned transaction.

Opening a version 2 file saves a snapshot at `<file>.v2.<UTC timestamp>.bak` and replaces
the trigger `issued_is_fixed`. A version 2 build refuses a version 3 file. To roll back,
stop the server, back up the live file and run, in one transaction with a client that
stops on the first error:

```sql
BEGIN EXCLUSIVE;
DROP TRIGGER issued_is_fixed;
CREATE TRIGGER issued_is_fixed BEFORE UPDATE ON purchases
WHEN OLD.memo IS NOT NULL AND (NEW.memo IS NOT OLD.memo OR NEW.signature IS NOT OLD.signature
  OR NEW.message_hash IS NOT OLD.message_hash OR NEW.blockhash IS NOT OLD.blockhash OR NEW.hint_slot IS NOT OLD.hint_slot
  OR NEW.unsigned_tx IS NOT OLD.unsigned_tx OR NEW.amount IS NOT OLD.amount OR NEW.mint IS NOT OLD.mint
  OR NEW.destination IS NOT OLD.destination OR NEW.handed_at IS NOT OLD.handed_at)
BEGIN SELECT RAISE(ABORT, 'the issued transaction is fixed'); END;
PRAGMA user_version = 2;
COMMIT;
```

Never go back by restoring the `.v2` snapshot once a composed payment has been taken: every
payment recorded since would be missing, and the previous build cannot adopt a composed
one. The operator's `adopt` records a landed composed payment on its own reservation when
the record still holds that reservation as unsigned (a restore, or a stop between the
journal line and the write), and only when it passes the same check against that
reservation's issued payment as on submit: a transaction a buyer sends herself with her
memo and a smaller transfer is refused.

Then start the previous build. No row is lost: a Purchase already paid by a composed
payment keeps that payment's signature and is followed and opened as before. The
previous build also offers such a payment to the vault's submit endpoint, which refuses
it; the payment still reaches the chain through the server's own RPC.
