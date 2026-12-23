Kasor opens on token Discovery at `/`. Find a Solana token, choose a Pack on its page and rip it to see the Card.

Shared links to `/packs/<code>`, `/packs/<code>/pack-or-pump` and `/packs/<code>/split` go to Discovery.
A split link from a published token page includes the token and page context and opens Pack Split.

## Check a wallet

[Open the wallet preview locally](http://localhost:3000/check-wallet) or visit `/check-wallet` on the running Kasor site. Connect a Solana wallet or paste its public address, choose a Pack price or enter an amount, and check which tokens could cover the missing USDC. The preview reads mainnet balances, uses CoinGecko prices and liquidity, and shows Jupiter’s quoted spend and minimum USDC received. It works without a Loan or a signature. Start the web app with `pnpm dev`, with `COINGECKO_PRO_API_KEY` or `COINGECKO_DEMO_API_KEY` and `MAINNET_RPC_URL` (a mainnet RPC) in the server environment. The attribution symbol comes from the [CoinGecko brand kit](https://brand.coingecko.com/resources/brand-kit).

## RPC on mainnet

A mainnet build has no public RPC to fall back to, because the public endpoint rate-limits a real app's traffic. `next build` and `next start` stop with an error naming `RPC_UPSTREAM_URL` when neither it nor `NEXT_PUBLIC_RPC_URL` is set. Devnet keeps its public endpoint.

## The partner key

Collector Crypt credits our Pack Fee only when the request that creates the Pack carries our partner key in the `x-api-key` header. Every request the server sends to Collector Crypt's gacha API goes through `vaultApi` (`src/server/vaultApi.ts`), which adds the key when one is configured: the secret `CC_PARTNER_KEY` on the Worker, else the file `CC_PARTNER_KEY_FILE` names on a Node server (read once; restart the server after changing it). The one exception is the Attestor's buyback quote for a Borrow, which creates no Pack. `test/vault-requests-carry-the-key.test.ts` fails when other server code reaches the gacha API itself.

On mainnet with no key, the purchase server makes no new Pack (`new-packs-off`, "CC_PARTNER_KEY is not set", logged once at start) and still takes the payment for, opens and refunds the Packs already reserved; `vaultApi` also refuses to create a Pack before the request leaves, logging `partner-key-missing` once. Devnet works without a key and sends one when it is configured. The key is never in a client chunk: `check-client-secrets.mjs` and `scripts/cloudflare.sh … scan` search the build for it.

## Terms on mainnet

A mainnet build has no Terms page (it answers 404), and the borrow sheet shows no link to it, until `TERMS_APPROVED` is true in `src/lib/operator.ts` and the operator's name and email are set there. The draft line "Draft: not yet read by the operator." appears only while `TERMS_APPROVED` is false.

To preview the draft on a mainnet build, build with `NEXT_PUBLIC_NETWORK=mainnet NEXT_PUBLIC_TERMS_PREVIEW=1`. Never ship that build.

## Pack Split (ticket 77, devnet only)

Two to six Players split one Pack; the true Answer wins the Card (ADR 0006 and 0007). The Node server runs it when all
three are set, and shows the pack page's Split switch only then:

- `PACK_SPLIT_SERVER_KEY_FILE`: the server key that co-signs each split's prices and pays the runner's fees (the
  SplitConfig's `server`).
- `PACK_SPLIT_RECORDS_FILE`: the server's record of each split it signed; the buy tries, every signed handover and the
  finished splits' outcomes sit beside it (`.tries.json`, `.handovers.jsonl`, `.outcomes.jsonl`). A handover is written
  down before it is sent and a Done split is closed only once its outcome is stored, from the handover that landed (else
  from the Card and Answer on chain), so a lost answer or a restart loses none. `close_split` takes any signer, so the
  runner also stores the outcome of a signed handover whose split is already closed. A reimbursed split is stored too, once.
  A split opened from a token page is scored (`splitScore`) when the Card's insured value is Vault-verified: while the
  split still holds the Card, the runner asks Collector Crypt for its signed Quote, checks the signature against the
  policy's quote signer (`vaultValue.ts`) and keeps it with the handover. The value `openPack` stated, at the split's buyback share
  and rounded to the cent as the Vault does, must be the signed price. A value not verified within ten seconds never holds the Card back: the split is
  stored as `value-unverified` and alerted (`split-value-unverified`). Every other unscored split names why in `score`.
- With `BOARD_DB_FILE` set on the same server, each scored split is put on the Leaderboard once
  (`packSplit/board.ts`), dated by its handover's finalized block time. The Vault's order counts once, so a Card sold
  back and pulled again in a later split counts again. One the Leaderboard refuses is alerted as `split-not-on-board`.
- With `CHECKOUT_DB_FILE` set on the same server, the Card of each finished split gets a kept checkout
  (`packSplit/sales.ts`, [ADR
  0031](../../docs/adr/0031-a-games-card-is-sold-through-a-checkout-opened-when-it-is-delivered.md)) for the winner and
  the token they play for, so it is sold like a Card bought there. It is opened within about 30 seconds of
  the handover, once the Card is in the winner's wallet; splits that finished earlier get theirs when the server starts. A
  Card nobody can be found to hold for an hour is alerted as `split-card-without-checkout`.
- `PACK_SPLIT_LOOKUP_TABLE`: the table of the shared payment accounts (made by `scripts/pack-split-devnet.ts`). A pNFT,
  Legacy NFT or compressed confirmation also needs the handover's shared accounts in it (ADRs 0011, 0012): append them with
  `SERVER_KEY_FILE=<server key> PACK_SPLIT_LOOKUP_TABLE=<table> CONFIRM=send pnpm exec tsx scripts/extend-split-table-devnet.ts`.
  A compressed Card is read with the DAS API (`getAsset`, `getAssetProof`), so the server's RPC must answer them.

On devnet every token page offers Pack Split while the runner is active, for each Pack on sale whose questions can be
priced. Its owner has no switch: a setting saved in an older page is kept and ignored. A page nobody has published counts
too: the Split's context then has an empty `page`, `revision` 0 and the token's mint, and the server first checks that
the address is a token's. `/api/split/prices` answers `available: false` while this server opens none, and Games then
says "Not open yet". Borrow and Rip again stay off on public pages.

A Player on any token's page is offered the Splits that wait on that Pack and question, whichever token's page opened them.
Each Player plays for their own token: the join carries a memo that names it, and the server reads it back from the
chain (`packSplit/seatTokens.ts`, [ADR 0033](../../docs/adr/0033-a-split-seat-names-its-token-in-the-join.md)). Read a
Seat's token with `seatToken` (`src/lib/packSplit/seatToken.ts`), never from the Split's context. A winner whose token
could not be read is alerted as `split-seat-token-unread`. `/splits/<address>?token=<mint>` carries the token of the page
a Player came from; an invite is shared without it.

Two Players can open for the same Pack and question before either sees the other's Split. Take reads the waiting list
once more first, and joins a Split with that Answer free at that price or less. If both still wait, each is offered the
other's (`waitingMatch`): one approval cancels their Split, which returns its whole price, and joins the other
(`moveSplitWithWallet`). `cancel_split` refuses a Split anyone has joined, so when both press, the second changes nothing.

A seat whose payment could not be confirmed is remembered in the browser for a day (`packSplit/paidSeat.ts`), whether
it opened, joined or moved. The next press asks Solana about it before anything is signed: landed, the Player is taken to that seat;
not known yet, nothing is signed. Send a seat paid from the wallet with
`sendSeat`, and call `settleSeat` before one is signed. "Borrow & take" asks before the Loan is drawn (`seatSettled`).
A seat paid with another token in one transaction (`TokenPaySheet.tsx`, mainnet only) is not covered yet.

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

To play from a published page in a local devnet run, set `BASE_URL` and run `pnpm exec tsx scripts/publish-split-page-devnet.ts` with `OWNER_KEY_FILE`, `MINT` and `PACKS`.
Then run `pnpm pack-split-devnet` with `TOKEN`, `MACHINE`, `QUESTION=types`, `ANA_KEY_FILE`, `BEN_KEY_FILE`, the server’s `PACK_SPLIT_RECORDS_FILE` and devnet `RPC`.
The local server runs the lane, with its own `BOARD_DB_FILE`: the script
ends by checking that the Split is scored and that the Leaderboard added its insured value once.

On beta the server's receiver sets all three (`split_lane` in `scripts/deploy/origin-receive.py`), only for the enabled
server and only when `~/state/beta/private/split-server.json` is there, made on that server by
`scripts/deploy/new-room-key.mjs`. A Split setting in `origin.env` is never used. The records are `pack-split.jsonl` and the
files beside it in the records folder. `SERVER=<address>` with `packages/sdk/scripts/devnet-split-config.ts` hands Splits
to another server's key: pause first (`PAUSED=yes`), and it refuses while a Split is live.

On mainnet both the route and the runner stay off. One runner per server key on a machine (a lock in
`~/.local/state/kasor`). Checks on devnet with two funded throwaway keys:
`scripts/pack-split-devnet.ts` (the whole split from a script, `BASE_URL` to go through a running server) and
`scripts/check-pack-split.sh` (two browsers: one Player must see Yours and the other Not this time).

## Mystery Pack Rooms

On the devnet Node origin, set `ROOMS_DB_FILE` to the path of `rooms.sqlite` to enable unpaid seat reservations,
private invitations and public matching in Games. Without it, Games shows “Not open yet”. Mainnet ignores the
setting and returns 404 for room requests. Reserving a seat requires a wallet signature and takes no payment.

A finished room's result is at `/games/results/<room id>?seat=<0|1>`, for anyone with the link. It joins the room to
its evidence in `BOARD_DB_FILE`, so without that file every result reads as not finished. The link opens no seat. Play
again makes a new room at today's price for the same two wallets, and each of them signs ([ADR
0027](../../docs/adr/0027-a-rematch-is-a-new-room-for-the-same-two-players.md)).

To read what rooms and invitations lead to, on the machine the server runs on:

```sh
KASOR_URL=http://localhost:<port> CHECKOUT_RECORD_KEY=<the server's key> pnpm exec tsx scripts/rooms-report.ts [--json]
```

It prints Games visits, rooms made and filled with the median wait, invitations opened, invited wallets that completed a
first game, recovered rooms and pairs that played again, each rate with its two numbers. Test traffic is printed apart:
open the site once with `?traffic=test` before trying rooms by hand, and that browser stays marked. Automated browsers
are marked on their own. `/dev/results/<you|shared|same|value-pending|recovered|called-off>` shows the result on fixture
data.

### Funded rooms

A full room is paid and played in the room's own page (ADR 0026). It takes Entries only on devnet, while `FUNDED_ROOMS_OPEN` in
`src/server/rooms/gate.ts` is true, and only with all of these:

