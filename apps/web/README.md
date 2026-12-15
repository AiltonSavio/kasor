Phone-first web app: the pack, the Reveal and the live Card (tickets 11 to 13).

## Check a wallet

[Open the wallet preview locally](http://localhost:3000/check-wallet) or visit `/check-wallet` on the running Kasor site. Connect a Solana wallet or paste its public address, choose a Pack price or enter an amount, and check which tokens could cover the missing USDC. The preview reads mainnet balances, uses CoinGecko prices, liquidity and safety data, and shows Jupiter’s quoted spend and minimum USDC received. It works without a Loan or a signature. Start the web app with `pnpm dev`, with `COINGECKO_PRO_API_KEY` or `COINGECKO_DEMO_API_KEY` and `MAINNET_RPC_URL` (a mainnet RPC) in the server environment. The attribution symbol comes from the [CoinGecko brand kit](https://brand.coingecko.com/resources/brand-kit).

## RPC on mainnet

A mainnet build has no public RPC to fall back to, because the public endpoint rate-limits a real app's traffic. `next build` and `next start` stop with an error naming `RPC_UPSTREAM_URL` when neither it nor `NEXT_PUBLIC_RPC_URL` is set. Devnet keeps its public endpoint.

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
optional `PM_RPC_URL` must belong to the named cluster. Creation seeds the
market's reserves in the same transaction, then adds the market to the table: a
market not in the table takes no bets. Additional funding is optional.

```sh
node scripts/pm-market.cjs devnet create 24 25 'Will the first finalized slot after close be even?'
node scripts/pm-market.cjs devnet fund "$MARKET" 5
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

Creating a market (`pm-market.cjs create`, or `pm-operator.ts create`) runs `add`
itself; run it by hand only for a market created before ticket 46. `add` also creates the market's two fee accounts if
missing. A market's entries are usable from the next finalized slot.

On an open Loan whose market has a result, the Card shows it with one button: a
win takes the winnings and repays in one transaction; a loss opens the sale
now, so the change is the Player's the same day.

Budget 25 or 50 USDC for the market's starting reserves and about 0.05 SOL for creation.
The Player needs SOL for swap fees and token account rent. A separate Player's
5 USDC purchase sends 0.05 USDC to the creator, 0.05 to the protocol, and 4.90
into the curve. The creator funds the market's reserves at risk and can lose liquidity when
the market resolves.

### World preview on devnet

On devnet the Predictions list also shows a few markets World lists (single NBA and NFL games closing within two days, one
crypto round), marked "World · Simulated". World gives Kasor no key yet, so a bet on one is play money ($100 per wallet, kept
in the browser) and signs nothing. Prices and results are read from the same market on Polymarket through Jupiter's keyless
API (`src/server/worldSource.ts`, cached and spaced inside its limit); `src/lib/pm/worldSelect.ts` chooses the markets.
World's own API later replaces `worldSource.ts` and the chooser it calls. Mainnet shows none of this.

## Pack Split (ticket 77, devnet only)

Two to six Players split one Pack; the true Answer wins the Card (ADR 0006 and 0007). The Node server runs it when all
three are set, and shows the pack page's Split switch only then:

- `PACK_SPLIT_SERVER_KEY_FILE`: the server key that co-signs each split's prices and pays the runner's fees (the
  SplitConfig's `server`).
- `PACK_SPLIT_RECORDS_FILE`: the server's record of each split it signed; the buy tries and the confirmed outcomes sit
  beside it (`.tries.json`, `.outcomes.jsonl`).
- `PACK_SPLIT_LOOKUP_TABLE`: the table of the shared payment accounts (made by `scripts/pack-split-devnet.ts`). A pNFT,
  Legacy NFT or compressed confirmation also needs the handover's shared accounts in it (ADRs 0011, 0012): append them with
  `SERVER_KEY_FILE=<server key> PACK_SPLIT_LOOKUP_TABLE=<table> CONFIRM=send pnpm exec tsx scripts/extend-split-table-devnet.ts`.
  A compressed Card is read with the DAS API (`getAsset`, `getAssetProof`), so the server's RPC must answer them.

A split asks "How rare is it?" on every pack, and each pack type its own questions: Pokémon single or dual type,
region and type family; One Piece Straw Hat or not; Riftbound the champion's role; sports the era (ADR 0013, the table
`STOCK_QUESTIONS` in `src/server/packSplit/questions.ts`). They are priced from each pack's stated odds and its stock in `src/server/packSplit/pack-stock.json`, which counts
every tier's Cards and their insured value by each fact the questions ask about. A pack whose stated expected value has
moved 2% from its reading, whose tier holds 5% more or fewer Cards, or whose reading has no such counts, offers none
until it is read again: the server reads that pack itself
(one request a second, about a minute for 5,000 Cards, at most every ten minutes a pack), keeps the new reading beside
the split records (`.stock.json`) and logs it as `pack-stock-reread`; it alerts `pack-stock-stale` only when the
listing cannot be read or disagrees with what the pack states. `GET /api/split/prices?machine=` answers with the
reading in use (`stock`), so a split's prices can be checked. `pnpm exec tsx scripts/read-pack-stock.ts devnet`
refreshes the recorded readings (about ten minutes). `GET /api/split/mine?player=` lists the splits a Player holds an Answer in, for the rows on Your Cards.

On mainnet both the route and the runner stay off. One runner per server key on a machine (a lock in
`~/.local/state/kasor`). Checks on devnet with two funded throwaway keys:
`scripts/pack-split-devnet.ts` (the whole split from a script, `BASE_URL` to go through a running server) and
`scripts/check-pack-split.sh` (two browsers: one Player must see Yours and the other Not this time).

## Daily operator workflow

A market's title holds its whole rule, and `src/lib/pm/rules.ts` turns a title back into the rule text, data source and a link to check it (the markets route puts it on each market as `rule`). Two templates exist: pack sales in USD over a UTC day, and packs bought over a UTC day. The data is read by `src/lib/pm/sources.ts`, so the answer is never typed in. The words: a market's outcome is *resolved*; *Settle* is only the Card sale (see `GLOSSARY.md`).

Run in `apps/web` with `PM_CREATOR_KEY_FILE` and `PM_LOOKUP_TABLE` set (mainnet also needs `PM_AUTHORIZE_MAINNET=yes`; mainnet markets wait for ticket 16):

```sh
# open a market 12 to 24 hours before its data is complete (25 USDC seed by default): a day's market opens between 00:00 and 12:00 UTC of that day
pnpm exec tsx scripts/pm-operator.ts devnet create volume 2026-12-05 250000
pnpm exec tsx scripts/pm-operator.ts devnet create count 2026-12-05 3000

# resolve one market, or every closed market of the creator (safe to run from a timer every few minutes)
pnpm exec tsx scripts/pm-operator.ts devnet resolve "$MARKET"
pnpm exec tsx scripts/pm-operator.ts devnet resolve-due
```

- Pack sales and pack counts read Collector Crypt's USDC treasury account (mainnet `D9CEog…uzQZk`, devnet `9ZSgA3…t7Jq`). A pack purchase is a successful transaction with a memo ending in `:open` that raises the account's USDC balance by at least $25, the cheapest pack the app lists (`MIN_PACK_USDC`); a transaction that only names the account, adds nothing, adds dust or pays out (`:buyback`) is not a purchase and is skipped. Sales and count use the same rule. A day is 00:00 to 24:00 UTC by block time, finalized, and "more than" means strictly more. A day holds tens of thousands of transactions on mainnet: the data calls are paced 350 ms apart and retried up to 30 times (waits grow to 15 s), which gets a devnet day through the public endpoint, but a full mainnet day (tens of thousands of `getTransaction` calls) needs `PM_DATA_RPC_URL` set to a dedicated RPC.
- To check a day by hand: the market's "Check it" link goes to Solscan with that account's USDC transfers for that UTC day asked for (`activity_type=ACTIVITY_SPL_TRANSFER`, `token_address` the USDC mint, `block_time[]` the day's start and end). The exact reproducing query is printed by `resolve`: `getSignaturesForAddress <account>` (finalized, newest first, paged with `before` until a block time before the day starts), keep each transaction without an error whose memo ends in `:open`, then `getTransaction` (jsonParsed, finalized) and compare the account's USDC `postTokenBalances` and `preTokenBalances`; keep the ones that rose by 25 USDC or more.
- The list shows each market by a short title and category (`src/lib/pm/display.ts`): a template market's come from its template, and `create` prints them. A market no template wrote shows its question cut short unless it has an entry in `SHORT_TITLES_BY_ADDRESS` there; add one when opening such a market (an event market's come from `events.json`). The on-chain question and rule never change.
- To test a bet and its Claim without waiting a day (devnet only): open a QA market on a day whose data is complete, `create volume <yesterday> <threshold> --qa-minutes 15`, and run the app with `NEXT_PUBLIC_PM_QA_MARKETS=on`, which lets the list, the market's screen and the bet take a market of ten minutes or more. Pick a threshold whose answer is certain (sales above $10,000,000 is No) so the test bet wins. After it closes, `resolve-due` resolves it (set `PM_DATA_RPC_URL` to a dedicated endpoint; the public one rate-limits), and Your bet offers Claim. Never on mainnet: the setting is ignored there.
- `create` takes the market's length from the chain's clock and refuses a laptop clock more than 60 s away from it (the SDK dates the end by the laptop's clock). A template market lasts 12 to 24 hours.
- `resolve` waits until the chain's finalized clock is 120 s past both the market's end and the moment its data is complete (it never refuses a market for closing early; it waits), prints the numbers and the exact query before it signs, and skips a resolved market. `--manual yes|no --evidence "<https url> <what it shows>"` is only for a title no template wrote; a template market always resolves from its data.
- Event markets (devnet only): a market on a dated official event (a banlist change, a tournament's winner, a set's first previews) is opened with `create event` and lasts 12 hours to 31 days. It is listed only once its address is in `src/lib/pm/events.json`, which holds its short title, rule, the official page's name and its link (the screen's "Check it"); a market not in that table and over 48 hours is not listed. `create event` prints the line to add. When it closes, read the official page and answer with `--manual`, naming the page and what it shows; the JSON output keeps it as `evidence`:

  ```sh
  pnpm exec tsx scripts/pm-operator.ts devnet create event --until 2026-12-31T00:00:00Z \
    --short "One Piece banlist changes by Dec 31?" \
    --rule "Yes if Bandai's site shows a new list change announced from 2026-12-08 to 2026-12-30 ... Otherwise No." \
    --source "Bandai's official One Piece Card Game banned and restricted list" \
    --url https://en.onepiece-cardgame.com/rules/restriction/ \
    "Will One Piece's banned or restricted list change before Dec 31?"
  pnpm exec tsx scripts/pm-operator.ts devnet resolve "$MARKET" --manual no \
    --evidence "https://en.onepiece-cardgame.com/rules/restriction/ latest change announced November 17, 2026; none announced Dec 8 to 30"
  ```
- `resolve-due` resolves what it can, prints why it skipped the rest, and exits non-zero if any market failed. The signature is printed before the transaction is sent, so check it before repeating a command that stopped half way.
- `create ... --qa-minutes 12` (devnet only) opens a short market for testing the resolve path. It needs a day that is already complete, and the program takes nothing shorter than 10 minutes. The app does not list it (a market under 12 hours is not offered).
- Not built: a SOL price template (no price source that needs no API key) and a Grail or Epic pull template. Its only source is Collector Crypt's own API, not data anyone can check on chain.

Devnet keeps a market open with two systemd user timers (ticket 153); mainnet markets stay a step Ailton authorizes (ticket 16).

- `pm-operator.ts devnet daily` opens today's markets (UTC day of the chain clock) from both templates, one per template that has none, with the median of the last 7 days rounded to two figures (fixed 100 USD and 5 packs when no recent day sold anything), seeded with 25 USDC each. It runs hourly and is safe to repeat: a template that already has a market today is skipped. A day's market lasts 12 to 24 hours, so it cannot open before 00:00 UTC, and the first run after midnight leaves a gap of at most a few minutes after the previous day's market closes; after 12:00 UTC it opens nothing. If the recent days cannot be read it warns and uses the fixed thresholds. A failed creation prints `DAILY FAILED <kind> <day>: <reason>` and exits 1, so the unit shows as failed (`systemctl --user --failed`) and the line is in `journalctl --user -u pm-daily`.
- `resolve-due` runs every 5 minutes.
- The creator spends 50 USDC (two 25 USDC seeds) and about 0.07 SOL of rent a day. Each `daily` run first logs `FUNDS <creator> holds … USDC (N days) and … SOL (N days)`. On devnet, under 3 days of USDC, it mints itself up to 10 days from the devnet USDC faucet (`src/server/pm-funds.ts`); mainnet, and the sponsor's devnet currency, never mint. SOL cannot be minted (devnet's RPC airdrop is closed), so under 7 days of SOL, or USDC the faucet could not top up, it logs `LOW FUNDS: … Send SOL to <creator>.` and goes on. A daily cloud check reads the same balances and today's markets from public endpoints and leaves Ailton a Gmail draft when either is short (ticket 172).

```ini
# pm-daily.service (pm-resolve-due.service is the same with `resolve-due` and its own Description)
[Unit]
Description=Open today's devnet prediction markets

[Service]
Type=oneshot
WorkingDirectory=%h/kasor-origin/apps/web
Environment=PM_CREATOR_KEY_FILE=%h/.local/state/kasor-sandbox/pm-creator.json
EnvironmentFile=%h/.config/kasor/pm-operator.env
ExecStart=/usr/bin/env pnpm exec tsx scripts/pm-operator.ts devnet daily

# pm-daily.timer (pm-resolve-due.timer: OnCalendar=*:0/5)
[Timer]
OnCalendar=*-*-* *:01:00
Persistent=true
```

`pm-operator.env` holds `PM_LOOKUP_TABLE`, `PM_RPC_URL` and `PM_DATA_RPC_URL` (no key). The key file is passed by path and never printed.

## Sharing and referrals

A repaid or sold Loan's receipt has Share. It opens a sheet with a 1200×675 PNG drawn in the browser, wide for X: the market, side and leverage, the PNL in large green or red type with its return on the amount borrowed, the entry and exit prices (a bet's stake and payout), the pulled Card and the Loan, and the Card's picture. A practice result and devnet are tagged on the image. The Player picks PNL, ROI or both. X, Telegram and WhatsApp open the platform's post with the words and the link (`NEXT_PUBLIC_SITE_URL` when set at build time, else the page's own address), the image copied to paste in; More opens the phone's share sheet with the PNG where the browser can share a file; Copy image and Download save it. `/dev/screens/share` (`?loss`, `?bet`, `?none`) shows the sheet on fixture data.

A visit with `?ref=<code>` (2 to 32 letters, digits, `_` or `-`) keeps the code in the browser for 30 days; a later code replaces it. The pack reservation and the borrow's attestation send it, and the server binds it to that Purchase, or to the hash of the attested Draw's message, in the file named by `REFERRAL_DB_FILE`. Without that variable no code is bound and nothing else changes. Every two minutes the server credits a rip once its Card is delivered to the wallet that reserved it, and a borrow once that exact Draw is finalized; a refunded or failed rip, and a Draw that never landed within an hour, are dropped.

To work out a period's payouts, run on the server that holds the file:

```sh
REFERRAL_DB_FILE=<file> pnpm exec tsx scripts/referrals-report.ts --from 2026-12-01 --to 2027-01-01
```

It prints each code's rips and what they paid, and its borrows, principal and assessed fees. The rev-share rate is not set in code. A Player can follow any link before buying, their own included, so a code proves which link the buyer came through, not who they are.

## Token verdicts from CoinGecko (ticket 111)

`GET /api/tokens/verdicts?wallet=<mainnet address>&due=<USDC base units>[&currency=brl][&locale=pt-BR][&cover=whole]` answers what the
wallet is short (what is due less the USDC it holds; with `cover=whole`, all of it, for a Pack Split seat paid with a token) and, for every other token it holds, its value and whether it can
pay that gap: **can pay**, **thin market** or **can't pay**, with a reason in plain words and, where it can pay, about how
much of it the gap takes and what that costs in the Player's currency. It reads the wallet on mainnet (SOL and both token
programs, three RPC calls, through `MAINNET_RPC_URL`, else a mainnet build's own RPC; a devnet build without it answers 503) and is read-only on every build. Ten asks a minute from
one address.

CoinGecko supplies every number: each token's price and liquidity (`/onchain/networks/solana/tokens/multi`, 30 a request), its
safety flags and pools (`/onchain/networks/solana/tokens/{address}/info` and `/pools`, read only for a token that passed
every earlier rule, the 25 most valuable first) and USDC's price in the Player's currency (`/simple/price`). The server
holds the keys and the browser never sees them:

- `COINGECKO_PRO_API_KEY`: the Analyst key, asked first.
- `COINGECKO_DEMO_API_KEY`: the free Demo key, asked when the Analyst key is missing, refused, over its limit or down.
  CoinGecko's on-chain endpoints refuse requests with no key, so with neither key the route answers 503.

Answers are kept a minute (prices, markets) or five (safety checks); a failed read is never kept. After a production
build, `RPC_UPSTREAM_URL=… COINGECKO_PRO_API_KEY=… COINGECKO_DEMO_API_KEY=… node scripts/check-client-secrets.mjs` fails
if a client chunk holds either key, its variable's name or CoinGecko's key headers.

Amounts in dollars are USDC at face value (12.20 USDC short reads $12.20); other currencies convert at USDC's price in
them; `dueLocal` is the whole amount due in the Player's currency. A wallet's first 90 tokens are priced, SOL first, in the order RPC lists them; `notListed` counts the rest.

The rules, in order (`src/lib/tokenVerdict.ts`, `THRESHOLDS`); the first that fails decides:

| Rule | Verdict |
|---|---|
| CoinGecko has a priced market for it | can't pay: "No market trades it." |
| The Player's account for it is not frozen | can't pay |
| Worth the gap and 3% more (the swap's 1% slip limit, its fees, the price moving before approval); SOL keeps 0.02 for fees | can't pay |
| Its safety checks were read (only the 25 most valuable candidates are) and are published | can't pay |
| Its oldest listed pool opened at least 72 hours ago (the oldest, not the top: new pools claiming billions pair with SOL and USDC every hour) | can't pay |
| Ten wallets hold at most 80% | can't pay |
| Its creator can no longer mint more of it, unless CoinGecko's trust score is 70 or more | can't pay |
| Its creator can no longer freeze it, unless CoinGecko's trust score is 70 or more | can't pay |
| CoinGecko's trust score (`gt_score`) is at least 50 | can't pay |
| At least 500 wallets hold it | can't pay |
| Selling the gap moves the price at most 5%, estimated against its largest listed pool as a constant-product pool (`gap / (reserve / 2 + gap)`; a token whose pools were not read, SOL and USDT, against all its liquidity) | can't pay |
| ... and at most 1% | thin market |
| Otherwise | can pay |

SOL and USDT skip the safety rules: exchanges hold most SOL and new pools pair with it every hour. CoinGecko's honeypot flag is
not a rule: it answers "unknown" for every Solana token. A mint or freeze authority does not stop a Player selling a token in
the same transaction, but a creator who keeps one can dilute or lock the token, so it refuses a token CoinGecko trusts less
than 70; bridged tokens keep a mint authority (Wormhole's WETH, trust 79) and still pay. A field CoinGecko leaves out (the
Demo plan, a new token) is judged without: its rule passes. The exact slip comes from the swap quote, not from here. Screens
that show these numbers carry "Powered by CoinGecko API", linked to https://www.coingecko.com/en/api with
`?utm_source=kasor&utm_medium=referral` (the report's `attribution`).

## A token's Packs

Search and paste open `/?token=<mint>` for the exact Solana mint. The automatic page reads CoinGecko identity
and the ordinary Pack catalogue independently. It works without a wallet or creator. Rip opens checkout for
the selected mint and Pack. A route expiring does not change the Pack price or remove it from the carousel.
Checkout explains restrictions before payment and offers USDC and, where supported, the selected token.
Older `/tokens/<mint>` and published `/token-pack/<id>` links resolve to the same mint URL.

- `GET /api/tokens/find?q=<words or mint>`: CoinGecko's pool search (`/onchain/search/pools`, first page, kept a minute),
  every token whose name or ticker holds the words, on any network. Solana's come first and only they link to their
  Packs; a token of the same name on another network says where it is. Tokens CoinGecko lists as a coin
  (`coingecko_coin_id`) come before those it does not, then the money in the pools found: a copycat's pool can claim
  hundreds of millions. A pasted mint is looked up directly.
- `GET /api/tokens/<mint>`: the token's identity (`TokenIdentity` in `src/lib/tokenPack/token.ts`), kept a minute by any
  cache; `404 UNKNOWN_TOKEN` when CoinGecko lists no market at that address, `400 INVALID_MINT` for words that are no
  address.
- `GET /api/tokens/<mint>/packs`: every Pack of the screens' list judged by `packEligibility`
  (`src/server/tokenPack/eligibility.ts`). `tokenPackEligibility.forPack(mint, code)`, `.openPacks(mint)` and `.anyOpen(mint)` in
  `src/server/tokenPack/runtime.ts` share the same verdicts and caches with checkout.
  The payment step checks eligibility again.

All three return `503 PRICES_UNAVAILABLE` when CoinGecko cannot be read, the server has no key, or a known mint
lacks decimals, and `503 NO_PRICE` when CoinGecko lists the mint with no price (nothing has traded it lately); the
identity's `NO_PRICE` carries the token's name, ticker and logo as `token`. The three share one limit of 30 requests per minute from one address across
instances through `sharedLimiter`. The browser preserves the exact case of pasted mints, retries a cold catalogue
and stops showing eligible rows on the older verdict screen when checks expire or a refresh fails.

A Pack list older than `CATALOGUE_REFRESH_AGE_MS` (50 s) is rebuilt inside the request before a token's Packs are judged on
it (`freshCatalogue`, `readFreshCatalogue` in `src/server/catalogueStore.ts`): the visitor handed the rebuild builds it, any
other waits up to 15 s for that build. A Player is never refused only because nobody read the list in the last minute; the
refusal remains only when the rebuild fails, and then says to reload the page in a minute. On the token page a Rip that meets
a refusal asks the server again before showing it.

**When the page opens no Pack.** A token without a price, an unknown address or a failed read keeps the token's
header (mark, name, mint; "Unknown token" under a plain mark when CoinGecko lists none), with the reason and Find
another token under it. A chip and price that match no Pack say what is missing and offer the nearest filters that
show one (`nearestChoices` in `src/lib/packFilter.ts`: the chip at its closest price, the price in the first other
franchise that has it) and See all Packs. Fixtures: `/dev/token-page/<no-price|unknown|empty-filter>`
(`ui-baseline --only '^token-page-'` for phones; `BASE_URL=<server> [SHOT_DIR=<folder>] node
scripts/check-token-unavailable.mjs` also holds 1440x900 and presses each choice).

**The ribbon after a rip.** The Card's screen gives its ribbon the Destination token it found (`useCardOrigin`'s
`destination`: the checkout in the address when it is this Card's, else the Card's record), so a rip from a token's
page lands with the token on the ribbon even before the record counts the Card (it does once the delivery is
finalized). A screen that knows no checkout reads the record itself (`useRibbon({ card })`). On a token page rip the
Card's back carries the token's logo in its circle, cut round as the Pack's medallion draws it (`drawLogoDisc`); a
Pack bought for USDC keeps the empty circle. In a real browser: `BASE_URL=<devnet server with the checkout, or beta>
[MINT=<a priced token>] [VIEWPORT=390x844|1440x900] [SHOT_DIR=<folder>] node scripts/check-ribbon-after-rip.mjs` rips
twice (Skip, then the full reveal) and answers the Card's record `{ origin: null }`, as the server does before
finalization (`HOLD_RECORD=0` lets the real answer through); it spends two Packs from the starter drip.

**How a pair is judged**, the first rule that fails deciding:

| Rule | Verdict |
|---|---|
| The token and USDC prices and the Pack catalogue are under a minute old, measured from request start | Unavailable ("try again"; for the catalogue, which the request rebuilds itself, "reload this page in a minute") |
| CoinGecko reports trading activity in the last 24 hours (`volume_usd.h24` above 0) | Unavailable: its price is stale |
| For swaps, positive reported reserves and CoinGecko's safety checks, as for paying with a token (the table above; a low trust score reads "too low to swap into") | Unavailable |
| The Pack has a price, buyback terms, tier odds summing to one and stock in every pullable tier | Unavailable: the Pack is empty |
| Kasor has a stock reading that still describes the Pack, by Pack Split's `stockIsCurrent`: each tier starts where it did and holds within 5% of the Cards read, and the tiers give the Pack's stated value within 2% | Unavailable until it is read again (the stock keeper is asked, as the pack list does; a server without the keeper only reports it) |
| The destination is USDC | Available: the sale pays USDC, nothing is swapped |
| Jupiter answered (not 429 or 5xx) and its routes were quoted under a minute ago | Unavailable ("try again") |
| Within this Pack’s range, each quoted unit price before impact is within 5% of CoinGecko’s unit price | Unavailable: one of the two is wrong |
| The Pack's own price buys the token within the impact limit | Unavailable |
| Every sale the Pack can give, up to its largest tier's top Buyback Price, buys the token moving its price at most 5% (`THRESHOLDS.maxImpact`, Jupiter's `priceImpactPct`) | Limited: the sales above the largest that passes, their chance (the odds of every tier whose top is above it) and what the Player keeps instead: the Card, or its USDC |
| Otherwise | Available |

No limit is new: the minute is CoinGecko's own market cache, 5% is the most a swap may move a token's price when paying with
it, 5% and 2% are the counts and value Pack Split prices stock by, and 24 hours is Pack or Pump's stopped coin. A Pack
whose own price can't be bought is Unavailable, not Limited: the spec judges the Pack price first, and a token that can't
be bought for $25 has no route worth offering. Each is tested on both
sides in `test/token-pack-eligibility.test.ts` and `test/token-pack-routes.test.ts`, including a shallow market
that quotes $25 and refuses $500.

**Quotes are bounded.** For Packs with current stock, `createRouteReader` deduplicates the Pack prices and the
top Buyback Price of each pullable tier. The stock reader has counts and means. A tier ceiling gives a
conservative upper bound, which can exceed the most valuable Card currently in stock. For a large catalogue,
the reader first probes Pack prices and binary-searches the upper bound. It then checks intervening sale sizes
in order. The first refusal limits the supported range. Each check asks for at most 12 new quotes. A Pack with
checks still pending remains Unavailable. The screen checks again after five seconds, reusing fresh samples.
Conversion still needs a fresh quote for the exact sale proceeds.

For example, at $0.001 per token, a $25 quote with zero impact returning 23,750 tokens implies a unit price
of $0.00105263, or 5.26% above the reference. The pair fails the 5% divergence check.

The server asks Jupiter for ExactIn quotes from USDC to the selected mint. A usable answer must match both mints
and the input amount, carry a route, have a positive minimum no greater than the output and report a finite impact.
The server shares concurrent checks and caches public quotes for a minute. Busy or incomplete responses are retried
on the next check. These requests contain no wallet or private quote.

**Devnet** has no swap market: the routes and prices are mainnet's, judged against devnet's Packs, and the report says
`swapsLive: false` ("Prices and swap routes are read from Solana mainnet. On devnet no sale is swapped."). The screens
carry CoinGecko's lockup, as below.

## Pack or Pump (ticket 178)

What $25 did in a pack beside what $25 did in new Solana coins, on its own screen (`/packs/<code>/pack-or-pump`, opened by
the line under a pack's actions). Nothing on it is bought or swapped; it only reads.

- **The coins** (`src/server/packOrPump/rule.ts`, one function per step, tested on CoinGecko answers recorded on
  2026-12-10): every Solana coin that traded at least $10,000 in its launch hour, bought at the close of that hour and sold
  at the close of the hour 72 hours later, priced from its launch pool or, once it moved, from the pool it trades in now. A
  coin whose token has under $1,000 of liquidity left across its pools is gone: $0. A new pool of an older coin is left
  out. The board reads the coins launched in the week before the newest it could measure, shows the middle result
  ("typically back", never an average: one coin moves an average by thousands of percent) and up to three real coins a
  band.
- **The pack** (`packSide.ts`): every Card the pack holds, weighted by its tier's stated odds, at its instant buyback.
- **The job** (`scripts/pack-or-pump-job.ts`, a round every five minutes from a timer): it keeps a recording of new coins
  in `PACK_OR_PUMP_DIR` and the board in `board.json` there, so the screen never waits on CoinGecko. Its recorder reads
  `new_pools` (about the last five minutes of launches) once in each hour, each four hours on the Demo plan's 10,000
  credits a month, at a minute drawn at random, so its slices fall evenly across the hour and a coin is bought as long
  after launch as the rule's average. It keeps a pool once its launch hour is over if it traded the floor in its first
  six hours, and measures it 73 hours after launch. With the Analyst key (`COINGECKO_PRO_API_KEY`, until 2026-12-31) it
  also reads the megafilter's newest launches of each hour 73 to 168 hours old and measures them at once: they fill the
  board until the recorder holds 100 coins of the window, never beside them (the screen says which). Once the Analyst
  key is refused, the read is asked again with the Demo key, and rounds stay on the Demo key for a day before trying the
  Analyst key again. A token CoinGecko leaves out of its answer is asked again later, never counted as gone (CoinGecko
  answers a gone token with its drained pools). Once a day it reads each offered pack's listing from Collector Crypt
  (one page every two seconds).
- **One coin** (`src/server/packOrPump/coinRange.ts`, `src/server/coinRangeRoute.ts`): chips for the coins of
  CoinGecko's trending Solana pools and an address field set the pack beside one coin (`?coin=<mint>` on the screen's address). `GET /api/coins/<mint>/range`
  reads the token with its top pools, takes the deepest, reads its last 721 hourly candles in dollars (the newest is the hour still open, never measured) and measures
  every hold of 72 hours: in at an hour's close, out at the close 72 hours later, an hour with no trade keeping the last
  close. It answers the worst, the middle and the best, how many holds and how many hours they came from (under 720: the
  screen says how many days), or `too-new` under 78 hours (fewer than six holds, no figures), `unknown` (CoinGecko knows
  no token there), `no-pool`; CoinGecko down is a 503 with its own sentence. A range is kept an hour (an address with no coin
  or no pool ten minutes), each visitor is limited to 10 range reads a minute like the token verdicts, and the edge
  shares both answers. `GET /api/coins/trending` (kept ten minutes) offers only coins it can measure: one per coin, a
  pool open at least 79 hours, at most ten measured (each kept like any range), the first six that are, each answered
  with its range so a chip draws at once. The pack side adds its top pull (`best`). Moving between packs and coins
  changes the address in place (`history.replaceState`), never the screen; with a server up,
  `BASE_URL=<server> node scripts/check-pack-or-pump-moves.mjs` checks that at 1440x900 and 390x844. From 1024 px wide
  the screen sets the pack and every trending coin in one table (`CoinTable`: worst, typical and best for the pack's
  price, a strip per row on one scale, Rip in the pack's row, a pasted coin that is not trending first among the coins);
  a coin's row is the link that compares it, and its full comparison follows the table. A phone keeps the chips. On mainnet,
  a compared coin the wallet holds with a "can pay" verdict makes Rip open the token sheet on it, paying the whole pack.
- **The server** that holds the board answers `GET /api/pack-or-pump` from `PACK_OR_PUMP_FILE`; the Worker passes the route
  to it. The board is dated at CoinGecko's last answer: over 26 hours old it is shown as stale with its date. No board,
  or under 30 coins, shows the pack side alone.

The screen never says a pack is safer: both are bets, and a pack has a floor. CoinGecko's attribution is the same lockup
as below.

## Rip with a token you hold (ticket 112, mainnet only)

A Player whose USDC is short of a Pack's price still sees **Rip · $25** (Ailton, 2026-12-02: the button always says Rip), with
"$12.80 USDC · any token you hold pays the rest" under it; Rip then opens the sheet (the gap as one figure, the tokens as picker rows with CoinGecko's picture of each, then the quote as a receipt). On devnet the button says
"Need $X more" as before: devnet USDC has no market. The token page's Rip follows the same rule (`ripAction`), and also says
"Need $X more" on mainnet for a USDC destination, where there is no token to pay with. A short Rip opens no checkout. The sheet (`components/TokenPaySheet.tsx`) reads the verdicts above in
the browser language's currency (`playerCurrency`), lists the tokens with "can pay" first and quotes a pick through Jupiter's
free Swap API (`lite-api.jup.ag/swap/v1`, no key, called from the browser; `src/lib/tokenSwap.ts`):

- **Exact-out first**: the gap to the unit, spending at most the quote's threshold. Where Jupiter has no exact-out route,
  **exact-in** from the verdict's estimate and 3% more, raised (three tries) until the least it pays covers the gap; the rest
  stays in the wallet as USDC.
- 1% slippage. A quote that would spend more than the wallet can (SOL keeps 0.02) or moves the price more than 5% is refused,
  with the reason beside the token. Jupiter turning a request away (429, 5xx) reads as busy, never as "no route".
- Jupiter builds the swap's transaction; it is refused unless the Player is its only signer and pays its fee.
- CoinGecko attribution follows its brand guide: the official CoinGecko API lockup for dark grounds (`public/coingecko-api.svg`,
  from CoinGecko's Brand Kit, unaltered) with "Data powered by" beside it, linked to its API page.

Then two approvals (Ailton, 2026-12-02): the swap, and once it has confirmed, the Pack's own payment exactly as with USDC
held. A swap that fails, expires or is declined pays nothing (`swapThenRip` in `src/lib/tokenPay.ts`); one whose
confirmation is lost may have landed, so no payment follows and the Player is told to check their USDC. If the swap lands
and the Pack payment does not, the USDC stays in the wallet and Rip pays with it.

Fixture screens: `/dev/screens/pack-page-other-token` and `/dev/screens/token-pay-<state>` (`loading`, `list`, `refused`,
`none`, `quoting`, `quote`, `thin`, `approving`, `failed`, `unknown`, `error`), from `test/fixtures/token-pay.ts`.

## Repay with a token you hold (ticket 113, mainnet only)

A Player short of a Loan's debt taps Repay (the button reads "Repay ($30.30)", Ailton 2026-12-02); on mainnet it opens the same sheet, with "$8.00 USDC · any token you hold
pays the rest" under the button and the Loan's words (owed, You owe, Swap SOL and repay). Unlike a pack, whose payment arrives
signed by its seller, the Repay is built here, so the swap goes in front of it in **one transaction and one approval**
(`swapRepayBytes` and `repayWithSwap` in `src/lib/exits.ts`): either both land or neither does.

- Jupiter's `/swap-instructions` (`swapInstructions` in `src/lib/tokenSwap.ts`), refused unless only the Player signs.
- One compute budget for both (the SDK Exit builder's `withOneBudget`): the swap's measured units and the Repay's own
  limit (pNFT, legacy) or 150,000 for a Core Repay, which sets none; the swap's priority price spread over all the units, so the
  priority fee stays the one Jupiter set for the swap (at most 0.001 SOL).
- The route is capped at 40, then 30, then 24 accounts until the transaction fits 1,232 bytes (`fitSwap` in `src/lib/swapFit.ts`); the quote shown
  is the one that fits. Jupiter's lookup tables are read from the chain; ours (Core's settle table, the pNFT table) are added
  where they can be read.
- It runs inside the Loan screen's own Repay wait and receipt.

On a local mainnet fork (`scripts/check-swap-repay-fork.ts`: the program devnet runs, a Core Card's Loan owing 20.20, the Player
holding 8 USDC, built by `swapRepayBytes` itself with the app's reads pointed at the fork): with SOL (exact-out) 982 bytes, with
mihao (`INPUT=mihao`, Token-2022, exact-in) 957 bytes and 0.388 USDC left in the wallet, both at the first cap; each time the
Pool got 20.20, the Loan closed and the Card came back. A pNFT or legacy Card's Repay behind a swap has not been run (ticket 110
measured its sizes: it fits only with our pNFT table).

Fixture screens: `/dev/forfeit/repay-token`, `repay-token-list`, `repay-token-quote`.

## Pay a Pack Split seat with a token you hold (mainnet only)

The seat screen keeps its payment row as it is (Wallet, then the Cards that can borrow the price); while Wallet is picked, a
text link above the confirm button, **Pay with another token ›** (Ailton's pick T4, 2026-12-10), opens the same sheet titled
"Pay your seat with a token". A picked Card borrows the seat's USDC instead, so the link is not offered under it; a wallet short
of the price can still be picked there (`shortWalletPays` on `PayWith`), as a token pays the rest. The seat keeps its USDC price: the sheet covers all of it with the token (`cover=whole`), whatever USDC the wallet holds,
and shows it in the Player's currency, in the token (the live quote) and as "6.95 USDC seat".

- **A member** joining a filling split: the swap and `join_split` in **one transaction and one approval**
  (`swapSeatBytes`, `fitSeatQuote`, `seatTransaction` in `src/lib/packSplit/tokenSeat.ts`; `swapAndSeat` in `src/lib/tokenPay.ts`): the swap's
  measured units plus 60,000 for the seat in one budget, the route capped at 40, 30, then 24 accounts until it fits 1,232 bytes.
  Either both land or neither does.
- **On a shared split's page** (`/splits/<address>`, where an invite lands), "Pay with another token ›" sits under Share invite;
  it asks the Player to tap a free seat, which then opens the sheet for that seat's price instead of taking it in USDC
  (`SplitRunningWithToken` in `components/SplitPage.tsx`).
- The quote the sheet shows is already fitted beside the seat (`fitSeatQuote`), and the seat's transaction is built from that
  same quote on a fresh blockhash (`seatTransaction`), so the Player signs what they saw.
- **The opener** of a new split: the swap, then the server's co-signed `open_split` (two approvals, `swapThenRip`'s order), since
  `open_split` alone is 768 bytes. A swap that may have landed opens nothing; an open whose answer was lost says so and
  does not tell the Player the USDC is still in their wallet.
- **Devnet** has no swap market: the sheet reads the wallet's mainnet tokens (`MAINNET_RPC_URL`), shows their verdicts and a live
  quote, and the button reads **Mainnet only**.

Checked on a mainnet dev server (`NEXT_PUBLIC_NETWORK=mainnet`, `RPC_UPSTREAM_URL`, `MAINNET_RPC_URL`, a CoinGecko key):
`SIM_WALLET=<a mainnet address holding a token> BASE_URL=<server> [TOKEN=<symbol>] node scripts/check-token-seat.mjs` opens
`/dev/screens/split-token-take` at 390x844, taps the link, picks a token, takes a live quote and presses Swap; the fixture
wallet keeps what it was asked to sign and declines, and the script checks that one transaction: at most 1,232 bytes, the
member its only signer, Jupiter's swap then `join_split` last. Nothing is signed or sent. Fixture screens:
`split-token-list`, `split-token-can-pay`, `split-token-thin`, `split-token-cant-pay`, `split-token-mainnet-only`.

A shared split link (`/splits/<address>`) previews as a large image card: the pack, the question and each seat, free ones
with their price (`splitInvite` in `src/lib/packSplit/invite.ts`, drawn by `components/InviteImage.tsx` through
`next/og`). A split the server cannot read previews as Pack Split itself.


## Rip again with a Card

A Card's Borrow can pay for another pack: Rip again is the third part of the Borrow sheet, beside Perps and
Predictions (`components/RipAgainPanel.tsx`). It shows the three cheapest packs of the Card's franchise
(`ripAgainPacks`), and one rule, `ripAgainOffer` in `src/lib/ripAgain.ts`, decides what the Card borrows towards each,
what the wallet adds, the fee and the repayment, or why no pack can be ripped. The Borrow follow-up `pack`
(`src/lib/followUps/pack.ts`) reads the pack's price and the wallet's USDC afresh before the Deposit, rips the pack once
the Draw has landed, and records the Loan that paid for it on the purchase (`fundedBy`); the Player lands on the new
Card, which carries no Loan. Your Cards groups an open Loan with the Cards its money ripped as one run (`runsOf` in
`src/lib/yoursRuns.ts`). On devnet, `node scripts/check-rip-again.mjs` runs it at phone size from a reveal to the second
Card and repays the first.

Your Cards lists a Card a Pack delivered as "From your packs" until the wallet's own list shows it. A delivered Card
that has since left the wallet is taken off by the chain's reads of its record and its Loan; while those reads are out
the Card is not listed (`deliveredCard` in `src/lib/purchaseWords.ts`), so a Card sold days ago never shows for the
moment they take. With several tokens the totals carry a chip per token that jumps to its shelf; a lone token is named
once, by its shelf. `BASE_URL=<server> [PAGE=/cards DEMO_KEY_FILE=<throwaway demo wallet>] [SHOT_DIR=<folder>] node
scripts/check-yours-load.mjs` loads the screen twice at 390x844 and 1440x900 and fails when the first Card moves, a
layout shift is recorded or a Card is listed and then taken away after the first Card is drawn; without `PAGE` it runs
on the fixture `/dev/screens/yours-load` (the real screen, the reads arriving late) and also checks the chips.

## Pack checkout for other apps

Other apps open Kasor's window to let their players deposit with a Pack ([ADR 0015](../../docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md), the package in [`packages/checkout`](../../packages/checkout)). The server runs it only with `CHECKOUT_DB_FILE` (the sessions) and `CHECKOUT_APPS_FILE` (the registry), beside `PURCHASE_DB_FILE`. Register an app with `pnpm exec tsx scripts/checkout-app.ts <registry> <entry.json> > <key file>`; the key prints once.

- `/developers/checkout` is the guide, `/developers/checkout.md` its Markdown for coding agents and `/llms.txt` the index; each names the host it is read from. The package's source is served at `/developers/checkout/package/<file>` from `src/lib/developers/packageSource.ts`: after changing `packages/checkout/src`, rerun `pnpm exec tsx scripts/checkout-package-source.ts` (a test fails until then).
- `/developers/checkout/demo` is a pretend app on Kasor's own site. Register `scripts/checkout-demo-app.json` and give the server its key as `CHECKOUT_DEMO_KEY` (its id as `CHECKOUT_DEMO_APP` if not `kasor-demo`); its server half is `src/server/checkout/demo.ts`.
- The App share: `KASOR_URL=<the running server> CHECKOUT_RECORD_KEY=<key> pnpm exec tsx scripts/checkout-fees.ts [--app <id>] [--from <date>] [--to <date>]` lists the paid rips and what each app is owed. The server answers it only when started with the same `CHECKOUT_RECORD_KEY`.
- A public checkout session (ADR 0016) has no App: `POST /api/checkout/sessions` with `{ destination, wallet }` opens one for the Packs a token is offered with now and answers its secret once; Keep, `/sold`, `/swap-quote` and `/swap` need that secret. `GET /api/checkout/sessions?wallet=` lists a wallet's paid, unfinished public sessions; `GET /api/checkout/cards?wallet=` names, for each of the wallet's delivered Cards, the session, token and creator's page it was bought through (a Card it does not name came from Kasor's own Packs). The Card's screen and Your Cards decide Borrow and Rip again from it with `lendingOn` (`src/lib/lendingOn.ts`). It runs only when the server is given the token's Pack eligibility (`tokenPacks`); without it a public open answers `CHECKOUT_OFF`. The swap is issued by the server, signed by the wallet, sent by the server and settled from finalized answers only; swaps run on mainnet only, and SOL is not offered as a destination.
- An unfinished public checkout resumes where its Purchase stands (`checkoutReturnPath` in `src/lib/checkout/tokenJourney.ts`): once its Card is known, on the Card's screen with `?session=`, where it offers the checkout's choices or shows the receipt; before that, on the token page with the Pack chosen and `&session=`, where `shelfStep` (`src/lib/checkout/shelfStep.ts`) puts the rip's wait over the page until the Pack opens and then lands on the Card. The old address `/tokens/<mint>/buy/<pack>` only redirects to the token page.
- A deposit token's price and checks use the CoinGecko keys above. The swap into it runs on mainnet only: `SIM_WALLET=<a mainnet wallet holding USDC> [OUTPUT_MINT=<mint>] [USDC=<base units>] pnpm exec tsx scripts/check-deposit-swap.ts` quotes, builds and simulates it without signing.

## Hosting on Cloudflare

The app and the Attestor run as one Cloudflare Worker per network, built from the Next app by
[OpenNext](https://opennext.js.org/cloudflare): `kasor-devnet` is the open sandbox and `kasor` the mainnet app
(`wrangler.jsonc`). The Worker's entry is `worker/index.ts`; what it decides is in `worker/entry.ts`.

The sandbox answers at `devnet.kasor.app` (and still at its `workers.dev` address). Until mainnet is live, `kasor.app`
and `www.kasor.app` belong to a third, tiny Worker, `kasor-apex` (`wrangler.apex.jsonc`, `worker/apex.ts`), that sends
every request to the sandbox by a 302, which no browser keeps. At mainnet the two hosts move to `kasor` and `kasor-apex`
is deleted (`wrangler delete kasor-apex`). Mail to `hello@kasor.app`, the contact the Terms show, is forwarded by Cloudflare Email Routing.

| On a Node server | On the Worker |
|---|---|
| The Attestor's key and the drip funder's key are files (`ATTESTOR_KEY_FILE`, `DRIP_FUNDER_KEY_FILE`) | Secrets holding the files' contents (`ATTESTOR_KEY`, `DRIP_FUNDER_KEY`) |
| The Attestor's rate limits are counted in the process | One `RateLimit` Durable Object per limiter key, so they hold across instances |
| The drip's record of funded wallets is a file (`DRIP_STATE_FILE`) | The `DripLedger` Durable Object, which outlives every deploy |
| Collector Crypt's reads and the pack probes (three an hour) are counted in the process | The same `RateLimit` objects; no probe is sent when they cannot be reached |
| Pack probe answers are a file (`.next/cache/pack-probes-<network>.json`) | The `PackProbes` Durable Object (devnet only), so no instance asks again what another already asked |
| The pack list for the first paint is in Next's cache on disk | Workers KV |

The pack, Purchase and Pack Split routes (`/api/cc/*`, `/api/purchases*`, `/api/split/*`) and the referrals keep their
records in files that one Node process owns. When the Worker has an `ORIGIN` binding it passes those routes to that
server, and hands it each attested Draw that came with a referral code (`/api/internal/referral-borrow`; the Worker answers
404 to a visitor who asks for an `/api/internal/` route). Without the binding the Worker answers the routes itself,
sells no packs and records no referral. That server runs with `KASOR_HOST=origin` and must be reachable only through
the Worker.

**Country blocks**, on mainnet only (`src/server/country.ts`): a visitor from the United States is refused every file of
the app with one sentence (HTTP 451). A visitor from South Korea is not offered prediction markets: the Worker marks the
page (`data-hide` on `<html>`), the app leaves the Predictions tab, the home markets, the story and the Borrow sheet's
choice out, the Predictions screens go to the first screen, and the Attestor refuses a Draw that carries a pm-AMM bet.
The market and quote APIs still answer, so a bet placed elsewhere can be followed and claimed. Canada and the United
Kingdom get no perps trade (Phoenix's terms bar them). The devnet sandbox is open to everyone.

**Mainnet hides prediction markets** for every visitor until World's markets can be offered: `HIDDEN_ON` in
`src/lib/hidden.ts` is the one rule. The app leaves out the same choices as for South Korea, from the server's first
HTML on; the Predictions and bet screens send the Player to the first screen (`src/server/hiddenScreens.ts`), the
pm-AMM creator setting is ignored and the Attestor refuses a Draw that carries a bet. In Canada and the United Kingdom
that leaves no kind to trade: the Card's Borrow stays open for Rip again, which is always offered, and its Borrow sheet
says why there is no trade (`borrowUses`, `offeredSelection` and `NO_TRADE_OFFERED` in `src/lib/offers.ts`: the refusal
is the trade's alone, and a Borrow that is not a trade, such as a seat or Rip again, stays open). A devnet build is
unchanged.

**The visitor's address** (`src/server/visitor.ts`): with `KASOR_HOST` set (`cloudflare` in the Worker, `origin` on
the server behind it) every limit counts a visitor by the address the Worker took from Cloudflare, and by nothing the
visitor can write. Without it, on a laptop, the local proxy's `x-real-ip` or `x-forwarded-for` is used.

`SETTINGS` names the settings file a Node server of that network is started with (`NAME=value` lines):

```sh
SETTINGS=<file> scripts/cloudflare.sh devnet build      # next build, the Worker bundle, then the scan
SETTINGS=<file> scripts/cloudflare.sh devnet scan       # no demo wallet on mainnet, no secret in the build
SETTINGS=<file> scripts/cloudflare.sh devnet preview    # the built Worker in workerd, on PORT (8799)
SETTINGS=<file> scripts/cloudflare.sh devnet create     # once: the Worker and its storage
SETTINGS=<file> scripts/cloudflare.sh devnet settings   # the file's settings as Worker secrets
SETTINGS=<file> scripts/cloudflare.sh devnet deploy     # scan again, then upload
BASE_URL=http://127.0.0.1:8799 PACKS=none node scripts/check-worker.mjs
```

`check-worker.mjs` checks a running Worker, local or hosted: the first screen, that the build is of the network the
Worker names, the Attestor's key, that packs are sold through it (`PACKS=none` for a preview with no server behind
it), the limit past 20 requests a minute, and that the drip funds a new wallet once. Run it
again after a restart or a redeploy with `DRIP_WALLET=<that wallet>` (and, within the minute, `LIMIT=already-full`): the
wallet must still be refused and the limit still full. One argument names the network for the build and for the Worker,
and `deploy` refuses a build of the other network. A `.env` file in this folder would be copied into the Worker, so the
script stops when it finds one.

The Workers Free plan cannot run this app: it stops a request after 10 ms of CPU time, and rendering a screen takes
hundreds, so Cloudflare answers some requests with HTTP 503 and error 1102 instead of running them. After a deploy,
and before mainnet opens, run the page check against the hosted site:

```
BASE_URL=https://<hosted> CARDS=<a Card's address> node scripts/check-hosted-pages.mjs
```

It opens every Pack page and the Card's page in turn, each with reads its first screen makes (for the Card, one
through the RPC route its Loan and a Repay use), 200 loads over ten minutes (`LOADS`, `MINUTES`), and fails on any
5xx, printing Cloudflare's Ray ID for each. In the app, one refused pack list does not show: the read is tried three
times, and after that the Pack page offers Look again (`scripts/check-pack-list-refused.mjs` holds this in a browser,
against a dev server).

The page check sees only its own requests, and a Worker over its limit refuses some requests and not others. So ask
Cloudflare too, which counts every visitor's:

```
CLOUDFLARE_ACCOUNT_ID=<account> HOURS=1 node scripts/check-worker-outcomes.mjs kasor-devnet
```

It prints the Worker's requests by outcome with their CPU time and fails when any was stopped for going over a limit
(`exceededResources`) or ended in an exception.

### Buy with a Pack and Create a Token Pack

At `/tokens`, choose a Solana mint and Pack. The direct comparison uses the Pack price and each
Card’s insured cents times the machine’s buyback rate in basis points. A tier’s published odds
are divided among its listed Cards. The first amount reaching half the weight is the median.
The stock keeper retains the individual values on its next reading. Older snapshots trigger a
shared listing read capped at 32 pages. Failed stock validation hides the comparison. Up to twelve
distinct amounts get exact-in quotes per comparison. With more amounts we quote the budget, low,
median and high only. The better, equal and worse probabilities require every quote. USDC needs
no swap. Quotes include route impact, exclude network costs and expire after a minute.

On the Node purchase server set `CHECKOUT_DB_FILE` and configure CoinGecko as above. The registered
App registry is optional for personal checkouts. Mainnet checkouts remain off until an authorized
buyback payer is known. Devnet sales end in USDC. No lending pool is needed.

At `/token-pack/preview`, enter the mint, open Edit page, then Choose Packs and publish.
Use a wallet that can sign messages to save, publish, unpublish, reopen My Token Packs or
read private results. Choose Default, Gallery, Compare or Showcase and review the phone and laptop previews.
Only one publication per mint is live. Reset restores automatic defaults and preserves the draft and reports. Copy link opens
`/?token=<mint>`. Copy button gives a normal link that also attempts a desktop popup.
A suggested payment mint is checked against the buyer’s eligible holdings when they open
the payment sheet. No creator has App credentials or authority over a buyer’s wallet.

Keep the checkout file, its adjacent `.pages` database and the purchase file together across
backups and restores. One Node origin owns writes and short-lived challenges. Set
`TOKEN_PACK_ORIGIN` to the public site origin to enable creator pages and signed recovery.
Each wallet can manage up to 16 pages. Reports span up to 92 days. The pages file is limited
to 131,072 SQLite pages (512 MiB at the default page size). Set
`TOKEN_PACK_DISABLED` to comma-separated page IDs, owner addresses or mints and restart to
stop new visits and reservations. Existing paid checkouts resume from Your Cards.
Results use UTC reservation dates and unique delivered Purchases. A later delivery updates
the day of reservation. Visits are unverified page loads. The source label is descriptive.
App fee and referral records remain separate.

Monitor the pages file separately from payments. If abusive uploads consume its capacity, disable
the offending owners first. Stop the origin, back up the databases together and verify the backup.
For disabled pages only, archive their original rows, clear the live copy, remove the three images
from the draft and increment its revision. Keep page IDs, owners, mints, visits and all checkout
records intact. SQLite can reuse the released space. Verify the disabled links and paid recovery
after restarting.

From apps/web run `pnpm exec vitest run test/token-community.test.ts test/token-comparison.test.ts
test/checkout-public-session.test.ts test/checkout-public-swap.test.ts`. On an isolated local devnet
server, `BASE_URL=http://127.0.0.1:3196 node scripts/check-token-community.mjs` publishes a test
page, opens it in a clean browser and unpublishes it. Add `BUY_DEVNET=1` to buy one devnet Pack through the button, unpublish, reload and Keep.
For a connected Android device, forward a local port to the test browser’s DevTools socket and
reverse-forward the dev server port and a spare local port for the static button host over USB.
Set `PHONE_CDP` to the local DevTools URL and `SITE_PORT` to that spare port. The check signs
with a throwaway demo owner on both devices and taps the embedded link on the phone. Paid
mode uses a separate desktop demo buyer. The script checks all six visits on the private report
before any purchase. Allow the one-minute request window to clear between runs on a shared IP.

### Who may manage a mint

Ben can preview any mint. To manage one, he asks the Kasor operator for review, pastes
the exact mint at `/token-pack/preview`, and chooses Verify access. The entry says in two
lines what a creator can change and what proof editing needs; the field takes a bare mint
or a link naming one (`mintFromText`) and shows the token it names before Preview. Its
states are fixtures at `/dev/creator-entry/<state>` (`ui-baseline --only '^creator-entry-'`
for phones; `BASE_URL=<server> [SHOT_DIR=<folder>] node scripts/check-creator-entry.mjs`
also holds 1440x900). Each save, publish
and reset (Unpublish) needs its own signature. Verification grants no session or ownership.
The v2 one-use challenge names the configured origin, network, wallet, action, page,
payload digest, mint, two-minute expiry and nonce. The origin pins the nonce to the
review decision and its exact validity window. Renewing approval invalidates outstanding
requests. A wallet signature, token balance, symbol, metadata, old page, historic signer,
mint authority or launchpad role alone has no weight.

1. The operator independently locates the exact Solana contract on CoinGecko and archives
   its pre-existing official homepage and GitHub project links. Check both histories
   predate the request and identify this project and mint. Never use applicant-supplied
   links as the anchor. For devnet use a controlled test fixture only.
2. Issue a random UUID v4 decision and an expiry within 24 hours. Require identical
   UTF-8 text `Kasor manage <origin> <network> <mint> <wallet> <decision> <issued> <expires>`
   at DNS TXT `_kasor-verify.<official domain>` and in `.kasor/verify.txt` on the official
   repository's default branch. Times are Unix milliseconds. Check two independent DNS
   resolvers and the merged commit. Archive the answers, commit, listing, reviewer, time
   and outcome privately outside the deployment. No public evidence or issuer badge.
3. Only approve an unambiguous match naming one signing wallet. Missing channels, a
   launchpad-controlled project without independent evidence, revoked control, a multisig
   without an explicit delegated signer, or a contested takeover stays automatic.
   On dispute or transfer immediately suspend the row, retire its decision in the private
   ledger and investigate both channels from scratch. Never restore retired decisions.
   The successor needs a new decision and gets no previous owner's drafts or results.
4. On the single Node origin set `TOKEN_PACK_AUTHORITY_FILE` to a private, operator-owned
   JSON array outside the checkout. Atomically rename a new file into place after review.
   Each row has `origin` (exact TOKEN_PACK_ORIGIN), `network`, `mint`, `wallet`, `decision`,
   `issued`, `expires`, and `status` (`approved` or `suspended`). Use one row per network
   and mint. Missing, conflicting or expired approval stops management and hides revisions
   published under it. For uninterrupted renewal recheck both statements with new times
   before expiry and retain the decision only for continuous control. Changes outside
   Kasor take effect when recorded here or on expiry. Never roll this file back with a backup.
   Historical activity retains its original attribution. New visits use the current publication. The original owner can
   still sign to read their own drafts and private results unless blocked. The automatic
   mint page and paid checkout recovery work independently of this file.

For a repeatable local proof start an isolated devnet server with CHECKOUT_DB_FILE,
TOKEN_PACK_ORIGIN=http://127.0.0.1:3212 and TOKEN_PACK_AUTHORITY_FILE pointing to an
absent file in a fresh private directory. From apps/web use that same file variable and
`BASE_URL=http://127.0.0.1:3212 node scripts/check-creator-access.mjs`. The community
runner above also requires that variable. Both create a throwaway approval exclusively
and remove it on completion. This simulates operator review and uses real message signatures.
