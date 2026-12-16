---
status: proposed
---

# A Token Pack purchase is a Checkout session without an App

Ana wants FROG. She pastes its mint, picks the $25 Pokémon Pack and presses Rip. Her browser opens a session with no App: `POST /api/checkout/sessions` with `{ destination: <FROG mint>, wallet: <Ana> }` and no key. The server reads the Packs on sale (it asks nothing about FROG: the Pack is paid in USDC), and stores the session with her wallet, FROG as its destination, the source `direct` and the Packs it offers. The pack route reserves the $25 Pack for that session exactly as for an App's session, and the session takes the Purchase only after checking it: Ana's wallet, a Pack the session offers that is still on sale, and no other live Purchase in the session. Ana pays and the Card is revealed. Keep ends the session kept, and nothing is sold. A public session that ended kept can still end sold: when Ana sells the Card later, her sale is reported and verified exactly as before she chose, and the swap into FROG follows as below (amended 2026-12-14, so a kept Card is sold for the token it was bought with). Nothing turns a sold session back to kept. Ana approves the sale once. The window waits for the server to record its signature before submitting it. The session ends sold when the server verifies the finalized sale under ADR 0015. To convert, the server asks Jupiter for a swap of exactly the sale's USDC into FROG for her wallet, keeps the transaction's message and its last valid block height, and hands it to the window. Her wallet signs that message and nothing else. The server checks the signature, stores the signed bytes, and only then sends them. The swap counts once the finalized chain shows it landed after the sale, spent exactly the sale's USDC and paid her wallet FROG. A swap the chain refused, or one whose blockhash expired unseen, leaves the session sold with the USDC in Ana's wallet, and she may ask for a fresh quote.

Ben's community page (ticket 194) and its button (ticket 196) open the same session with `{ page: <page id>, wallet }`. The server reads the page's published revision and takes the destination and the Packs from it, never from the request. The source (`page` or `button`) is what the opener says it is: a button cannot be told from a link, so the source is a label for the creator's report, never a permission.

## Decision

**One table, two kinds of session.** Schema version 3 rebuilds `sessions` in one transaction, after copying the file to `<file>.v2.bak` (version-2 code refuses a version-3 file, so a rollback restores the copy). Each row is one of two kinds, enforced by `CHECK`:

| | App session | Public session |
|---|---|---|
| `kind` | `app` | `public` |
| `app`, `return_url` | set | NULL |
| `reference`, `claimed_at`, `continued_in` | as today | always NULL |
| `pack_fee_bps` | as today | NULL until version 5 (ADR 0018): set with `fee_owner` on a pack reserved from a page |
| `wallet` | NULL (learnt from the Purchase) | set at open |
| `source` | `app` | `direct`, `page` or `button` |
| `page_id`, `page_revision` | NULL | set exactly for `page` and `button` |
| `deposit_token` | the App's token or NULL | the destination; NULL means USDC, chosen explicitly at open |

The code reads a row into a tagged type (`{ kind: "app", app, ... } | { kind: "public", wallet, ... }`) and keeps SQL NULL as null. The App's server key protects `result`, `claim` and `rips`. The window uses session ids for `waiting` and `continue` within one registered App. A public session never reaches them, and an App session whose App left the registry fails closed. Triggers refuse any change to `kind`, `app`, `wallet`, `source`, `page_id`, `page_revision`, `deposit_token` and `packs` after the insert.

**Every write is conditional on a revision.** A `revision` column goes up by one on every write, and each write names the revision it read plus the state it needs (`claimed_at IS NULL` for a claim, `ended IS NULL` for an ending, no swap for a swap). The millisecond `updated_at` stays as a timestamp only. A decision that depends on the purchase record (another database) reads the Purchase again at the moment of the write.

**A session holds at most one live Purchase, and remembers every one it held.** `beforeReserve(session, pack, wallet)` refuses a public session's reservation by any other wallet. `bindPurchase(session, purchaseId, created)` reads the Purchase. It binds it only when its wallet is the session's (for a public session), its Pack is the one asked for at its price and one the session offers that is on sale now, and the session holds no Purchase or holds one that can no longer be paid. That means its payment failed or expired, or it was never signed and its hold was cancelled, lapsed or superseded. A Purchase that was not created by this request (a replayed attempt) binds only if it is already the session's: binding it again changes nothing, and anything else is refused. When binding refuses, the pack route cancels the reservation only if this request created it. Every binding is also written to `session_purchases (session, purchase_id, bound_at)`, so a Purchase that was replaced and is later found paid (the purchase record allows expired to become paid on later chain evidence) still belongs to its session for recovery and for the creator's report.