- `FUNDED_ROOMS_DB_FILE`: `funded-rooms.sqlite`, each room's Entries, Pack orders and transactions. A transaction is saved
  there before it is sent, so a restarted server carries on where it stopped.
- `ROOM_SERVER_KEY_FILE` (or `ROOM_SERVER_KEY`): a key used for rooms alone. `scripts/deploy/new-room-key.mjs` makes it. It
  must be the server named in the room pool, and pays about 0.007 SOL a room.
- `BOARD_DB_FILE`: a finished game is recorded there once. The vault signs a Card's value only for the wallet holding the
  Card, so the value is asked for after delivery, again every 15 seconds for up to an hour. The Players wait for none of this.

Pack Battles run on the same server and records, behind `PACK_BATTLES_OPEN` in the same file, which is on ([ADR
0029](../../docs/adr/0029-the-room-server-runs-pack-battles-on-the-same-records.md)). `/api/rooms?pack=<code>&mode=battle`
answers their terms. New ones also stop when the vault's Quote for a Card ever names its Pack another way: the server logs
`QuoteMemoMismatch`, and the mark stays in the room's record in `FUNDED_ROOMS_DB_FILE` until somebody clears it.

A Battle still open three minutes after its second payment can be finished by either Player from the room's page, without the
room server (ADR 0030, "A Player can finish it"). The page reads the network and has the wallet sign. `/api/battle-price`
passes on the vault's signed price; it lies outside `/api/rooms` so that the Worker answers it and not the room server. Its
screens are `/dev/games/room-battle-late`, `-late-signing`, `-late-tap`, `-late-cards`, `-down` and `-down-won`.

A delivered Card is sold like one bought on its token's page ([ADR
0031](../../docs/adr/0031-a-games-card-is-sold-through-a-checkout-opened-when-it-is-delivered.md)): the server opens a kept
checkout for it in `CHECKOUT_DB_FILE`, for the wallet that got it and the token it played for. Cards of rooms that finished
earlier get theirs when the server starts. Without that file the Card sells for USDC only.

`scripts/room-app-devnet.ts` plays one paid room through a running server, as two Players' browsers would, and prints every
transaction. Its head says how to run it. The page's states are at `/dev/games/room-pay` and `/dev/games/room-play-<state>`.

`scripts/check-community-journey.ts` plays the whole journey on devnet instead, on beta or a local server: two fresh demo
wallets in two separate browsers, from the token's page to the result, one `STEP` a run. It checks each finished room
against the chain (`scripts/journey-evidence.ts`: the Entries, both orders, the draw's proof, each Card's owner, the
receipts on both screens and the weekly totals) and writes what it found, with screenshots, to `OUT_DIR`.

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

With `view=held` and no `due`, the same read answers the tokens the wallet holds, for **My tokens** on the Tokens page
(`/tokens?show=mine`): each token's name, what the holding is worth and whether Packs open on it (`supported`, with a
`reason` when CoinGecko has no price for it). USDC, SOL and tokens with no decimals are never listed, and only the first 300
are priced (`notRead` counts the rest). The page shows at most 30 rows and leaves out a priced token worth under $1,
unless its page is published (`MY_TOKENS_LIMITS` and `myTokens` in `src/lib/tokenPack/held.ts`): a published page first, then
the most dollars held, a token with no price last. Nothing is signed: a balance is public.

CoinGecko supplies every number: each token's price, liquidity and top pool (`/onchain/networks/solana/tokens/multi`
with its top pools, 30 a request) and USDC's price in the Player's currency (`/simple/price`). A payment reads nothing
else about a token. The server
holds the keys and the browser never sees them:

- `COINGECKO_PRO_API_KEY`: the Analyst key, asked first.
- `COINGECKO_DEMO_API_KEY`: the free Demo key, asked when the Analyst key is missing, refused, over its limit or down.
  CoinGecko's on-chain endpoints refuse requests with no key, so with neither key the route answers 503.

