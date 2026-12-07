# The client data cache

Every remote read a screen shows goes through one TanStack Query cache, made once per page by `DataProvider` in the
root layout. A screen never fetches a read the cache owns: `test/data-reads-only-in-cache.test.ts` fails when one
does, and names the read to use.

## Where a read is defined

One file per subject in this folder (`packs.ts`, `packPages.ts`, `markets.ts`, `splits.ts`, `positions.ts`,
`cards.ts`, `limits.ts`, `wallet.ts`, `purchases.ts`). Each read is a `queryOptions` (or `infiniteQueryOptions`)
factory named `<thing>Read`, holding its key, its fetch and its lifetime. A hook beside it (`use<Thing>`) gives
screens the shape they draw; a screen with other needs calls `useQuery(<thing>Read(...))` itself. The fetch function
stays a plain async function so the server and tests can call it too.

## How a key is named

- A read every visitor shares: its subject, then what picks it out. `["packs"]`, `["pack", code, "cards"]`,
  `["split-prices", code]`, `["splits", code, "filling"]`, `["split", address]`, `["markets"]`, `["market", address]`
  and its `["market", address, "history"]` (so invalidating a market refreshes its history), `["world-markets"]`,
  `["world-results", ...ids]`, `["loan-limits"]`.
- A Card's own reads: `["card", address, "info" | "picture" | "data" | "loan" | "buyback"]`; several Cards' offers in
  one request are `["buybacks", ...addresses]`, which also fills each Card's `"buyback"`.
- A read of one wallet's state starts with `walletKey(address)`: `walletRead(address, "usdc")` is `["wallet", address,
  "usdc"]`; likewise `"sol"`, `"claim"`, `"purchases"`, `"loans"`, `"owned"`, `"yours"`, `"sales"`, `"pm-holdings"`
  and `"pm-position", market, side`.

## How stale a screen accepts a thing

`SHOWN_FOR` in `client.ts` holds the spec's table "How stale may a screen be" and, with a reason each, the lifetimes
the table does not name. A read takes its `staleTime` (and its `refetchInterval`, when it is polled) from there. A
screen that needs fresher than the table passes its own `staleTime` beside the read: `useQuery({ ...packListRead(),
staleTime: 0 })`. A held answer is shown at once and refreshed behind it once it is older than that; a failed refresh
keeps the held answer. Polling is always a `refetchInterval`, never a timer of the screen's own.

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

## Tests

`test/helpers/dataRoot.tsx` has `createRoot`, `hydrateRoot` and `withData`, each with a fresh cache. `test/setup.ts`
lets the cache's updates through under a manual clock.
