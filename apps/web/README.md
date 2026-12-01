Phone-first web app: the pack, the Reveal and the live Card (tickets 11 to 13).

## Terms on mainnet

A mainnet build has no Terms page (it answers 404), and the borrow sheet shows no link to it, until `TERMS_APPROVED` is true in `src/lib/operator.ts` and the operator's name and email are set there. The draft line "Draft: not yet read by the operator." appears only while `TERMS_APPROVED` is false.

To preview the draft on a mainnet build, build with `NEXT_PUBLIC_NETWORK=mainnet NEXT_PUBLIC_TERMS_PREVIEW=1`. Never ship that build.

## Prediction markets

Borrow lists funded, standalone 12–48 hour markets from the wallet in
`NEXT_PUBLIC_PM_CREATOR`. Set it at build time. The creator signs the result after
the market closes. Publish the observation time, data source and tie rule before
opening a market. A winning outcome token claims one unit of market collateral.
Claims go to the wallet. Repayment and automatic sale keep their own Loan deadline.

Run the following in `apps/web`, with `PM_CREATOR_KEY_FILE` pointing at the
operator wallet and `PM_LOOKUP_TABLE` at our market table (see below). The
optional `PM_RPC_URL` must belong to the named cluster. Creation seeds the pool
in the same transaction, then adds the market to the table: a market not in the
table takes no bets. Additional funding is optional.

```sh
node scripts/pm-market.cjs devnet create 24 25 'Will the first finalized slot after close be even?'
node scripts/pm-market.cjs devnet fund "$MARKET" 5
node scripts/pm-market.cjs devnet resolve "$MARKET" yes
```

On devnet, fund the creator with Kasor's devnet USDC. For an independent sponsor
test, set `PM_SPONSOR_MUSDC=yes` and fund it with sponsor mUSDC instead. The Borrow
list only offers markets payable with the Loan currency. On mainnet use native
Circle USDC, substitute `mainnet` in the commands and set
`PM_AUTHORIZE_MAINNET=yes` for each approved operation.

### The borrow and the bet in one approval (ticket 46)

The Attestor puts the bet in the Draw's own transaction when the web server has
`PM_LOOKUP_TABLE` (our market table) beside `NEXT_PUBLIC_PM_CREATOR`. The Player
approves once: if the swap would pay less than the minimum the ticket showed,
the whole transaction fails and nothing is borrowed. A bet is borrowed for in one
approval or not at all: without the table, for a market not added to it, or for a
Card whose Draw leaves no room, the Borrow for that bet is refused with nothing
borrowed, since nothing on chain could tie a later swap to the Loan. Create the
table once per cluster and add every market after creating it, from
`apps/service` with the creator's key:

```sh
PM_CREATOR_KEY=creator.json pnpm pm-lookup-table devnet create --send
PM_CREATOR_KEY=creator.json PM_LOOKUP_TABLE=<table> pnpm pm-lookup-table devnet add "$MARKET" --send
```

`create` in `pm-market.cjs` runs `add` itself; run it by hand only for a market
created before ticket 46. `add` also creates the market's two fee accounts if
missing. A market's entries are usable from the next finalized slot.

On an open Loan whose market has a result, the Card shows it with one button: a
win takes the winnings and repays in one transaction; a loss opens the sale
now, so the change is the Player's the same day.

Budget 25 or 50 USDC for the initial pool and about 0.05 SOL for creation.
The Player needs SOL for swap fees and token account rent. A separate Player's
5 USDC purchase sends 0.05 USDC to the creator, 0.05 to the protocol, and 4.90
into the curve. The creator funds the pool at risk and can lose liquidity when
the market settles.

## Sharing and referrals

A repaid or sold Loan's receipt has Share. It opens a sheet with a 1200×675 PNG drawn in the browser, wide for X: the market, side and leverage, the PNL in large green or red type with its return on the amount borrowed, the entry and exit prices (a bet's stake and payout), the pulled Card and the Loan, and the Card's picture. A practice result and devnet are tagged on the image. The Player picks PNL, ROI or both. X, Telegram and WhatsApp open the platform's post with the words and the link (`NEXT_PUBLIC_SITE_URL` when set at build time, else the page's own address), the image copied to paste in; More opens the phone's share sheet with the PNG where the browser can share a file; Copy image and Download save it. `/dev/screens/share` (`?loss`, `?bet`, `?none`) shows the sheet on fixture data.

A visit with `?ref=<code>` (2 to 32 letters, digits, `_` or `-`) keeps the code in the browser for 30 days; a later code replaces it. The pack reservation and the borrow's attestation send it, and the server binds it to that Purchase, or to the hash of the attested Draw's message, in the file named by `REFERRAL_DB_FILE`. Without that variable no code is bound and nothing else changes. Every two minutes the server credits a rip once its Card is delivered to the wallet that reserved it, and a borrow once that exact Draw is finalized; a refunded or failed rip, and a Draw that never landed within an hour, are dropped.

To work out a period's payouts, run on the server that holds the file:

```sh
REFERRAL_DB_FILE=<file> pnpm exec tsx scripts/referrals-report.ts --from 2026-12-01 --to 2027-01-01
```

It prints each code's rips and what they paid, and its borrows, principal and assessed fees. The rev-share rate is not set in code. A Player can follow any link before buying, their own included, so a code proves which link the buyer came through, not who they are.