Answers are kept a minute (prices, markets) or five (a token's checks, read for a deposit token and a sale into a token); a failed read is never kept. After a production
build, `RPC_UPSTREAM_URL=… COINGECKO_PRO_API_KEY=… COINGECKO_DEMO_API_KEY=… CC_PARTNER_KEY_FILE=… node scripts/check-client-secrets.mjs` fails
if a client chunk holds any of the keys, their variables' names or the key headers.

Amounts in dollars are USDC at face value (12.20 USDC short reads $12.20); other currencies convert at USDC's price in
them; `dueLocal` is the whole amount due in the Player's currency. A wallet's first 90 tokens are priced, SOL first, in the order RPC lists them; `notListed` counts the rest.

The rules, in order (`src/lib/tokenVerdict.ts`, `THRESHOLDS`); the first that fails decides:

| Rule | Verdict |
|---|---|
| CoinGecko has a priced market for it | can't pay: "No market trades it." |
| The Player's account for it is not frozen | can't pay |
| Worth the gap and 3% more (the swap's 1% slip limit, its fees, the price moving before approval); SOL keeps 0.02 for fees | can't pay |
| Selling the gap moves the price at most 5%, estimated as a constant-product pool (`gap / (depth / 2 + gap)`) against the larger of CoinGecko's two figures, the token's whole liquidity and its top pool (SOL and USDT: whole liquidity only). CoinGecko's top pool is the most traded, not the largest, and the figures move fast, so this only sorts the list: Jupiter's measure of the real route decides at the quote | can't pay |
| ... and at most 1% | thin market |
| Otherwise | can pay |

Paying with a token is leaving it. The swap sells it for USDC in the Player's own wallet, signed by the Player alone,
and Kasor never holds the token or takes it at a price of its own (CoinGecko's price only sizes the estimate above). So only the swap can cost her, and only the swap decides: the quote she
approves is Jupiter's, refused past a 5% price move by Jupiter's own measure and bound to a 1% slip limit that fails the
whole transaction (`quoteSwap` in `src/lib/tokenSwap.ts`). Both are measured from the pool's price at the quote, so the
quote is also held to CoinGecko's price: one that spends over 10% more than the estimate above is refused
(`SWAP_RULES.maxOverEstimatePct`), which covers a pool pushed down just before she swaps. Who holds the token, whether its creator can mint more or
freeze it, how many wallets hold it, CoinGecko's trust score and the age of its market are risks of holding it, which she
already does: none refuses a payment, and the sheet does not read or show them. They still decide where a Player enters
a token: a deposit token is refused on them (`depositTokenVerdict`, the same file), and a sale into a token names what its
creator can do (below). The exact slip comes from the swap quote, not from here. The footer
credits CoinGecko in words on every page, as below. The report still carries its `attribution`.

## A token's Packs

Search and paste open `/tokens/<mint>` for the exact Solana mint. The automatic page reads CoinGecko identity
and the ordinary Pack catalogue independently. It works without a wallet or creator. Rip opens checkout for
the selected mint and Pack. A route expiring does not change the Pack price or remove it from the carousel.
Checkout explains restrictions before payment and offers USDC and, where supported, the selected token.
The Worker permanently redirects shared `/?token=<mint>` links, keeping the Pack and all other parameters.
Published `/token-pack/<id>` links also resolve to the mint URL. The Worker renders the page in Next and
shares the Pack catalogue across tokens. The public edge cache holds JSON only.

- `GET /api/tokens/find?q=<words or mint>`: CoinGecko's pool search (`/onchain/search/pools`, first page, kept a minute),
  every token whose name or ticker holds the words, on any network. Solana's come first and only they link to their
  Packs; a token of the same name on another network says where it is. Tokens CoinGecko lists as a coin
  (`coingecko_coin_id`) come before those it does not, then the money in the pools found: a copycat's pool can claim
  hundreds of millions. A pasted mint is looked up directly.
- `GET /api/tokens/<mint>`: the token's identity (`TokenIdentity` in `src/lib/tokenPack/token.ts`), kept a minute by any
  cache; `404 UNKNOWN_TOKEN` when CoinGecko lists no market at that address, `400 INVALID_MINT` for words that are no
  address.
- `GET /api/tokens/<mint>/packs`: the token, its price for display and every Pack on sale (`readTokenPacks` in
  `src/server/tokenPack/read.ts`). The Packs are the same for every token. `creatorCan` says what the
  token's creator can still do to it (below); it is shown beside a Card's sale and stops nothing.
- `GET /api/tokens/claimed`: Kasor's list of tokens (`ClaimedToken` in `src/lib/tokenPack/claimed.ts`): every Claimed
  token, then every other token a Pack was delivered for from no page, then Solana's largest meme tokens by market cap
  (CoinGecko's `solana-meme-coins` category, mapped to mints by its coin list, kept a day) until the list holds 24. Prices
  and market caps come from one CoinGecko request for all of them (`src/server/tokenPack/claimed.ts`). It is kept and
  shared by the edge a minute (ten seconds while CoinGecko can't be read; the figures are still listed, without prices
  and without the largest tokens), so a visitor costs CoinGecko nothing. The figures come from the origin's
  `GET /api/checkout/pages?claimed=1`, counted from delivered Packs only, kept there half a minute: a Claimed token's are
  the totals its owner reads for their own page; an unpublished or switched-off page is left out. The home shows the
  first six as tiles under its search (`TokenTiles`); the Tokens page (`/tokens`, a tab after Home) shows them all in a
  table, twelve a page (`TokensTable`, `?sort=` and `?page=`). Each order is Packs this week, newest claim or volume
  (`claimedOrder`); ties go to a Claimed token, then to the larger market cap.

On mainnet the Packs on sale are our own machines only (`OWN_MACHINES` in `src/lib/ownMachines.ts`, one line each: our
code and the builder machine it sells from), read with the partner key from the vault's `/api/v1/machines`. A machine is
offered when it is on and selling, has odds, holds Cards in every tier it can pull from, buys back and gives one Card;
its value and odds are its own. `CC_PARTNER_KEY_FILE=<key file> pnpm exec tsx scripts/check-own-machines.ts` prints
each one as the vault states it now and whether mainnet offers it, without buying anything (exit 1 when the list cannot
be read or a machine in the table is missing from it). Devnet still offers the vault's own machines.

All three return `503 PRICES_UNAVAILABLE` when CoinGecko cannot be read, the server has no key, or a known mint
lacks decimals, and `503 NO_PRICE` when CoinGecko lists the mint with no price (nothing has traded it lately); the
identity's `NO_PRICE` carries the token's name, ticker and logo as `token`. The three share one limit of 30 requests per minute from one address across
instances through `sharedLimiter`. The browser preserves the exact case of pasted mints and retries a cold catalogue.

**A Rip reads nothing about the token.** A Pack is paid in USDC, so the token page's Rip and the checkout server
(`openPublic`, `checkOffer` in `src/server/checkout/routes.ts`) read the Pack list and the wallet only: no token price,
no swap route and no token check, and none of them can hide, disable or annotate a Pack. A Rip is refused only when
the Pack is sold out or no longer listed, the wallet is short of USDC, or the destination is SOL.

**When the page opens no Pack.** A token without a price, an unknown address or a failed read keeps the token's
header (mark, name, mint; "Unknown token" under a plain mark when CoinGecko lists none), with the reason and Find
another token under it. A chip and price that match no Pack say what is missing and offer the nearest filters that
show one (`nearestChoices` in `src/lib/packFilter.ts`: the chip at its closest price, the price in the first other
franchise that has it) and See all Packs. Fixtures: `/dev/token-page/<no-price|unknown|empty-filter>`
(`ui-baseline --only '^token-page-'` for phones; `BASE_URL=<server> [SHOT_DIR=<folder>] node
scripts/check-token-unavailable.mjs` also holds 1440x900 and presses each choice).

**The token page on a phone.** Up to 800 px wide the token bar is one row: a small logo, the ticker, Solana's mark,
then copy address and copy link as 44 px icons that show a check for two seconds (the full name and the address
stay for a screen reader). The height it gives up goes to the Pack. A Pack's own screen draws no bar: the token's
logo stands beside the back arrow and the Pack is larger still. The sizes are in `src/components/tokens/mint-store.css`.
With a dev server up, `BASE_URL=<server> [SHOT_DIR=<folder>] node scripts/check-token-phone.mjs` checks the bar, the
Pack's least height, Rip above the tab bar and both copies at 390x844, 390x683 and 360x640, that the wait keeps every
part's place, and that 1440x900 keeps the full bar. Fixtures: `/dev/token-page/logo-orange` and `token-pack-screen`
in `ui-baseline.json`.

**Stage art in the first frame.** A Card stands on a panel lit in its rarity's colour, made in CSS
(`src/components/card-light.css`, from `--tier`; plain when the rarity isn't known), so it asks for no picture and
nothing can arrive late. A vault stage (`VaultStage`) asks for its pictures with the page, in the size the window gets
(`src/lib/stageArt.ts`; the server sends them as a `Link` header). A Pack Split's result keeps the treasury's picture
(`public/vault/treasury-stage.webp`), its tier multiplied into it over the page's dark. With a dev server up,
`BASE_URL=<server> [SHOT_DIR=<folder>] node scripts/check-stage-first-paint.mjs` checks on a cold cache that a Card's
stage is lit and asks for no picture, and that the token shelf and its Pack stage ask ahead for exactly the pictures
they draw, at 390x844 and 1440x900.

**The ribbon after a rip.** The Card's screen gives its ribbon the Destination token it found (`useCardOrigin`'s
`destination`: the checkout in the address when it is this Card's, else the Card's record), so a rip from a token's
page lands with the token on the ribbon even before the record counts the Card (it does once the delivery is
finalized). A screen that knows no checkout reads the record itself (`useRibbon({ card })`). On a token page rip the
Card's back carries the token's logo in its circle, cut round as the Pack's medallion draws it (`drawLogoDisc`); a
Pack bought for USDC keeps the empty circle. In a real browser: `BASE_URL=<devnet server with the checkout, or beta>
[MINT=<a priced token>] [VIEWPORT=390x844|1440x900] [SHOT_DIR=<folder>] node scripts/check-ribbon-after-rip.mjs` rips
twice (Skip, then the full reveal) and answers the Card's record `{ origin: null }`, as the server does before
finalization (`HOLD_RECORD=0` lets the real answer through); it spends two Packs from the starter drip, and fails
when the second rip hands over without its burst and flip.

**The rip always plays, with the token's logo.** Two of the three hosts a token's logo comes from send no CORS
headers, so a canvas cannot read the picture a page may show. Whatever draws a logo on a canvas (the 3D Pack's face,
the Card's back, the ribbon's mark) asks for it through `readableLogo`, which reads a remote logo from the app's own
image route (`/api/card-image`, whose host list holds `TOKEN_LOGO_HOSTS`). A torn Pack holds at the frame before the
burst until the Card's art and facts are in the scene; the Card's screen takes over without the burst only when they
stay away `ART_WAIT_MS` after that screen is ready, or the art cannot be drawn at all. With a dev server up,
`BASE_URL=http://localhost:<port> [CHROMIUM=<a GPU browser>] [SHOT_DIR=<folder>] node scripts/check-rip-plays.mjs`
rips three times on the dev rip screen: a Pack with a logo from a host that refuses its pixels (the logo must be in
the Pack's own texture and on the Card's back, compared pixel by pixel), a Pack torn before the Card whose screen is
ready before its art (every phase must play), and reduced motion (no 3D scene, Open, then the Card).

**The swap is judged at the sale.** On the Card's screen the Sell row asks Jupiter for a route at the sale's own
size (`saleRouteRead` in `src/lib/data/checkout.ts`) and names the amount it gives; the wallet approves a floor. With
no route, or one that moves the price past `SWAP_RULES.maxImpact`, the Card offers "Sell for $X USDC" as its main
action with one quiet line. CoinGecko's price is for display only. No token is refused at the sale: where a
token's creator can still mint more of it or freeze it, the Sell row says so on one quiet line ("BONK's creator can
still mint more of it."), unless it is SOL or USDT or CoinGecko scores it 70 or more (`creatorPowers` in
`src/lib/tokenVerdict.ts`). Selling into it is the Player's choice. The check reads CoinGecko's token info, kept five
minutes; a failed read says nothing.

**A sale the buyback cannot pay is not offered.** Collector Crypt pays every sale out of one USDC account through its
buyback policy's allowance (it ran down to 34 USDC once). The server that sells Packs reads that allowance
(`src/server/saleAllowance.ts`: at most every 30 s, and every ten minutes by itself where `PURCHASE_DB_FILE` is set; an
unreadable account keeps the last reading ten minutes, then pauses nothing, since the chain still refuses a sale it
cannot pay). A Card priced above it comes back from `POST /api/cc/buyback/available/bulk` with `salePaused: true`: its
screen turns every Sell off with one line ("Selling is paused for now…") and keeps Keep. A holder's own sale Quote
(`POST /api/cc/buyback` without `sellerProgram`) and a server-built sale and swap above it are refused with
`503 SALES_PAUSED`. Under `SALE_ALLOWANCE_ALERT_USDC` (whole USDC, default 2000) the server alerts
`buyback-allowance-low` once a day through `ALERT_WEBHOOK_URL`, naming the allowance. Read-only check:
`[NETWORK=devnet] [MAINNET_RPC_URL=<url>] pnpm exec tsx scripts/check-sale-allowance.ts` prints the allowance and the
alert level. After a swap that failed the sold screen says the USDC is in the wallet; after one that landed but cannot
be proven it names no token amount and says no other swap is made.

The server asks Jupiter for ExactIn quotes from USDC to the selected mint. A usable answer must match both mints
and the input amount, carry a route, have a positive minimum no greater than the output and report a finite impact.
The server shares concurrent checks and caches public quotes for a minute. Busy or incomplete responses are retried
on the next check. These requests contain no wallet or private quote.

**Devnet** has no swap market: the routes and prices are mainnet's, judged against devnet's Packs, and the report says
`swapsLive: false` ("Prices and swap routes are read from Solana mainnet. On devnet no sale is swapped."). The footer
credits CoinGecko, as below.

## Token link previews

A token page link pasted into a chat previews as that token's page. The words come from `linkWords` in
`src/lib/linkPreview.ts`, which also holds `pageTitle`, the one helper every page's title is built with
(`<Page> | Kasor`; `test/page-titles.test.ts` fails on a page whose title is not set from it). A token page's tab
is `<SYMBOL> <market cap> | Kasor`, the owner's page title in place of the ticker when set; the preview's title
names the Pack and its price when the link carries `?pack=` and the page sells that Pack.

The picture is `/tokens/<mint>/share-image?v=<page revision>&pack=<code>`
(`src/server/tokenPack/sharePicture.tsx` reads, `src/components/SharePicture.tsx` draws): the token's logo and name
beside the Pouch of the linked Pack, else the page's first Pack. A token with no name and no logo gets Kasor's mark
in the logo's place. A picture drawn without something it should have had is sent `no-store`; a whole one is kept a
day (it draws no market price, and a page edit changes `v`). The old `/token-pack/<id>/opengraph-image` address serves
the same picture. `/dev/share-picture?mint=&pack=` shows it at 1200x630 and 320x168.

The renderer writes a PNG of about 600 KB, too heavy and slow for WhatsApp, which builds a preview in the sender's
browser before sending. The route sends it as a JPEG at quality 85 (`src/server/pictureJpeg.ts`), about 125 KB, and
the page's `og:image` says `image/jpeg`, 1200x630. A picture is whole only when it draws the page at the revision `v`
names and the Pack `pack` names, so no address is filled early or with another Pack. The Worker keeps each whole
picture in Cloudflare's cache of its location, keyed by the full address and the network (`worker/pictureCache.ts`):
a kept copy is sent without drawing, marked `x-kasor-cache: hit` (`miss` when drawn); a refusal or a `no-store`
picture is never kept. The old `opengraph-image` address names no revision, so it is never kept. Publishing a page asks
for the pictures of its first four Packs once, from the owner's browser, so the owner's first share finds them kept.

The picture's renderer cannot decode WebP, so `public/packs/share` holds a PNG copy of every Pouch. After changing a
Pouch's art run `node scripts/share-pack-art.mjs` and commit the copies with `scripts/share-pack-art.json`;
`test/share-pack-art.test.ts` fails until then.

Chat apps keep a preview. Telegram reads a link again when it is sent to `@WebpageBot`. Discord and X have no
refresh: a link with a new query string gets a new preview.

## Rip with a token you hold (ticket 112, mainnet only)

A Player whose USDC is short of a Pack's price still sees **Rip · $25** (Ailton, 2026-12-02: the button always says Rip), with
"$12.80 USDC · any token you hold pays the rest" under it; Rip then opens the sheet (the gap as one figure, the tokens as picker rows with CoinGecko's picture of each, then the quote as a receipt). Under the quote's three rows a Pack's sheet says "Two approvals: the swap, then the Pack.", and "Extra USDC from the swap stays in your wallet." only when the swap returns extra, an exact-in sale (Ailton, 2026-12-18); fees, slippage and what follows Reveal are on the Risks page (`src/lib/termsText.ts`). On devnet the button says
"Need $X more" as before: devnet USDC has no market. The token page's Rip follows the same rule (`ripAction`), and also says
"Need $X more" on mainnet for a USDC destination, where there is no token to pay with. A short Rip opens no checkout. The sheet (`components/TokenPaySheet.tsx`, its words, token list and steps in `components/tokenPay/`) reads the verdicts above in
the browser language's currency (`playerCurrency`), lists the tokens with "can pay" first and quotes a pick through Jupiter's
free Swap API (`lite-api.jup.ag/swap/v1`, no key, called from the browser; `src/lib/tokenSwap.ts`):

- **Exact-out first**: the gap to the unit, spending at most the quote's threshold. Where Jupiter has no exact-out route,
  **exact-in** from the verdict's estimate and 3% more, raised (three tries) until the least it pays covers the gap; the rest
  stays in the wallet as USDC.
- 1% slippage. A quote that would spend more than the wallet can (SOL keeps 0.02) or moves the price more than 5% is refused,
  with the reason beside the token. Jupiter turning a request away (429, 5xx) reads as busy, never as "no route".
- Routes leave out Raydium CLMM (`SWAP_RULES.excludeDexes`): on mainnet in December 2026 Jupiter sent the SOL to USDC leg
  through thin pools there that ran 2 to 16% under their quote, so the swap hit the 1% limit about one press in four.
  Where no route without it passes the rules above (a token whose deep pool is there), every route is asked, under the
  same rules, and if those are refused too the first reason is said. `scripts/check-swap-landing.ts` measures it: read-only, it runs quoted swaps on the chain unsigned.
- Jupiter builds the swap's transaction; it is refused unless the Player is its only signer and pays its fee.
- CoinGecko's API terms ask for a credit on every plan. Kasor's is one line of words, "Price data by CoinGecko"
  (`CoinGeckoWords`): in the footer, in the payment sheet that covers it and beside a Card's worth in a token. The checkout
  window links "CoinGecko's price". No screen draws CoinGecko's logo.

Then two approvals (Ailton, 2026-12-02): the swap, and once it has confirmed, the Pack's own payment exactly as with USDC
held. A swap that fails, expires or is declined pays nothing (`swapThenRip` in `src/lib/tokenPay.ts`); one whose
confirmation is lost may have landed, so no payment follows and the Player is told to check their USDC. If the swap lands
and the Pack payment does not, the USDC stays in the wallet and Rip pays with it.

What a payment is held to, on the token page and in an App's checkout window alike:

- **The Pack and price of the press.** One press of Rip is one payment attempt (`RipAttempt` in
  `src/lib/checkoutRun/ripAttempt.ts`) that keeps the Pack, its price and the wallet that pressed. The page compares
  them with a fresh read before the swap, before the wallet is asked and again once it has answered (`guarded`, and
  the swap's own check): a tab hidden behind a wallet app shows an old list, so what is on screen is not trusted. If
  the price, the stock or the wallet changed, neither the swap nor the Pack payment it signed is sent, and the buyer is
  told. Odds and contents are not held (Ailton, 2026-12-17): the page shows them as they are now and no payment is
  stopped to ask about them. The purchase server's price check is as before.
- **The swap's quote is not held** (Ailton, 2026-12-18: "it should just go with the new quote"). The press takes a
  fresh quote and goes to the wallet on it whenever it is sound on its own: the token can still pay (`payableInput`),
  the quote covers the gap and the wallet holds what it spends (`freshQuoteStep`, both in
  `src/lib/checkout/payment.ts`), inside the 1% slippage and 5% impact limits `quoteSwap` sets. It is never compared
  for equality with the quote the sheet showed: a small token's price moves between the two almost every time, and
  the wallet shows the final amounts. The gap is the Pack's price less the USDC held at the press (the checkout's
  `check` answers that USDC), so USDC that moved is covered by the fresh quote too; only USDC that now pays for the
  Pack alone stops the swap. Once the wallet has signed, the swap is sent only while the USDC held and the least it
  pays still cover the price (`checkSwapCovers`).
  One guard: a fresh quote that spends over 3% more of the token than the sheet showed, or at a price over 3% worse
  (`SPEND_REVIEW_PCT`), replaces the sheet's amounts and waits for one more press. A fresh quote that is not sound
  marks the token "Can't pay now" with the reason beside it (how much more the swap needs, when the wallet holds too
  little), then names what still pays: another token in the list, or USDC with the amount still to add (or that the
  wallet's USDC already pays), with **Try again** and **Close**; the payment attempt stays open. A token's own page
  lists that token alone, so there the sheet names USDC only. `test/token-checkout-payment.test.ts` fails
  when a condition in `src` compares two quotes' `spendMax`, `receiveMin` or `impact` for equality.
- **One swap at a time.** Both surfaces record a swap's signature before sending it, under its checkout
  (`inputPayment`) and under its wallet (`walletSwap`), so neither a reload nor a second tab or checkout offers another
  swap until the chain says how the first ended. A swap that failed or was declined
  ends its attempt: the sheet offers Close, and Rip starts a new one.
- **USDC already held.** When a fresh balance read covers the price, Rip pays from it: no swap is offered for money the
  wallet holds, as after a swap whose Pack payment did not follow.
- **A wallet that never answers.** The checkout's wallet is wrapped by `answering` (`src/lib/wallet/wait.ts`): an approval
  ends with the wallet's answer or, 20 seconds after the buyer is back on the tab from a phone's wallet app, or three
  minutes in any case, with "Your wallet did not answer". The page sends only what a wallet hands back, so nothing was
  sent, and a signature that comes later is dropped. The sheet's own steps are bounded too (`SHEET_WAIT` in
  `src/lib/tokenPay.ts`): a swap not prepared in 30 seconds paid nothing, and one not confirmed in two minutes reads as
  unconfirmed, with its record still following the signature that was sent. Each ends on a screen with Close. The
  reads before a wallet is asked end too (`PREPARE_WAIT`, 30 seconds): a Pack list or balance request that never
  answers is dropped, and Rip can be pressed again.

One approval is on for every buyer on the token page's shelf (an App's checkout window keeps two). It was proven with
a real $25 Pack on mainnet on 2026-12-19, paid with a token through Seed Vault Wallet on a phone, which recompiled the
transaction through Jupiter's lookup table and appended its own guards; the Pack opened three seconds later.
The sheet decides when it shows a quote (`fitPackSwap`, `src/lib/packOneApproval.ts`): the swap is measured, route
caps 40, 30 then 24, beside a payment of the vault's shape, before any Pack is reserved. A swap that fits says "One
approval"; the press (`pressedSwap`) measures the fresh quote again, the sheet closes and Rip pays with the composed
transaction. One that fits at no cap keeps the unrestricted quote and says "Two approvals". A route that stops fitting
between the quote and the press sends her back to pick again. A wallet may raise the unit limit and append its own guard
instructions (Lighthouse) after the pair: the server reads the pair, not the rest. `composePackPayment`
(`src/lib/composedPayment.ts`) builds one transaction the Player alone signs and pays the fee of: a swap's instructions,
then the Pack's memo and transfer exactly as the vault issued them. It lands whole or not at all, so a swap that fails pays
nothing and a payment that fails undoes the swap; past Solana's size limit it throws `TransactionTooLarge` and the caller
falls back to two approvals. `ripPack(…, { compose })` signs it in place of the vault's own payment and names its
Purchase on the submit. The server (`checkComposedPack`, `src/server/purchases/packTx.ts`) takes it only for a live
reservation, only when the Player is its one signer and fee payer and it holds the issued memo, as its only memo
instruction, with the issued transfer straight after it, under the issued payment's blockhash (so it expires when the
vault's own would). A wallet may add instructions of its own after the pair, and may recompile it so that the pair's
accounts are loaded from the transaction's lookup tables (Seed Vault Wallet does): the server reads those tables from
the chain (`chain.lookupTables`) and checks the pair as the chain will read it (`paymentIn(bytes, tables)`);
`RECOMPILE=1` in `scripts/check-composed-pack.ts` proves it on devnet. A composed payment it refuses is not
sent: the reply and the server's `payment-not-sent` log line name the check that failed (`check`: `blockhash`,
`memo`, `transfer`, `signers`, `extra-signer`, `fee-payer`, `signature`, `second-memo`, `no-payment`, `looked-up`,
…), and the page says it after its words (or `hold-<state>` when the submit's answer was lost and the reservation is
no longer live) ("Kasor did not send this payment. Code: blockhash."), so a phone wallet that rewrites the
transaction is told apart from the browser. The operator's `adopt` reads a landed one
by the same rule (`checkComposedMessage`), against its reservation's issued payment when the record holds one. From then on the Purchase is followed under that transaction's signature and
blockhash, and it is sent through the server's own RPC alone: the vault's submit endpoint refuses a payment it did not
build. The vault opening such a Pack is proven on devnet only. Check, against a running devnet server:
`BASE_URL=<server> WALLET_KEY_FILE=<key> pnpm exec tsx scripts/check-composed-pack.ts`.
Whether live mainnet routes fit beside a $25 Pack's payment (read-only, nothing reserved or sent):
`NEXT_PUBLIC_NETWORK=mainnet pnpm exec tsx scripts/check-composed-pack-size.ts`; on 2026-12-18 seven of seven tokens
fit at the widest route cap, the largest at 1,154 of 1,232 bytes.
Whether the composed payment runs with a real swap in front (mainnet, simulated unsigned for public holders, nothing
reserved or sent): `NEXT_PUBLIC_NETWORK=mainnet pnpm exec tsx scripts/check-composed-pack-mainnet.ts`. A run that fails
must leave the treasury unchanged: Jupiter's price limit (6001) and a swap past its measured compute are the usual causes.

The purchase file is at schema 3 for this: a composed payment takes the place of the issued transaction's signature,
message, blockhash and slot once, in the write that accepts it; the memo, amount, mint, destination and issued bytes stay
fixed. Opening a schema 2 file copies it to `<file>.v2.<UTC time>.bak` first, and the build before refuses a schema 3
file. To go back to that build, stop the origin, back up the file and restore the old guard by hand with the statements in
[ADR 0002](../../docs/adr/0002-server-settles-paid-packs.md) ("Version 3"). Rows already paid by a composed payment
stay readable there.

Payment fixtures at `/dev/screens/token-pay-<state>` (`loading`, `no-funds`, `short-usdc`, `list`, `refused`,
`refused-only`, `refused-no-usdc`, `refused-covered`, `short`, `none`, `quoting`, `quote`, `moved`, `thin`,
`approving`, `failed`, `unknown`, `error`), from `test/fixtures/token-pay.ts`.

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


## Errors and warnings

An error or a warning is a toast: below the header on a phone, at the top right on a desktop, and inside the open
sheet when there is one. A component passes only the kind, the words and at most one action:

- `useToast()({ kind, text, action })` for something that just happened.
- `<ToastOf words={error} />` for words a screen holds: the toast is there while the words are, and goes when they
  clear, the component goes or the dialog around it closes.

An error stays until it is dismissed, a warning eight seconds, a plain toast three; held words stay as long as
they are held. The same message twice shows once, at most three are on screen, and a plain toast never pushes
out an error. The rules are in `src/lib/toasts.ts`, the component in `src/components/Toasts.tsx`.

Three problems are states of the screen and stay in the page, in one shared look, as
`<InPlace because="field | screen | disabled">`: the words beside a field about that field, a screen or sheet
whose whole content is the problem and its way out, and why a button cannot be pressed.

A checkout's notice goes through `<CheckoutNotice notice={...} />`: `noticeKind` (`src/lib/checkoutRun/noticeKind.ts`)
sorts its words into an error toast (a refusal or a failure, and any words nobody listed), a warning toast (a
decline, an expired price, changed terms) or a note that stays in the page (where the checkout is, such as
"Checking your Pack payment"). A notice with a token amount drawn in it stays beside the buttons it explains. A new
note or warning is added to the lists in that file.

`test/problems-are-toasts.test.ts` fails on a `role="alert"` or one of the old class names anywhere else. Fixture screens: `/dev/screens/toasts` and
`/dev/screens/toasts-sheet`. In a test, `toastsShown()` and `errorsShown()` (`test/helpers/toasts.ts`) read what
is on screen.

## Rip again with a Card

A Card’s Borrow can pay for another pack. Choose Rip again beside Perps
(`components/RipAgainPanel.tsx`). It shows the three cheapest packs of the Card's franchise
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

## Purchase check

`pnpm --filter @kasor/web purchase-check` walks buying a Pack and selling a Card on a running site up to the
signature, and signs nothing. It needs no key: each path names a public wallet address, and where the page would ask
the wallet to sign, the transaction is run on the chain unsigned (`simulateTransaction` through the site's own
`/api/rpc`) and declined, as a buyer who says no. It asks the site what a browser asks and runs the page's own
modules for the rest (`openCheckout` and the shelf, `tokenVerdictsRead`, `sheetReduce`, and the press of the swap
button in `src/lib/checkout/inputSwap.ts`, which the sheet runs too), so a fault in them stops it at the step where a
buyer would stop, with the words the buyer would read. A change to the payment or sale path quotes its output.

```bash
pnpm --filter @kasor/web purchase-check                               # kasor.app
pnpm --filter @kasor/web purchase-check --site beta                   # beta.kasor.app
pnpm --filter @kasor/web purchase-check --site http://localhost:3111  # a branch's dev server
```

- The paths are in `scripts/purchase-check/cases.json`, by the site's network; `--cases <file>` or
  `PURCHASE_CHECK_CASES` names another file, which is how a wallet of your own is checked without its address
  entering the repository. `pay` buys the Pack of `price` dollars on the page of `mint` with `"with": "usdc"` or
  `"token"`; `sell` sells a held Card `"for": "usdc"` or for the token `mint`; `sheet` asks only what the sheet of
  tokens says for a gap of `price` dollars, which a devnet server answers too (it reads the wallet on mainnet), so a
  branch's verdicts are checked on a local server. `--only <words>` keeps the paths whose title has them.
- Paying with a token presses the swap button twice, 2 seconds apart (`--presses`, `--wait`), so a quote that moved
  since the sheet opened is met. A press the sheet answers with new amounts is pressed again once. So is a swap
  the chain refuses (the market moved past its price limit, or it ran out of compute): the buyer keeps her tokens
  and presses again, the run says so as `SKIP`, and a second refusal in the same path fails it. Each path says how
  many presses the chain refused of those it ran: with `--presses 20`, a path that passes landed at least 20 of 21.
- A token payment is walked as the page offers it: the sheet's quote is measured beside the Pack's payment, the press
  reserves the Pack, and the one transaction the wallet is asked for (the swap, the vault's memo and its transfer) is
  run on the chain unsigned. It passes when that transaction runs whole and spends none of the wallet's own USDC; a
  swap that does not fit is said as two approvals and walked as before.
- What it cannot run, it says (`SKIP`): the Pack payment after a swap spends USDC that only a swap sent for real
  would bring, so it is issued and released but not run; the checkout's own sale route answers only the device that
  bought the Card, so the sale is built with the server's own builder (`saleIssuer`) from the site's Buyback Price;
  a sale and its swap that do not fit one transaction need Kasor's sale table, given as `SALE_LOOKUP_TABLE`.
- The Card it sells is someone's: the first held Card of a Collector Crypt machine near $25 whose Buyback Price is
  $60 or less, its holder read from the Card's own account on the chain. Nothing is offered to its holder and
  nothing is signed. Its holder can sell or move it at any moment: a Card that has left its holder when a sale path
  starts, or by the time its sale was refused, is set aside and the next one is used
  (`scripts/purchase-check/heldCard.ts`). Two such Cards in one path leave it not run (`SKIP`), never failed. A
  refusal while the holder still has the Card fails as before.
- A Pack payment reserves a Pack for the wallet. Every run cancels what it reserved and reads the Purchase back as
  cancelled and unpaid. A path that pays also leaves one public checkout session, which reads abandoned after 30
  minutes.
- It exits 0 when every step passed, 1 when a step failed and 2 when it could not run. A dev server names no
  network, so the command asks it which one it refuses; `--network devnet|mainnet` names it when the server cannot
  say. kasor.app refuses visitors
  from the United States with a 451, the API included, so it does not run from there.

A release on the server installs the web app's packages alone, so the workspace packages the page imports from
source have no `node_modules` there: `scripts/purchase-check/resolve.mjs` finds their imports from the web app, and
`test/purchase-check-install.test.ts` fails when anything the check loads imports a package the web app does not
declare. To try it as the server runs it: in a clean checkout, `corepack pnpm@10.24.0 install --ignore-scripts
--frozen-lockfile --filter ./apps/web...`, then from `apps/web`,
`node node_modules/tsx/dist/cli.mjs scripts/purchase-check.ts --journal`.

After a deploy that leaves kasor.app on the mainnet Worker, the publisher asks the server for one run of the default
paths (`purchase-check mainnet <commit>` to the receiver, which runs the live release's script as the unit
`kasor-purchase-check-mainnet`; a live release from before the check has no script, and nothing is run for it). It
gates nothing and rolls nothing back. A failed step is one `purchase-check-failed`
line in the journal, which the alert follower sends to the operator once for that commit, path and step; a run that
could not finish (four minutes at most; stopped, it still gives back what it reserved) fails the unit, which the
follower tells as well. A server whose receiver or follower is older than this does neither: the deploy log warns
that the check could not run, and `server-setup.sh mainnet --receiver` and `--alerts` bring them up to date. It runs on the server and not on the runner
because of the 451, and so that no bot token is needed in GitHub. A manual run of the workflow with `purchase_alert`
makes that run fail on purpose, to prove the message arrives.

## Pack checkout for other apps

Other apps open Kasor's window to let their players deposit with a Pack ([ADR 0015](../../docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md), the package in [`packages/checkout`](../../packages/checkout)). The server runs it only with `CHECKOUT_DB_FILE` (the sessions) and `CHECKOUT_APPS_FILE` (the registry), beside `PURCHASE_DB_FILE`. Register an app with `pnpm exec tsx scripts/checkout-app.ts <registry> <entry.json> > <key file>`; the key prints once.

Checkout file version 6 stores the App's look. Version 7 adds the network stamp after a backup. Version 8 adds the
`payouts` and `blocked` tables of [ADR 0019](../../docs/adr/0019-partner-payouts-are-signed-by-the-operator-and-recorded-from-the-chain.md) after a backup.
To roll back to the version 7 build, stop the origin, back up the live files, keep the two tables' rows as inserts
(`sqlite3 <file> -cmd ".mode insert payouts" "SELECT * FROM payouts" > payouts.sql`, then the same for `blocked`
appended to the file) and run `DROP TABLE payouts; DROP TABLE blocked; PRAGMA user_version = 7;` on the checkout file.
Going forward again recreates both tables empty: load the rows back with `sqlite3 <file> < payouts.sql` before the
next payout round.
To roll back further, to main before the stamp, [drain pending transactions](../../docs/adr/0016-a-token-pack-purchase-is-a-checkout-session-without-an-app.md#rolling-back-issued-app-transactions),
then do the same with `PRAGMA user_version = 6;` in place of 7.
Main ignores the stamp. Leave it in place and verify the network before restarting.
Earlier code requires the [version 5 backup](../../docs/adr/0016-a-token-pack-purchase-is-a-checkout-session-without-an-app.md#network-stamps-and-checkout-rollback).
Preserve and reconcile writes made after that snapshot.

- `/developers/checkout` is the guide, `/developers/checkout.md` its Markdown for coding agents and `/llms.txt` the index; each names the host it is read from. The package's source is served at `/developers/checkout/package/<file>` from `src/lib/developers/packageSource.ts`: after changing `packages/checkout/src`, rerun `pnpm exec tsx scripts/checkout-package-source.ts` (a test fails until then).
- `/developers/checkout/demo` is a pretend app on Kasor's own site. Register `scripts/checkout-demo-app.json` and give the server its key as `CHECKOUT_DEMO_KEY` (its id as `CHECKOUT_DEMO_APP` if not `kasor-demo`); its server half is `src/server/checkout/demo.ts`.
- The App share: `KASOR_URL=<the running server> CHECKOUT_RECORD_KEY=<key> pnpm exec tsx scripts/checkout-fees.ts [--app <id>] [--from <date>] [--to <date>]` lists the paid rips and what each app is owed, then every paid, delivered pack reserved from a published token page and what each page's owner is owed, by owner and page. Either share is half the Pack Fee in two parts: half of it for the rip, half once the Card is sold through the checkout (`--owner <wallet>` for one). The server answers it only when started with the same `CHECKOUT_RECORD_KEY`. An owner sees the same sum as "Earned" on Your communities (ADR 0018), and above their pages what Kasor still owes them and has paid them.
- The operator board ([ADR 0019](../../docs/adr/0019-partner-payouts-are-signed-by-the-operator-and-recorded-from-the-chain.md)): `KASOR_URL=<the running server> CHECKOUT_RECORD_KEY_FILE=<key file> BOARD_RPC_URL=<an RPC of the same network that serves transaction history> NEXT_PUBLIC_NETWORK=<network> pnpm exec tsx scripts/operator-board.ts [--port 4750]` serves a private page on this machine only (the public site refuses `/api/internal/*` and a server behind the Worker refuses whatever lacks the Worker's secret, so for such a site `KASOR_URL` is an SSH forward to the server's own port, opened with the board's key that `server-setup.sh <site> --logins` installs from `board.pub` in the stage, and `BOARD_ORIGIN_AUTH` is that secret; set `BOARD_SHARED_ORIGIN=<https origin>` when a private network's proxy, such as `tailscale serve`, also gives it an HTTPS address; the board still listens on this machine alone and refuses every other name): sales by day, Pack, door, page and app; what each page's owner has earned and been paid; the token pages with a switch that turns one off. Its Payouts view checks every row against the chain, then builds a round the operator signs in a browser wallet; the server records it from the chain (`POST /api/internal/checkout-payouts`). `BOARD_MIN_PAYOUT_USDC` (default 1) is the least a wallet is paid in a round; a wallet with no USDC account is left for a later round. It keeps the payouts it sent under `BOARD_STATE_DIR`, so one whose answer was lost is not paid again, and only one board runs per state folder (Linux only: the lock is an abstract socket that goes when its board exits). A sent payout the chain does not show stays spoken for: no read from an RPC behind a load balancer proves a transaction absent, and calling a landed payout dead would pay its wallets twice. After a few minutes the board marks it "not on chain yet"; once an explorer finds no such transaction, the operator runs the board once with `--not-landed <signature>` and its wallets are paid in the next round. The server needs `CHECKOUT_RECORD_KEY` set to the same key.
- The monthly fee reconciliation: The operator reads each of our machines' figures since launch from Collector Crypt's Earnings tab into a file, with the moment they read it (`{ "readAt": "2027-01-31T18:00:00Z", "machines": { "yu07w_vortex_25": { "packs": 1, "packFees": "0.25", "buybackFees": "0.25", "boughtBack": 1 } } }`), then `KASOR_URL=<the running server> CHECKOUT_RECORD_KEY_FILE=<key file> pnpm exec tsx scripts/fee-reconcile.ts <file>` prints Kasor's record for each machine beside the tab's, what token page owners have earned and are still owed, and every difference with its likely cause (a pack request without the partner key, a Card sold on Kasor's own screens or on Collector Crypt's own site, a fee that is not 2%). It exits 1 on any difference. Kasor's record counts a pack reserved before the reading once it is paid and delivered, and the sale's half once a checkout saw the Card sold: Kasor's own Rip screen keeps no record of a sale, so Cards from packs bought there always show as a buyback gap.
- A public checkout session (ADR 0016) has no App: `POST /api/checkout/sessions` with `{ destination, wallet }` opens one for the Packs on sale now and answers its secret once; Keep, `/sold`, `/sell-quote`, `/sell`, `/swap-quote` and `/swap` need that secret. Where swaps run, `/sell-quote` builds the Card's sale and its swap as one transaction for the wallet alone to sign and `/sell` takes it signed ([ADR 0017](../../docs/adr/0017-a-sale-and-its-swap-are-one-transaction-the-player-signs.md)); `SALE_SWAP_UNFIT` means the sale takes two approvals. The server reads Kasor's sale lookup table from `SALE_LOOKUP_TABLE` (made with `pnpm create-sale-lookup-table` in `apps/service`, its addresses from `scripts/sale-table-entries.ts`); without it only one-pool routes fit. Checks: `scripts/check-sale-one-transaction-devnet.ts` (devnet, through the routes) and `scripts/check-sale-one-transaction.ts` (mainnet, simulated, nothing sent). `GET /api/checkout/sessions?wallet=` lists a wallet's paid, unfinished public sessions; `GET /api/checkout/cards?wallet=` names, for each of the wallet's delivered Cards, the session, token and creator's page it was bought through (a Card it does not name came from Kasor's own Packs). The Card's screen and Your Cards decide Borrow and Rip again from it with `lendingOn` (`src/lib/lendingOn.ts`). It runs only when the server is given the Packs on sale (`packsOnSale`); without it a public open answers `CHECKOUT_OFF`. The swap is issued by the server, signed by the wallet, sent by the server and settled from finalized answers only; swaps run on mainnet only, and SOL is not offered as a destination.
- An unfinished public checkout resumes where its Purchase stands (`checkoutReturnPath` in `src/lib/checkout/tokenJourney.ts`): once its Card is known, on the Card's screen with `?session=`, where it offers the checkout's choices or shows the receipt; before that, on the token page with the Pack chosen and `&session=`, where `shelfStep` (`src/lib/checkout/shelfStep.ts`) puts the rip's wait over the page until the Pack opens and then lands on the Card. A paid Pack that cannot open now (the machine is out of Cards, its two hours are over, or it was refunded) gets no wait: the Purchase carries `stuck` (`packStuck` in `src/lib/packWait.ts`, from Collector Crypt's rules: two hours to open, a refund from 2 h 10 min on the next hourly run), and the token page and Your Cards say why with `stuckNotice` (`src/lib/purchaseWords.ts`) and the payment's or the refund's link. Above its Packs, in every layout and every tab and whether or not the address names a checkout, the token page also shows each unresolved payment of the connected wallet from that wallet's own purchase record (`walletPayments` and `ripStopped` in `src/lib/checkoutRun/walletPayments.ts`, drawn by `src/components/tokens/ShelfRecovery.tsx`): a Pack whose payment is unresolved offers no Rip, a payment that holds the wallet or has no Pack type on record holds every Pack, and a record that has not been read holds them too. The old address `/tokens/<mint>/buy/<pack>` only redirects to the token page.
- A deposit token's price and checks use the CoinGecko keys above. The swap into it runs on mainnet only: `SIM_WALLET=<a mainnet wallet holding USDC> [OUTPUT_MINT=<mint>] [USDC=<base units>] pnpm exec tsx scripts/check-deposit-swap.ts` quotes, builds and simulates it without signing.

## Hosting on Cloudflare

Push to `beta` for **beta.kasor.app** (devnet, Worker `kasor-beta`, GitHub environment `beta`).
Push to `main` for **mainnet** (Worker `kasor`, environment `production`). The independent
devnet.kasor.app sandbox and Solana programs stay outside this workflow.

**kasor.app and www.kasor.app** belong to one Worker at a time, and only
[the apex switch](../../scripts/deploy/apex.sh) moves them. Neither `env.beta` nor `env.mainnet` in `wrangler.jsonc`
has `routes`, because `wrangler deploy` and `wrangler triggers deploy` replace a Worker's whole set of custom
domains: beta.kasor.app stays attached to `kasor-beta` on its own, and a test fails if any Wrangler config names the
apex or gives either site a custom domain. Run the switch from the repository root with the deployment token's two
variables set, not while a deploy job runs, and with nothing else probing `/api/cc/generatePack` (it rate-limits; the
switch waits out a 429 for up to `APEX_WAIT` seconds, 120 by default):

```bash
scripts/deploy/apex.sh owner     # kasor or kasor-beta; fails if the two addresses are split or on another Worker
scripts/deploy/apex.sh mainnet   # go live: both addresses to `kasor`
scripts/deploy/apex.sh beta      # the undo: both back to `kasor-beta` (devnet), which keeps beta.kasor.app
```

Before it moves anything, the Worker's own address (kasor.kasor.workers.dev, beta.kasor.app) must answer a malformed
Pack request with a 400 that names its network, its Worker version and the commit of the origin behind it. After the
move it checks that all of the Worker's addresses are attached to it, then waits until kasor.app gives that same
answer and www.kasor.app redirects to kasor.app from the same Worker. If it stops partway, it says so: check
`apex.sh owner`, then run `apex.sh beta`. A mainnet deploy checks kasor.app while `kasor` holds it and its
workers.dev address otherwise, and rolls back if the owner changes before its check, so after an undo the next push
to `main` needs no other change. The public edge cache keys every entry by network, so neither Worker answers from
the other's copies after a move.

[Deploy website](../../.github/workflows/deploy.yml) installs the workspace, lints, checks types, tests
and builds in a job with no deployment environment or secrets. Public inputs in
[scripts/deploy/build.sh](../../scripts/deploy/build.sh) select the network, canonical URL and placeholder
RPC. The job archives Next before OpenNext replaces the output, then bundles the Worker with Wrangler.
A fresh job installs Wrangler 4.171.0 and its locked dependencies with lifecycle scripts disabled.
The deploy job uses the npm lock in scripts/deploy/cli and scans the prebuilt Worker
with the real settings. Both automatic sites use the same Wrangler upload with `--no-bundle`.
KV fills on demand. The build marker names the exact target, including the distinction between the
two devnet sites.

A site deploys only while its repository variable is `on`: `DEPLOY_BETA` for `beta`, `DEPLOY_MAINNET` for `main`. With the variable unset or set to anything else, a push or a manual run does nothing for that site.

Changes limited to docs, tickets, tests or Solana programs skip deployment. The origin archive
carries a SHA-256 of tracked file names, modes and blob IDs, public build inputs and tool versions.
[Input selection](../../scripts/deploy/inputs.py) excludes those paths and known Worker-only sources.
Unknowns count as shared. A matching running fingerprint skips installation, migration and restart.
The Worker still publishes and checks the actual running origin commit. A dispatch can rotate settings.

Run [server setup](../../scripts/deploy/server-setup.sh) as root for one site at a time.
Run `scripts/deploy/server-setup.sh beta` and then repeat with `--check`. The check fails until the
account's port restrictions are installed. Setup needs cgroup v2, systemd socket bind filters and bpftool.
Each site can bind its own live and trial ports. Its user slice denies the other site's ports.
The receiver requires exactly one TCP listener across IPv4 and IPv6, on literal `127.0.0.1`,
owned by the unit's MainPID. The coordinator must confirm that same destination in Cloudflare and
record the observed host and port in the site's root-only bootstrap file `vpc-target` (one line,
`127.0.0.1:3216` for beta or `127.0.0.1:3217` for mainnet). `--check` checks this local record.
No other login accounts may run services on the host.
The runner does not send the release to the server itself: it stores `origin.tar.gz` under `releases/` in the
site's backup bucket, sends the server its SHA-256, and deletes the object after the server has fetched and
checked it. A runner's own link to the server has been as slow as 0.1 MB a second.
A deploy never updates `~/bin/origin-receive.py` or the user units: root installed them from the reviewed
checkout. After a change to the receiver, `server-setup.sh <site> --receiver` from a reviewed checkout replaces it
alone and proves the new copy against the running site; `--check` fails while the installed receiver differs from
the checkout's. After a change to a unit, copy the file into place as the site's account from a reviewed checkout,
then run `--check`.
Provision beta and drill rollback before authorizing mainnet. Each site owns a private Unix account,
restricted SSH key, user units, R2 credentials, records and a release link at `~/SITE/kasor`.
The system tunnel runs as cloudflared with access only to its own credentials and configuration.
Give each site its own 32 random bytes encoded as 64 lowercase hex digits in
`ORIGIN_SHARED_SECRET` on its Worker and origin. The Worker replaces any caller value. The loopback
listener verifies and strips the header, including raw headers, before Next. Private Unix sockets serve local probes.
The Workers VPC binding uses the tunnel's private HTTP destination. Public hostname ingress rules
for Unix sockets do not establish that this private route can use one.

**Rotate without interrupting purchases.** Set the origin's unquoted `ORIGIN_SHARED_SECRET=new,old`
first, with no spaces. Restart it and run `--check` to test both values. Change the Worker's single
value to new through the settings dispatch, verify a purchase probe through the Worker, then drop old
on the origin, restart and check again. Never put the pair into Worker settings. A 403 is not retried.

Mainnet setup first starts the baseline held on copied records and checks the authenticated listener.
A legacy site from before token pages has no `checkout.sqlite` pair; setup creates both empty in the
legacy state first, exactly as the server would on its first start, so every later step finds four files.
The legacy account stays available for recovery until a separate `server-setup.sh mainnet --archive`.
For a failed cutover use `server-setup.sh mainnet --undo` only while the legacy state is authoritative.

Alerts: `server-setup.sh <site> --alerts` installs a follower of the site's journal
([kasor-alert.py](../../scripts/deploy/kasor-alert.py)) from the stage's `alert.env`, two lines:
`ALERT_TELEGRAM_TOKEN` and `ALERT_TELEGRAM_CHAT`. It sends the operator one Telegram message when the origin logs
`checkout-settlement-unverified` (a sale or swap that landed but could not be confirmed: the buyer was told it is
being checked by hand), once for each session and signature; when a paid Pack was not opened in time (`paid-overdue`:
its wallet may buy other Packs again, and that Pack stays held until its refund is recorded) or was written off with no
Card and no refund on record (`released-unresolved`), once for each purchase; when Collector Crypt names a refund the
chain proves but the lane only reports (`refund-found`), or one the chain does not prove (`refund-unproven`) or a day passes after a refund was due with none (`refund-missing`), once for
each purchase; when the
[purchase check](#purchase-check) after a deploy logs `purchase-check-failed`, once for each commit, path and step;
when a published page's token can no longer pay for its cheapest Pack (`token-unpayable`), once for each token and
UTC day; and when a `kasor-*` unit of the site fails, at most every ten minutes for one unit. An alert that cannot be sent stays owed
and is tried again, and after a restart the
follower reads on from the last line it wrote down. Setup sends a test message with the new settings before they
replace the ones in use, and `--check` asks Telegram for the chat with the installed settings.
Stop the new service and reconcile all activity first if activation began. The script requires a
root-owned undo-safe marker in the private setup directory for that case. If the new service acted
on records, keep those records and fix forward.

Before stopping the old service, the publisher runs `wrangler versions upload` without moving traffic.
The receiver installs with Corepack pnpm 10.24.0 and `--ignore-scripts` and tests migrations, the
catalogue and payment readiness on copies. Each automatic site needs an existing Worker and no pending
Durable Object migration. Custom domains are not part of a deploy: see the apex switch above.

The pause covers drain, stopped snapshot, symlink switch, held startup and probes, one
`versions deploy` call, public verification and the enabled restart. The hold keeps a failed release
from acting on buyer records before rollback is ruled out. Even some checkout GETs refresh sessions.
The Worker returns an uncached 503 with `ORIGIN_HELD`, a three-second Retry-After and a “Back in a
moment” message. The Pack page and checkout popup wait three seconds plus up to 750 ms of jitter.
Gateway errors without an origin identity become `ORIGIN_UNREACHABLE`. Reads and reservation replays
can retry. An ambiguous checkout write is never automatically replayed. A real Pack pause stays a refusal.
If the blockhash check fails, a reservation replay returns the stored transaction. Submit checks again.
An expired blockhash or lapsed hold can trigger one fresh reservation. **Ending a hold does not settle
the payment.** Kasor cannot know whether the buyer signed elsewhere. If the original payment finalizes
successfully, Kasor marks that Purchase paid, opens its Pack once and supersedes any fresh hold still open for the wallet.
A held origin returns a retryable response for shared token links and referred Draws. Other referral
failures are logged and the signed Draw is returned. Look for `phase refused` in
Actions for the stop-to-ready time and compare it with individual phase times.

The public check requires the Worker version, network and origin commit. Durable `ENABLED` commits
the release. From then on, restart only the held process and verify the current invocation's startup
file, active unit and listener. External checks run separately and fail the job loudly without restarting or
restoring records. Backups run every ten minutes even if acceptance cleanup is pending. The helper
copies the checked Purchase backup, three SQLite snapshots and the acceptance journal to the site's
R2 bucket. It skips a held live link. Keep the newest three quarantines outside the upload.

Each environment needs these six secrets. Keep the origin settings exclusively on the server.

| Secret | Contents |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Account owning the site |
| `CLOUDFLARE_API_TOKEN` | Deployment token scoped to that account and zone, including Workers versions, KV, bindings and custom domains |
| `ORIGIN_SSH_HOST` | SSH host or IPv4 address, without user or port |
| `ORIGIN_SSH_KEY` | Distinct private key for the forced command on `kasor-beta` or `kasor-mainnet` |
| `ORIGIN_SSH_KNOWN_HOSTS` | Host key line verified against the server console |
| `WORKER_SETTINGS` | Single-line dotenv entries for `NEXT_PUBLIC_NETWORK`, `NEXT_PUBLIC_SITE_URL`, `RPC_UPSTREAM_URL` and Worker-only secrets as inline values. No file references or shell expansion |

Normal uploads retain the Worker's secrets and Durable Objects. To rotate secrets, run **Deploy website**
on the matching branch with site `beta` or `mainnet` and **settings** enabled. Include all intended values,
including the shared header secret and the beta starter funder when rotating them. Leave that key out of mainnet. Build inputs contain
only public values and a placeholder RPC URL. Keep dotenv files outside the checkout.

| On a Node server | On the Worker |
|---|---|
| The Attestor's key and the drip funder's key are files (`ATTESTOR_KEY_FILE`, `DRIP_FUNDER_KEY_FILE`) | Secrets holding the files' contents (`ATTESTOR_KEY`, `DRIP_FUNDER_KEY`) |
| The partner key is a file (`CC_PARTNER_KEY_FILE`) | The secret `CC_PARTNER_KEY`, holding the file's text |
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

**Country blocks**, on mainnet only (`src/server/country.ts`): a visitor from a place in `src/lib/blockedPlaces.ts` is
refused every file of the app with one sentence (HTTP 451). The list is the places Jupiter's terms bar, as every token
sale swaps through Jupiter: 19 countries by Cloudflare's country code and four regions of Ukraine by its region code.
The Terms print the same list. Visitors from Canada and the United
Kingdom get no perps trade (Phoenix's terms bar them). The devnet sandbox is open to everyone.

Where perps are unavailable, the Borrow sheet still offers Rip again.

**The visitor's address** (`src/server/visitor.ts`): with `KASOR_HOST` set (`cloudflare` in the Worker, `origin` on
the server behind it) every limit counts a visitor by the address the Worker took from Cloudflare, and by nothing the
visitor can write. Without it, on a laptop, the local proxy's `x-real-ip` or `x-forwarded-for` is used.

### Deploy from a laptop

Use a clean Linux checkout of the reviewed commit, Node 22, Corepack, GNU tar, Python 3.12+, jq
and SSH. Coordinate with Actions so only one deploy runs. Start in a shell without deployment
credentials, at the repository root. Use an isolated build machine for untrusted dependencies.

```bash
set -euo pipefail
umask 077
export SITE=beta  # or mainnet
DEPLOY_DIR=$(mktemp -d)
export DEPLOY_DIR
commit=$(git rev-parse HEAD)
./scripts/lint.sh --js-only
pnpm --filter @kasor/web verify
python3 -B scripts/deploy/test_origin.py
python3 -B scripts/deploy/test_publish.py
python3 -B scripts/deploy/test_apex.py
python3 -B scripts/deploy/test_setup.py
scripts/deploy/build.sh "$SITE" "$commit"
```

For publication, use a second clean checkout of that commit with only the two tarballs in a
private `DEPLOY_DIR`. Export its absolute path, `SITE` and the same `commit`. Install Wrangler and
unpack first. Then load the six variables above from a private source with tracing disabled.

```bash
mkdir "$DEPLOY_DIR/cli"
cp scripts/deploy/cli/{package.json,package-lock.json} "$DEPLOY_DIR/cli/"
npm ci --prefix "$DEPLOY_DIR/cli" --ignore-scripts --no-audit --no-fund
python3 -B scripts/deploy/unpack-worker.py "$DEPLOY_DIR/worker.tar.gz"
```

```bash
(
  set -euo pipefail
  umask 077
  trap 'rm -rf -- "$DEPLOY_DIR"' EXIT
  printf '%s\n' "$WORKER_SETTINGS" > "$DEPLOY_DIR/settings"
  unset WORKER_SETTINGS
  node scripts/deploy/build-input.mjs
  scripts/deploy/publish.sh "$SITE" "$commit"
)
```

### Manual sandbox

Only for devnet.kasor.app, from apps/web, use its own settings and a separate build directory.
The manual sandbox retains the OpenNext cache population step.

```sh
export SETTINGS=/absolute/path/to/sandbox-settings
scripts/cloudflare.sh devnet build
scripts/cloudflare.sh devnet scan
scripts/cloudflare.sh devnet deploy
```

For a local preview from apps/web use `scripts/cloudflare.sh devnet preview`
after the build. Check it with `BASE_URL=http://127.0.0.1:8799 PACKS=none node scripts/check-worker.mjs`.

### Go back to the previous release

```sh
scripts/deploy/back.sh mainnet   # or beta
scripts/deploy/back.sh mainnet <live origin commit> <live Worker version>   # when it cannot read them itself
```

**Use it when** a release broke something that worked: the previous release is put back in minutes, and the fix
follows without the site waiting for it. **Do not use it for** a path that never worked: the previous release does
not have it either, so fix forward by the fast lane. Run it on the same word as a push to that branch.

Ana ships A, then B, and B breaks Sell. The command reads from the site what is live (B's commit and Worker
version), starts **Go back to the previous release** on the site's branch, and waits. The server installs a fresh
copy of A, proves it on a copy of today's records, then switches exactly as a deploy does: the same drain, held
start, Worker move, public check, accept and report, and the same rollback to B if any step before the accept fails.
The site ends on A's code with every payment recorded under B. **Records never go back.**
[The decision record](../../docs/adr/0024-a-site-goes-back-to-its-previous-release-on-todays-records.md) has the rules.

It refuses, changing nothing, and says why, when:

- **B changed a record file's schema** ("release B changed purchases.sqlite from schema 2 to 3"). A cannot open
  today's records. Go forward: revert B on the branch and push; if the revert's build cannot open the file either,
  stop the origin, back up the records and run that schema's downgrade from its decision record first.
- the Worker's settings changed since A's Worker version (going back would bring the old secrets back), or
  Cloudflare's list of versions could not be read back to it;
- something other than what the command read is live by the time it runs (a deploy landed first);
- no earlier release is recorded or kept. The server records what it accepts from the first deploy after its
  receiver was installed with this command, keeps the live release, the one before and one older, and never goes
  back to a release it has already left;
- the server's receiver is older than the command (install the reviewed `origin-receive.py`, as above).

Going back and deploys share one queue. Started while a deploy runs, it waits for it and then refuses, because
what it read is no longer live: run it again if the new release is the one to leave. It replaces a deploy that was
only waiting, which then never runs.

**A site that is down can still go back.** The command reads the live release from the site; when the site names
nothing it takes what the last finished run printed ("Worker … / origin …"), or the two values given by hand. A dead
origin's own records are copied for the trial once its backups are more than half an hour old, and the kept release
installs from the server's package store, asking the network only for a package the store lost; it must end with
exactly the packages the kept release has.

**Afterwards the branch still holds B, and the site holds deploys.** Every deploy of that branch is refused, with
the withdrawn release and its Worker version named, until one is started by hand naming that hold. So: push the
revert of B or its fix (that push's own deploy is refused and shows red), then

```sh
gh workflow run deploy.yml --ref main -f site=mainnet -f release_hold=<the withdrawn Worker version>   # beta: --ref beta -f site=beta
```

The go-back's last line and every refusal give that Worker version. Release the hold only when the branch no longer
holds what broke: the server cannot tell. Running an old run again releases nothing, since it names an older hold,
and the withdrawn commit itself stays refused. A revert whose build
inputs equal A's switches no origin. Every record file's schema version is listed in
`src/server/record-schemas.json`; a migration raises its number there, and `test/record-schemas.test.ts` fails
until it does. A release that writes a new kind of row adds a migration even if no table changes, so that an older
release refuses the file.

### Recover a release

After acceptance, go back to the previous release (above), or revert the bad change on the deployment branch and
push the reviewed fix. Keep the current records. If an older build refuses their schema, ship a compatible fix forward.
**Never restore a pre-deploy snapshot over purchases accepted since the deploy.**

A timer checks for abandoned switches every minute. After 15 minutes, or before a different
deployment begins, recovery restores the stopped snapshot only while the live link names the
unaccepted candidate. It quarantines displaced databases under the site's state directory.
If the old link is still live, recovery keeps its records. The timer has no Cloudflare credentials.
After a lost runner check Worker traffic separately.

For manual recovery, stop concurrent deployments first. Rollback acts on **any pending switch for
that site**, even if its SHA differs. Check the live symlink and pending directory first. From
apps/web use the site's restricted key, pinned SSH host and the failed SHA.

```sh
ssh "kasor-$SITE@$ORIGIN_SSH_HOST" rollback "$SITE" "$FAILED_SHA"
```

If SSH reports `accepted` or exits nonzero, leave the Worker in place and inspect both services.
For a confirmed Worker-only change the origin never switched. Restore just Worker traffic in that case.
Only after confirming the old origin is healthy, restore the previous 100% Worker version from the log.

```sh
pnpm exec wrangler versions deploy "$PREVIOUS_VERSION@100%" --env "$SITE" --yes
pnpm exec wrangler deployments status --env "$SITE"
```

On SIGTERM the server closes admission and waits up to 45 seconds for requests and active timer
cycles before closing the stores. A forced kill can interrupt an external operation after submission.
SQLite recovers committed transactions on reopen. Reconcile ambiguous payment or delivery outcomes
against the journal and chain before any retry. Never assume an interrupted payment failed.

Confirm both versions and all three probes again. Version rollback does not undo domain moves,
Durable Object migrations, KV writes or external secret rotations.

`check-worker.mjs` checks a running Worker, local or hosted: the first screen, that the build is of the network the
Worker names, the Attestor's key, that packs are sold through it (`PACKS=none` for a preview with no server behind
it), the limit past 20 requests a minute, and that the drip funds a new wallet once. Run it
again after a restart or a redeploy with `DRIP_WALLET=<that wallet>` (and, within the minute, `LIMIT=already-full`): the
wallet must still be refused and the limit still full. The target selects the Worker and its build network.
The upload refuses a build of the other network. A `.env` file in this folder would be copied into the Worker, so the
script stops when it finds one.

The Workers Free plan cannot run this app: it stops a request after 10 ms of CPU time, and rendering a screen takes
hundreds, so Cloudflare answers some requests with HTTP 503 and error 1102 instead of running them. After a deploy,
and before mainnet opens, run the page check against the hosted site:

```
BASE_URL=https://<hosted> CARDS=<a Card's address> node scripts/check-hosted-pages.mjs
```

It requests each Pack redirect, the Card page and their associated API reads, including the RPC route used for
Loans and Repay. The default is 200 loads over ten minutes (`LOADS`, `MINUTES`). Any 5xx fails the check and
prints the Cloudflare Ray ID.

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
App registry is optional for personal checkouts. Mainnet's buyback payer is read from real mainnet sales, so a
mainnet server opens checkouts once it sets `CHECKOUT_DB_FILE`. Devnet sales end in USDC. No lending pool is needed.

In **Your communities**, choose **Set up a token community** (`/token-pack/preview`). Enter the mint, open Edit page, then choose Packs and publish.
Your communities opens without a signature on its Published tab: the wallet's published pages with their visits,
buyers, Packs and volume. The wallet signs a message only to save, publish, unpublish or open the **Drafts** tab
(drafts are private, so the server hands them only to a signature; Edit on a published page opens its published
design unsigned, and signs only when the page holds saved changes it has not published;
`BASE_URL=<a devnet server with the checkout on> node scripts/check-your-communities.mjs` checks that arrival signs nothing). Choose Colour, Links and Packs offered and review the phone and laptop previews.
While a signature is asked for, the screen says it waits on the wallet, and a wallet that never answers ends the wait
as it does in the checkout (`answering`, `src/lib/wallet/wait.ts`). A page sells its owner's choice of the Packs on
sale; once none of that choice is on sale it sells every Pack on sale, on its shelf and in its checkout alike
(`pagePacks`, `src/lib/tokenPack/community.ts`).
On mainnet the origin checks every published page's token every ten minutes against the cheapest Pack the page sells
(`pagePacks` of the Packs on sale), with the buyer's own check of its market (`verdictFor`) and the swap rules a buyer's
swap is held to (`tokenPayability`, `src/server/tokenPack/payable.ts`). While no swap sells
that price of the token for USDC, the owner's card on Your communities greys its Pack under a "Can't pay with <token>"
badge, and the editor shows the badge; its info says since when and why. The
first time is kept in `<CHECKOUT_DB_FILE>.pages.payable.json` across restarts, and the change logs `token-unpayable`
for the operator's alert. A busy swap service or an unread price changes nothing. Fixture: `/dev/screens/your-pages-unpayable`.
Only one publication per mint is live. Reset restores automatic defaults and preserves the draft and reports. Copy link opens
`/tokens/<mint>`. Copy button gives a normal link that also attempts a desktop popup.
No creator has App credentials or authority over a buyer’s wallet.

Keep the checkout file, its adjacent `.pages` database and the purchase file together across
backups and restores. One Node origin owns writes and short-lived challenges. Set
`TOKEN_PACK_ORIGIN` to the site's public addresses, comma-separated (the first is the main
one), to enable creator pages and signed recovery: a signed message names the address the
wallet is on, so a site served at several addresses lists each.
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
server, `BASE_URL=http://localhost:3196 node scripts/check-token-community.mjs` publishes a test
page, opens it in a clean browser and unpublishes it. Add `BUY_DEVNET=1` to buy one devnet Pack through the button, unpublish, reload and Keep.
For a connected Android device, forward a local port to the test browser’s DevTools socket and
reverse-forward the dev server port and a spare local port for the static button host over USB.
Set `PHONE_CDP` to the local DevTools URL and `SITE_PORT` to that spare port. The check signs
with a throwaway demo owner on both devices and taps the embedded link on the phone. Paid
mode uses a separate desktop demo buyer. The script checks all six visits on the private report
before any purchase. Allow the one-minute request window to clear between runs on a shared IP.

### Who may manage a mint
Devnet accepts any signing wallet. Mainnet checks on every signed write that the wallet is the token's controller (`tokenAccess` in `src/server/tokenPack/ownership.ts`, ADR 0021): its update authority, its pump.fun creator (the PumpSwap pool's once graduated) or its fee-sharing admin, or the wallet its Squads v4 vault named with the memo `kasor:claim:v1:<mint>:<wallet>`. A refusal says why on the entry screen; a vault-held token also shows the memo to execute. A pack reserved from a page owes its owner only while they still pass the rule. Only the entry list and the reservation reuse a check, for one minute.

The rule's tests replay mainnet accounts recorded for each case (`test/fixtures/control/`, re-record with `MAINNET_RPC_URL=<mainnet RPC> pnpm exec tsx scripts/record-control-fixtures.ts [case…]`) and Squads memo transactions recorded on devnet (`test/fixtures/control/squads-memo/`, `scripts/record-squads-memo-fixtures.ts`).

### Community bots' settings and addresses
One Telegram bot and one Discord application per network (ADR 0023); their public names, application ids and keys are in `src/server/channels/bots.ts`. The tokens are the origin's alone:

- **Where they live.** The GitHub environment secret `ORIGIN_BOTS` (`beta`, `production`) holds `TELEGRAM_BOT`, `DISCORD_BOT` (`on` or `off`), `TELEGRAM_BOT_TOKEN` and `DISCORD_BOT_TOKEN`, one per line. Every deploy searches the Worker build for the tokens, then sends the settings to the server before anything moves (`bots` in `scripts/deploy/origin-receive.py`), which writes `~/state/<site>/bots.env`, so a deploy whose release is unchanged still lands a change. With no `ORIGIN_BOTS` the file stays as it was. A token is never a Worker setting: `build-input.mjs` and `cloudflare-settings.mjs put` refuse one.
- **The switch.** A bot runs only while its switch says `on` and its token is there, on the enabled live origin (trial and held servers are never told where the file is). The origin looks at the file before every call out and reads it again when it changed: change `ORIGIN_BOTS` and deploy, no restart. To stop every bot at once with no deploy, the operator creates `~/state/<site>/bots.off`; removing it lets them run again.
- **Calls out.** Every call to Telegram or Discord goes through `botTransport` (`src/server/channels/transport.ts`): nothing goes out with the bot off, the token must first prove to be its network's bot, and an answer or a log never holds a URL, a header, a body or error text.
- **Calls in.** The platforms call `POST /api/hooks/telegram` and `POST /api/hooks/discord` on the network's own site. The Worker checks each before the country rules and before parsing (`worker/hooks.ts`): Telegram's secret header against `HMAC-SHA256(ORIGIN_SHARED_SECRET, "telegram-webhook:<network>")` (either value during a rotation), Discord's Ed25519 signature of timestamp and body, at most five minutes old and naming our application. A call that passes goes to the origin over the origin binding; anything else there is refused (401 for a failed check, which Discord's own test of the address expects).
- **Registration.** The enabled live origin gives each platform its address 15 s after it starts and again whenever a bot is switched on or its token changes (checked every minute): Telegram's `setWebhook` with the derived secret, Discord's interactions endpoint. A rotated `ORIGIN_SHARED_SECRET` reaches Telegram at the live start that brings it.
