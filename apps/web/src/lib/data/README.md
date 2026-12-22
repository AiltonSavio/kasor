# The client data cache

Every remote read a screen shows goes through one TanStack Query cache, made once per page by `DataProvider` in the
root layout. A screen never fetches a read the cache owns: `test/data-reads-only-in-cache.test.ts` fails when one
does, and names the read to use.

## Where a read is defined

One file per subject in this folder (`packs.ts`, `packPages.ts`, `splits.ts`, `rooms.ts`, `positions.ts`,
`cards.ts`, `cardLending.ts`, `capabilities.ts`, `limits.ts`, `wallet.ts`, `purchases.ts`, `coinRange.ts`, `tokenPacks.ts`,
`tokenTicker.ts`, `tokenVerdicts.ts`, `myTokens.ts`, `ribbon.ts`). Each read is a `queryOptions` (or `infiniteQueryOptions`)
factory named `<thing>Read`, holding its key, its fetch and its lifetime. A hook beside it (`use<Thing>`) gives
screens the shape they draw; a screen with other needs calls `useQuery(<thing>Read(...))` itself. The fetch function
stays a plain async function so the server and tests can call it too.

## How a key is named

- A read every visitor shares: its subject, then what picks it out. `["packs"]`, `["pack", code, "cards"]`,
  `["split-prices", code]`, `["splits", code, "filling"]`, `["split", address]`,
  `["attestor-capabilities"]`, `["loan-limits"]`, `["coins", "trending"]`, one coin's
  `["coin", mint, "range"]`, a token's Packs `["token", mint, "packs"]`, a token's price line
  `["token", mint, "ticker"]` and the tokens found by name `["token-find", words]` (case preserved for pasted mints), the tokens whose owner claimed a
  page `["tokens", "claimed"]`,
  one token checkout `["token-checkout", id]` and the colour a token's page takes from its logo
  `["token-logo-accent", image]` (keyed by the logo's address, not the mint: it is read from the picture, in the
  browser only).
- `roomsOpenRead()` uses `["rooms", NETWORK]` for Games availability. `roomRead(code, id, wallet, again, mode)`
  uses `["room", NETWORK, id, code, again, mode]` for a visitor and
  `walletRead(wallet, "room", NETWORK, id, code, again, mode)` for a Player; `again` is the finished room a rematch
  comes from, or null, and `mode` is the game asked for, a Mystery Pack Room or a Battle. `resultRead(id, wallet)` uses
  `["result", NETWORK, id]`, or `walletRead(wallet, "result", NETWORK, id)`, which also names the Player's own Seat.
  A null id requests the selected Pack’s terms and looks up the wallet’s live reservation. The lobby checks
  that lookup again before restoring a room the Player may have left. A link with a room id shows the cached
  room immediately while it refreshes. The lobby polls every four seconds. Invite secrets stay out of the cache.
- A Card's own reads: `["card", address, "info" | "picture" | "data" | "loan" | "buyback" | "origin"]` (`"origin"`:
  the checkout it was bought through, for any viewer: the Card's screen, which decides Borrow by `lendingOn`, and the
  ribbon of a screen that knows no checkout; the Card's screen hands its ribbon the Destination token it found,
  from `["token-checkout", id]` when the address names this Card's checkout, as the record counts a Card only once
  its delivery is finalized; an answer of none is never fresh and is asked again every 10 s for a minute); several Cards' offers in one request are
  `["buybacks", ...addresses]`, which also fills each Card's `"buyback"`.