**One signature, one use.** A `chain_signatures` table (`signature` primary key, `session`, `role`: `sale` or `swap`) is filled by triggers on the session's sale and swap columns, inside the same write. So a transaction is one session's sale or one session's swap, never both, and a write that loses the race changes neither. The migration fills it from existing rows, after checking that no signature is used twice; if one is, it stops and names it. Pending attempts are not in it.

**Swaps are issued by the server, signed by the wallet and sent by the server.** `POST /:id/swap-quote` checks the wallet still holds the sale proceeds and asks Jupiter for an exact-in quote of the sale's USDC into the destination, for the bound wallet, and its transaction. The server stores the issued swap: message hash, last valid block height (from Jupiter's answer), input, minimum output and expiry. It answers with the transaction and the quote. A session holds one outstanding message. Repeated asks reuse it for the same choice with at least 20 seconds left on every clock. `POST /:id/swap` takes the signed transaction. It must be the issued message, signed by the bound wallet, before its block height has passed. The server stores the signed bytes as the session's pending swap, then sends them, and sends the same bytes again on later reads while they can still land. Each read settles the pending swap at finalized commitment:

- **Landed and proven:** the swap is recorded.
- **Finalized refusal, or the finalized block height passed its last valid height with the signature still absent on a second read:** the pending swap is cleared and a fresh quote is offered.
- **Landed but the proof fails:** the session reads `swap-unverified`. The evidence is kept and no new swap is offered, as the USDC may be spent. An operator looks.
- **Anything else:** it stays pending. A read whose RPC call fails answers with the session as stored.

Swaps run only where swaps are on (mainnet). Elsewhere `/swap-quote` refuses, and a devnet journey ends at the sale. SOL is not offered as a destination until its proof is shown on a real swap; the swap is measured on the wallet's token account for the destination mint, from the transaction's own token balances, as exact integers.

**Reported sales.** Both kinds use ADR 0015's `/sold` route. A public session holds one pending signature at a time. Reloading checks that signature without signing or sending again. If the chain never saw the signature, the server waits for expiry using the first block height it could read after the report plus 151 blocks. A retry requires a fresh ownership check. A pending sale is now cleared when the chain shows it failed or shows a transaction that is not this Card's sale, so it no longer blocks Keep; on a public session `/sold` takes the secret, since anyone can find the session by its wallet. A reported sale must also be co-signed by a listed buyback payer, carry a block time, and name the Card in an instruction of a Card program; the session keeps its slot. An unsigned offer does not block a reported sale. A stored pending send blocks a competing report, and an unverified landing stays held for review. A successful sale report clears the unsigned offer.

### Issued transactions in an App window

Ana pays 25 USDC through Ben's App and sells her Card for 31 USDC. Ben earns 0.125 USDC for the rip and 0.125 USDC for the sale, using the rate frozen on that session. **The App's receipt is the sale, final when the session ends sold.** Its `sale.amount` is 31000000 USDC base units. A later conversion into the App's token is Ana's own transaction and is outside that receipt's finality. A later read can show conversion evidence in `swap` without changing the sale or creating a second claim.

The window asks with the 128-bit session id alone. The App key stays on its server. On every ask and send Kasor resolves the currently bound paid Purchase id, its wallet and Card, and the session's frozen destination. A replaced Purchase paid late cannot authorize it. Continuing abandons the newer session. The original session keeps its Purchase, wallet, destination and fee terms. Deregistration refuses new business. Refresh still reconciles accepted transactions without returning the session to the revoked App.