- A read of one wallet's state starts with `walletKey(address)`: `walletRead(address, "usdc")` is `["wallet", address,
  "usdc"]`; likewise `"sol"`, `"claim"`, `"purchases"`, `"loans"`, `"owned"`, `"yours"`, `"sales"`,
  `"token-checkouts"` (the unfinished token checkouts Your Cards lists) and `"held-tokens"` (the tokens it holds, for My
  tokens on the Tokens page: `heldTokensRead` in `myTokens.ts`, whose `useMyTokens` orders them by the published pages).

## How stale a screen accepts a thing

`SHOWN_FOR` in `client.ts` holds the spec's table "How stale may a screen be" and, with a reason each, the lifetimes
the table does not name. A read takes its `staleTime` (and its `refetchInterval`, when it is polled) from there. A
screen that needs fresher than the table passes its own `staleTime` beside the read: `useQuery({ ...packListRead(),
staleTime: 0 })`. A held answer is shown at once and refreshed behind it once it is older than that; a failed refresh
keeps the held answer. Polling is always a `refetchInterval`, never a timer of the screen's own.

## Coming back to the tab

What a screen drew stays drawn while its reads are asked again; only what changed is drawn again. A tab return (and a
window's focus, `DataProvider`) asks again every read on screen older than its lifetime.

- The cache keeps the last answer while a read is asked again, and also the last refusal of a read that has no answer
  (`keepRefusalsWhileAskedAgain` in `client.ts`; TanStack Query alone puts such a read back to pending). A read is
  pending only until its first answer or refusal.
- So a screen draws its skeleton or "Reading…" only while a read `isPending`, never because it `isFetching` or
  `isStale`. An answer older than its lifetime stays drawn until the new one lands.
- A read that could not be answered (no network, a time limit, a 5xx) throws; it never answers "nothing". An empty
  answer replaces what is drawn, a failure does not. Only a real "there is none" (a 404) answers `null`.
- The Card screen asks for a verdict under `walletRead(player, "card-lending", card)` every 30 seconds.
  The five-minute Card record and the wallet list keep only the Card's own eligibility.
  Borrow waits for the first yes and stays visible during a background refresh until a refusal or failure.
  The ticket keeps the verdict it opened with.
- The Attestor must explicitly allow borrowing. A failed capabilities refresh leaves the previous answer in the
  cache, but disables Borrow on the Card until the next yes. Each trade ticket, Draw and Exit makes an
  independent request and puts its successful answer in the cache. The ticket keeps its own answer until closed.
- That is safe because no action decides from what is drawn: what it signs or quotes it reads fresh (below).
- `scripts/check-tab-return.mjs` holds the rule in a browser: every screen in `scripts/tab-return-screens.mjs` comes back
  three times with slow reads and fails if a skeleton shows or something drawn leaves. A new page goes in that list, or
  in its `NOT_RETURNED_TO` with the reason; `test/tab-return-screens.test.ts` fails until it does.

## How an action marks what it changed

- After the Player's own action, every read of the wallet, and the Cards' own reads and offers, are refreshed at once:
  `walletChanged(client, address)`, or `notifyFunded()` from the wallet, which does the same. Every transaction this
  page confirms (`sendAndConfirm`, `confirmSignature`) calls it already. An action whose transaction another party
  confirms (a rip, paid through the seller) calls `walletChanged` itself.
- A shared read an action changed: `client.invalidateQueries({ queryKey: <thing>Read(...).queryKey })`.
- An action never decides from a held copy. What it signs or decides is built from a fresh read: `client.fetchQuery({
  ...<thing>Read(...), staleTime: 0 })`, which also leaves the fresh answer in the cache.

## Before the wallet is back, and the Loan's screen

`useViewer()` is the connected wallet's address or, while the remembered wallet is still coming back, the address it
had: reads that need only an address start with it. Anything signed waits for the wallet.

The open Loan's own reader (`src/lib/loanModel`) keeps its reads and its schedule. On arrival, `useOpenLoan` hands it
the Loan, the Card's record and the wallet's balances the cache heard of in the last `SHOWN_FOR.loanArrival`, so it
does not read them again at once.

## The last visit, saved on the device

`savedVisit.ts` saves the shared list (`["packs"]`) and one wallet's Cards,
Loans, sales and USDC balance, with the records and pictures of that wallet's Cards and their batch of Buyback Prices.
`DataProvider` puts them back before any screen asks, once the page has taken over the server's markup; `SaveVisit`
saves a moment after a read lands and when the page is left. A read is saved only when `savedVisit.ts` names it: a new
read is not saved until it is added there, and nothing an action signs or decides on may be.

- What is restored is drawn at once and marked out of date (invalidated): any read of it, a screen's or an action's
  `fetchQuery`, goes to the network, whatever its lifetime. `shownFromSavedCopy(client, key)` says whether what the
  cache holds came from the device and has not been read again since. A screen asks `readShowsSavedCopy(client,
  result)` with its `useQuery` result instead: a fresh read that brings the saved answer back unchanged leaves the
  result's data as it was, and only the result's time tells the screen to draw again.
- The wallet's copy belongs to one owner: the connected wallet, or the remembered address while it comes back or after
  it did not answer. It is restored only for that address, removed on Disconnect and when a wallet no longer trusts the
  site, and replaced at once when another wallet is chosen. A copy saved by another build (`NEXT_PUBLIC_APP_BUILD`, set
  per build in `next.config.ts`) is discarded.
- Balances: `useUsdcBalance` returns this visit's amount as `balance`, the one an action decides on, and the last
  visit's as `saved`, which a screen may show marked as refreshing (the account dialog does).
- A Loan's own record (`["card", card, "loan"]`) and a Card's own Buyback Price (`["card", card, "buyback"]`, what its
  screen sells at) are never saved, and the open Loan's screen takes nothing from a saved copy (`handOver` in
  `useOpenLoan.ts`).

## Preloading the next screen

`src/lib/preload.ts` holds the rule, `preloadsInView`: a finger down, a pointer over or focus always preloads; being in
view for a moment (`SEEN_AFTER_MS`), and a known wallet's Cards on the home screen, only when the Player does not save
data and the connection is not 3G or slower. Each preload sits beside its reads, so a screen loads only what it
preloads: `preloadCard` and `preloadYourCards`
(`preload.ts`, loading the Card reads lazily). A link takes one with `usePreload` (`components/usePreload.ts`) and
`prefetch={false}`; the screen itself is fetched whole (`preloadScreen`), not only its shell.

## Tests

`test/helpers/dataRoot.tsx` has `createRoot`, `hydrateRoot` and `withData`, each with a fresh cache. `test/setup.ts`
lets the cache's updates through under a manual clock.