- `POST /:id/sell-quote` asks for the combined transaction of ADR 0017. An App can request `{ "sellFor": "usdc" }` for a sale alone. That is also the default without a deposit token or on a sale-only network. A USDC sale must credit the exact buyback amount to the Player and records no swap. A later `/swap-quote` spends the whole sale.
- The id holder sees the window session, base64 `transaction`, total `solNeedLamports`, and `quote` with `inAmount`, `outAmount`, `minOut`, `impact`, `feeLamports`, `validUntil` and `validForSecs`. App sale answers also name the actual `sellFor` (`usdc` or `token`). These route economics are additional to the session read. Neither the App reference nor the claim is included. The window can recover `salePending`, `swapPending` and `swapUnverified` on reload.
- Both session kinds check the Player's SOL for the message fee including priority and rent for missing associated token accounts the transaction creates. `NOT_ENOUGH_SOL` includes `solNeedLamports`. Before approval the window should show this total and the least received.
- `/sell` and `/swap` take `signedTransaction`. The Purchase wallet must sign as fee payer and the message hash must match. The server stores the bytes before sending. Only finalized proof counts. A changed binding, insufficient proceeds or SOL on send, an already-used signature, or expiry invalidates that issue. A bad signature, unrelated message or unavailable chain read leaves it intact.
- The issue JSON holds the offer and its context. A repeat needs the same sale choice and at least 20 whole seconds left by block height (400 ms per block), the minute from build start and any buyback expiry. Otherwise a successful build replaces the outstanding message. A change between token and USDC counts as a build. Send checks the actual expiry even inside the final 20 seconds.
- One rule bounds the builds of every session, public or App, in any rolling minute across both routes: four per session, six per wallet of which at most two are sales, six per registered App, and 12 for the whole origin. Jupiter's keyless API allows one address 30 requests a minute and a build usually asks it twice, so 12 leave room for a route retried with fewer accounts; a sale whose route shrinks to its last cap asks up to ten times, and then Jupiter itself turns builds away until its minute passes. Four of the 12 are kept for the swap that follows a sale that has landed: a sale, with or without its swap, can take only eight, so a flood of quotes does not strand a Player holding the USDC of a sale. The App's share applies to its sales only and stays below those eight, so one App never shuts the other checkouts out; one wallet can take at most two of those eight and two wallets at most four. Ana can still ask for her first sale after two other wallets each ask to sell three kept Cards. A wallet at its sale limit can still ask for a swap after a landed sale within its total of six. Players with many wallets, each holding a paid Card, can still fill the eight for a minute: a sale asked then waits for it. A refusal at any limit consumes no budget. HTTP 429 names `SESSION_ISSUE_LIMIT`, `WALLET_ISSUE_LIMIT`, `APP_ISSUE_LIMIT` or `QUOTES_BUSY`, with the request limit's one sentence and how long to wait. Upstream failures count. A build that loses the session revision race gives its slot back. Local refusals, repeated offers, accepting a signed copy, sending it and settling it consume nothing, so a transaction already sent is always followed to its end.
- The origin remembers a provider refusal for 20 seconds for the same session, choice and Purchase context. For a SOL shortfall or an unavailable SOL balance it keeps only the message and fee needed to check the wallet again before another build. An expired quote can be requested again immediately. A different choice can still take the two-approval path. This cooldown and the budgets live in memory on the single checkout origin and reset on restart: a restart forgets at most a minute of builds and asks a remembered refusal once more; Jupiter still turns away what it cannot serve, and the Player is told to try again. They govern provider work only. Signed attempts and successful offers remain in the checkout file.

### Rolling back issued App transactions

The preceding build cannot settle an issued sale for USDC alone. Keep the current origin and its checkout file in service throughout the drain.

1. Stop new issues at ingress by blocking `POST` to `sell-quote` and `swap-quote` for every checkout. Also block `sell` and `swap` submissions so outstanding unsigned offers cannot become pending. Let in-flight requests finish. Keep session reads open.
2. From `apps/web` run `pnpm exec tsx scripts/checkout-pending.ts <checkout.sqlite>` against the live checkout file. The script opens SQLite read-only. It lists session ids, transaction kinds and signatures, with exit 2 while anything is pending. An error is not clearance.
3. Refresh each listed session through `GET /api/checkout/sessions/<id>` on the current origin. Refresh drives reconciliation and may resend stored bytes. A revoked App can return 404 even when reconciliation ran. Repeat the read-only check until no issued sale is on its way, including both `sale` and `sale-with-swap`. Drain standalone swaps too for an empty list and exit 0. Investigate unresolved attempts before proceeding.
4. With submissions still blocked, follow [Network stamps and checkout rollback](#network-stamps-and-checkout-rollback) before starting the previous origin. Restore traffic once the preceding build is running. Keep the live records, including any unverified landings awaiting review.

**Stronger proof for a swap.** It must land in a later slot than the sale; a session sold before ADR 0016 has no sale slot and keeps ADR 0015's block-time rule. It must spend exactly the sale's USDC from the wallet and pay that wallet the destination mint.

**Who may change a public session.** Opening returns a session secret once; the server keeps its hash. Keep, `/sold`, `/sell-quote`, `/sell`, `/swap-quote` and `/swap` on a public session need it. Another device gets a new secret by signing a one-use, expiring challenge with the session's wallet (the same wallet proof creator pages use, ticket 193). App sessions keep ADR 0015's rules: the window reads, keeps, waits and continues without a key, `waiting` and `continue` work only between sessions of the same registered App, and the operator reads every App's record with `CHECKOUT_RECORD_KEY`.

**Recovery by wallet, not by link.** `GET /api/checkout/sessions?wallet=<w>` lists that wallet's public sessions whose current Purchase is paid, revealed or has its payment on its way, or whose sale waits for its swap, newest first, at most 20, with their state and destination, read from the store and the purchase record without asking the chain. Earlier bindings are kept for the report, not listed: a replaced Purchase that was paid after all is in Your Cards like any other. A wallet's purchases are public already (ADR 0002). The list changes nothing; acting on a session from it takes the secret or the wallet proof. An unpublished or disabled page stops new sessions, never this list or the steps of a paid one. `GET /api/checkout/cards?wallet=<w>` is the same kind of read for Cards already delivered, however their session ended: it names each Card's session, token and creator's page, so a Card remembers the token page it came from on any device.

**Reports count Purchases, not sessions.** The creator's report (ticket 195) counts a Pack once per Purchase id, from `session_purchases`, as delivered only when the purchase record says its delivery is final and it was not refunded, and keeps referrals (ADR 0010) separate. The App fee record reads App sessions only.

**Rolling back.** The migration first writes a consistent snapshot (`VACUUM INTO <file>.v2.bak`, which includes what the write-ahead log holds). Restoring it is safe only before version 3 accepts a write; after that, a fault is fixed forward.

## Considered options

- **A pseudo-App for public sessions** (`app = "kasor"`, a key nobody holds). Rejected: every App-only path would have to remember that one App is not an App, and a mistake there gives a public session an App's powers.
- **A second table for Token Pack purchases.** Rejected: the Purchase binding, the pending attempts and the signature registry would each need a second copy kept in step. The proof readers could be shared either way, so that is no argument for one table; the shared lifecycle is.
- **Keep the destination only in the browser.** Rejected: a page edit, a query string or another tab could then change where proceeds are meant to go, and the creator's report could not be reconciled with the chain.
- **Trust a reported swap whose amounts match.** Rejected: an earlier swap of the same amount, or a sale that lands after a swap, matches too. USDC is fungible, so what can be proven is a swap the wallet signed through this session, after its sale, for exactly the sale's amount.

## Consequences

- The window signs swaps and lets the server send them, as the pack payment already works (ADR 0002). A wallet that can only sign-and-send cannot swap in the checkout.
- Swaps run on mainnet only, and mainnet lists no buyback payer yet (ADR 0015). So a public session opens on devnet, where the sale is proven and no swap is offered, and nowhere on mainnet until both are in place. Live conversion stays unverified until then.
- A public checkout takes USDC for the Pack. Ana can explicitly choose to convert the selected token first. If she has 12.80 USDC for a $25 Pack, the swap covers the 12.20 gap. If she already has $25 or more and chooses the token, the swap covers the full $25. She sees both the token spend and the existing USDC contribution before approval. After a completed input swap, only the Pack payment remains. This browser checks the saved signature on reload. Converted USDC remains in the wallet if payment fails. Another device can read the balance but does not have that local signature.
- A referral whose binding failed at reservation stays unbound, as before (ADR 0010).
- Existing App sessions keep their receipts and fee records. Three behaviours change for them as fixes: a second claim in the same millisecond is refused, a sale must now be co-signed by the payer and carry a block time, and a failed pending sale no longer blocks Keep.

## How to verify

From `apps/web` run `pnpm exec vitest run test/checkout-app-issue.test.ts test/checkout-issue-funds.test.ts` and `pnpm exec vitest run test/checkout-session.test.ts test/checkout-public-session.test.ts test/checkout-public-swap.test.ts test/checkout-issued-transaction.test.ts test/checkout-migration-v3.test.ts test/checkout-swap-read.test.ts test/pack-routes.test.ts`.

## Community pages

Ana opens Ben’s page at revision 3. If Ben publishes revision 4 before Ana reserves, she must
open the link again, even for a spelling edit. This avoids selling a Pack Ben removed. Once
the Purchase is bound, the session keeps revision 3 and the original source. Unpublishing
or disabling the page only stops new reservations. Reports count delivered Purchases by
reservation date, including late deliveries, and use verified receipts for proceeds.

One Node origin owns a separate pages file beside the checkout file. Back them up together
with the purchase record. Drafts and published copies are separate. The page ID, owner,
network and mint stay fixed. Each edit checks the revision. A signature proves control of the wallet.
Saving, publishing and unpublishing also require current operator approval for that wallet,
site, network and mint. The origin binds each nonce to the approval window and checks it again
before writing. Renewal changes the window. Suspension or a new decision hides the previous
decision’s published revisions. Independent links from before verification keep their original
attribution. Draft and report reads still require the original owner. See the web README for
evidence and dispute handling. The operator can disable a page, mint or wallet. Images are decoded and re-encoded before storage.

The browser checks the signing origin, network, wallet, action, ID and exact payload digest.
The origin consumes a short-lived random challenge synchronously after signature verification,
before any write. A failed action needs a new signature. Restarting loses outstanding challenges.
Wallet recovery uses a distinct action to rotate a public session’s secret. It grants no App rights.

The App registry is optional for public sessions. A configured public origin enables community
pages and wallet recovery. Requests cannot choose the origin shown in a signing prompt.

### Canonical mint links

Ana follows one of two independent links for a mint. Both open the same mint URL.
Neither page becomes the public design until an approved creator explicitly publishes.
The origin marks that published copy as canonical and refuses a second live copy for
the same mint and network. A reset preserves the draft and a link marker. Older retired
links without that marker need evidence of publication in the visits or reservation
history. A never-shared draft ID alone cannot disclose the mint.

An active customization requires its ID and revision at checkout. A direct request
cannot bypass the selected Packs. A bound Purchase continues under its original
session. Historical reports stay scoped to the original page ID and wallet. A new
visit through an old button records the button source on the current page only.
This changes neither settlement nor payouts.

Before a cutover, inventory the origin's pages file read-only. Group by network and
mint, retain IDs, owners and revisions privately, and check older retired links against
visits and reservations. Keep the original databases together. No rows need migrating.

## Network stamps and checkout rollback

Checkout version 6 adds the App's look, its images and the trigger that fixes the
session's terms. Version 7 keeps those tables and stores the network in SQLite's
`application_id` header (KASD for devnet, KASM for mainnet). Creator pages do this
at version 1. Before adoption the schema must match its version and every row must
belong to the opening server's network. An empty unstamped file takes that server's
network. A foreign stamp or mixed rows prevent opening the file.

Each migration takes a verified snapshot at `<file>.vN.<UTC timestamp>.bak`.
The v6 snapshot precedes the network stamp. The developer branch's stamped v6
with v5 tables is incompatible and the server refuses it without migration.

A file at version 8 first drops the two payout tables of ADR 0019, keeping their rows (`apps/web/README.md`).

To return to main's version 6, [drain issued transactions](#rolling-back-issued-app-transactions)
through step 3, stop the origin and back up the live files together. Run this
statement by hand on the current checkout database before starting main.

```sql
PRAGMA user_version = 6;
```

Leave `application_id` intact. Main ignores it, so verify the configured network
before restarting. This keeps the current sessions and looks. The next version 7
start checks the stamp and rows and takes a new version 6 snapshot.

To return to code predating looks, restore the version 5 backup. Changing the
header to 5 leaves incompatible tables. The backup omits subsequent writes,
so preserve the live files and reconcile later activity before restoring traffic.
The creator page tables are unchanged and the old page reader ignores the header.
