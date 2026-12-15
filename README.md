<p align="center">
  <img src="docs/images/banner.png" alt="Kasor: risk the Card, not your cash" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Solana-devnet-9945FF?style=flat-square&logo=solana&logoColor=white" alt="Solana devnet">
  <img src="https://img.shields.io/badge/Anchor-0.31-1E1E1E?style=flat-square" alt="Anchor 0.31">
  <img src="https://img.shields.io/badge/Rust-sBPF%20v3-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust, sBPF v3">
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7">
  <img src="https://img.shields.io/badge/LiteSVM-0.18-4B5563?style=flat-square" alt="LiteSVM 0.18">
</p>

**Kasor is trading card Packs for token communities, and the financial layer for those Packs.** Any Solana token gets a page of graded-card Packs: its holders rip a Pack, and can sell the Card they pull for the token. Around that, Kasor adds new ways to pay for a Collector Crypt Pack (USDC, any token you hold, a seat in a Pack Split, or a loan on the Card you just pulled) and new ways to use the Card that comes out of it: sell it back, borrow USDC against it for a perp trade or a prediction-market bet, rip again with it, or deposit its value in another app.

> **Try it:** [kasor.app](https://kasor.app) is the token-first build: find a token and rip a Pack from its page. [devnet.kasor.app](https://devnet.kasor.app) is the build with Borrow, perp trades, prediction markets and Pack or Pump. Both run on Solana devnet and need no wallet and no real money: the page makes a practice wallet and funds it with devnet USDC.
>
> **Devnet today.** The program is deployed on Solana devnet as `DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh`. Keys, RPC endpoints and API keys are supplied by whoever runs each part; none are in this repository.

## How it works

1. **Rip a Pack.** Ana buys a $50 Pack from a Collector Crypt gacha machine in the app and the **Reveal** shows her **Card**. Collector Crypt promises to buy that Card back at its **Buyback Price** for the length of the **Buyback Window**.
2. **Borrow against it.** Instead of keeping or selling, Ana **Deposits** the Card into a **Custody** the program controls and **Draws** USDC from the **Pool**: a share of the Buyback Price, with a fee (a percentage of what she borrows) added to the debt. The **Attestor** checks the Card's Buyback Window with Collector Crypt and co-signs the Draw; the program fixes the **Deadline** and the exit terms in the **Loan**.
3. **Use the USDC.** On devnet the Draw can carry a bet on a prediction market in the same transaction, so Ana approves once; mainnet offers no prediction markets yet. On mainnet the USDC can open a perp trade on Phoenix; on devnet that trade is practice.
4. **Exit.** Ana **Reclaims** by repaying the debt and the Card returns to her wallet. Or the Card is sold: a **Settle** sells it to Collector Crypt, repays the Pool and pays Ana what is left. She can Settle at any time; after the Deadline anyone can, and the **Settle Bot** does. If the buyback fails past the **Grace Period**, anyone can **Forfeit** the Loan and the Card goes to the Treasury.

Reveal, Card, Custody, Draw, Deadline and the other terms are defined in [`GLOSSARY.md`](GLOSSARY.md) and used the same way in the code and the app.

<table>
  <tr>
    <td width="25%"><img src="docs/images/rip-a-pack.webp" alt="Rip a Pack"></td>
    <td width="25%"><img src="docs/images/reveal.webp" alt="The Reveal: keep, sell, or borrow and trade"></td>
    <td width="25%"><img src="docs/images/loan.webp" alt="A Loan with a perp trade open"></td>
    <td width="25%"><img src="docs/images/market.webp" alt="A prediction market"></td>
  </tr>
</table>

## The CoinGecko Long Tail entry

Four pieces were built for the Long Tail track ("Consumer Apps with Coingecko Data"). The first is [kasor.app](https://kasor.app), the token-first build, where a Pack is opened from a token's page. Pack or Pump lives on [devnet.kasor.app](https://devnet.kasor.app); the token-first build keeps its coin reads (the trending strip) and sends a Pack's own address to the first screen.

- **Packs for a token's community.** Ana holds BONK. On the first screen she types "bonk": CoinGecko's pool search finds the token, and a strip above shows the coins trending on Solana with their day's change. BONK's page shows every Pack on sale wearing BONK's name and logo, both read from CoinGecko. She rips a $25 Pack with USDC and the Reveal shows a graded Card. She can keep it, sell it for USDC, or **sell it for BONK**: the sale to Collector Crypt and the swap of its USDC into BONK through Jupiter are one transaction she approves once (two approvals when the route does not fit beside the sale). The swap runs on mainnet only; on devnet the sale ends in USDC. A Rip reads nothing about the token: a Pack is paid in USDC, so no token's price or market can hide or block one. Your Cards groups her Cards by the token each came from and shows what each is worth in that token at CoinGecko's price, as a figure and the token's icon. A token's on-chain owner can design its page (colour, links, which Packs) and share it. Open [a token's Packs](https://kasor.app/?token=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263).

<table>
  <tr>
    <td width="25%"><img src="docs/images/token-find.webp" alt="The first screen: find a token, with the coins trending on Solana and CoinGecko's credit"></td>
    <td width="25%"><img src="docs/images/token-page.webp" alt="BONK's page: a Pack wearing the token's logo, with Rip"></td>
    <td width="25%"><img src="docs/images/token-card-sell.webp" alt="A Card pulled from a token's Pack: sell it for the token or for USDC (a fixture screen with a sample Card)"></td>
    <td width="25%"><img src="docs/images/creator-entry.webp" alt="A creator's entry: design your token's page"></td>
  </tr>
</table>

- **Pack or Pump.** Ana has $25. A Pack's page opens a screen that sets what $25 did in that Pack beside what $25 did in the new Solana coins of the same week: each coin bought when its launch hour closed and held 72 hours, in four bands (doubled or more, about even or up, lost 10 to 50%, lost over half), with real coins as examples. On 2026-12-10 the board held 620 coins: 70% lost over half and under 1% doubled. Chips for the coins trending on Solana, or any coin's address, set the Pack beside that one coin instead: its worst, typical and best three days held, over every start hour of its last 30 days, against the Pack's worst, typical and top pull; the link keeps the coin (`?coin=`). The screen never says a Pack is safer; both are bets, and a Pack has a floor. Open [a Pack's board](https://devnet.kasor.app/packs/pokemon_25/pack-or-pump).
- **Pay with any token you hold.** A Player short of USDC pays for a Pack, a Pack Split seat or a Loan's repayment with another token. Before the swap, every token in the wallet gets a verdict from CoinGecko data: can pay, thin market or can't pay, with the reason in plain words. Try it read-only at [`/check-wallet`](https://devnet.kasor.app/check-wallet).
- **Pack checkout for other apps.** Ben's perps app adds a "Deposit with a pack" button with one call. His player rips a Pack in Kasor's window, sells the Card and comes back with USDC to deposit; if Ben's app takes another token, the window shows the sale in that token at CoinGecko's price and checks its market before offering the swap. The guide is at [`/developers/checkout`](https://devnet.kasor.app/developers/checkout), with a Markdown copy for coding agents.

<table>
  <tr>
    <td width="33%"><img src="docs/images/pack-or-pump.webp" alt="Pack or Pump: $25 in a Pack beside $25 in new coins"></td>
    <td width="33%"><img src="docs/images/checkout-token.webp" alt="The pack checkout inside another app, paying with a token, each with a verdict"></td>
    <td width="33%"><img src="docs/images/checkout-sold.webp" alt="The Card sold: the deposit shown in the app's token at CoinGecko's price"></td>
  </tr>
</table>

### How CoinGecko API is used

Every call is made by the server; the browser never sees a key. The Analyst key is asked first (`pro-api.coingecko.com/api/v3`) and the free Demo key is the fallback (`api.coingecko.com/api/v3`). The paths are written in three files: [`coingecko.ts`](apps/web/src/server/coingecko.ts) (tokens, search, verdicts), [`coingeckoReads.ts`](apps/web/src/server/packOrPump/coingeckoReads.ts) (Pack or Pump's board) and [`coinRange.ts`](apps/web/src/server/packOrPump/coinRange.ts) (one coin and the trending coins).

| Endpoint | What Kasor does with it |
|---|---|
| `/onchain/pools/megafilter` (Analyst) | Pack or Pump: every Solana pool created in a given hour, 73 to 168 hours ago, to find the week's launches |
| `/onchain/networks/solana/new_pools` | Pack or Pump's own recorder: the newest launches, read once in each hour, so the board keeps filling on the Demo plan |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | Pack or Pump: a coin's hourly candles, for its price at the close of its launch hour and 72 hours later; for one chosen coin, 720 hours of its deepest pool, every three-day hold in them |
| `/onchain/search/pools` | Token search: every token whose name or ticker holds the words typed on the first screen, from the first page of pools found. Solana's tokens come first, and a coin CoinGecko lists comes before a copycat ([`read.ts`](apps/web/src/server/tokenPack/read.ts)) |
| `/onchain/networks/solana/trending_pools` | The first screen's "Trending on Solana" strip, and Pack or Pump's chips: the coins of Solana's trending pools, one per coin, kept ten minutes |
| `/onchain/networks/solana/tokens/{address}?include=top_pools` | Pack or Pump against one coin: its name and picture and its deepest pool, the source of its prices |
| `/onchain/networks/solana/pools/multi/{addresses}` | Pack or Pump's recorder: a new pool's early volume, to keep only launches that traded the floor |
| `/onchain/networks/solana/tokens/multi/{addresses}` | A token's name, ticker, picture, decimals, price, day's change and liquidity. It names and dresses a token's page and its Packs, prices a Card in its token on the Card's screen and Your Cards, and feeds every token verdict, the checkout's deposit token and Pack or Pump's "gone" rule (under $1,000 of liquidity left) |
| `/onchain/networks/solana/tokens/{address}/info` | The verdict's safety rules: trust score, mint and freeze authority, holders, the share ten wallets hold. On a token Card's Sell row the same read only adds a quiet notice ("BONK's creator can still mint more of it."); it refuses nothing |
| `/onchain/networks/solana/tokens/{address}/pools` | The verdict's depth rule: what selling the amount would move the price in the token's largest pool, and the age of its oldest pool |
| `/simple/price` | USDC's price in the Player's own currency, so amounts read in it |

- **The rules** are plain functions tested on recorded CoinGecko answers: the verdict in [`tokenVerdict.ts`](apps/web/src/lib/tokenVerdict.ts), Pack or Pump's coins in [`rule.ts`](apps/web/src/server/packOrPump/rule.ts). The recordings are in [`apps/web/test/fixtures/coingecko`](apps/web/test/fixtures/coingecko).
- **The board is computed by a job** ([`job.ts`](apps/web/src/server/packOrPump/job.ts)) and stored, so the screen never waits on CoinGecko and keeps working on the Demo plan's credits.
- **Attribution** follows CoinGecko's attribution guide. Its own API lockup, unaltered, with "Data powered by" beside it and a link to its API page, stands on the screens that are about a token's market data: the first screen and token search, a token's page, the token comparison at `/tokens`, the creator's entry, the wallet check, Pack or Pump and the developers guide. Where one price stands among other things, the guide's text credit "Price data by CoinGecko", linked to CoinGecko, stands beside it: under a Card's worth in its token, inside the pay-with-a-token sheet, and in every page's footer, which covers Your Cards. The checkout window links "CoinGecko's price" in its own sentence. One test pins which screens draw which credit ([`coingecko-credit.test.tsx`](apps/web/test/coingecko-credit.test.tsx)).
- **Token pictures** are CoinGecko's too: a token's logo is the picture CoinGecko lists for it, drawn on its Packs, on the Card's back and beside every amount.
- [`apps/web/README.md`](apps/web/README.md) has the verdict's rules in order, with their thresholds, and the board's method in full.

### How Solana is used

- **A program** ([`programs/kasor`](programs/kasor), Anchor, deployed on devnet as `DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh`) holds each Card in Custody, lends USDC from the Pool and enforces a Loan's exits for Core, pNFT, legacy NFT and compressed Cards. It also runs Pack Split: seats, the pot, and handing the Card to the winner.
- **Collector Crypt's programs** sell the Pack and buy the Card back. A Settle sells the Card to Collector Crypt against its signed Quote and repays the Pool in one transaction.
- **One approval where the chain allows it.** A Card's sale to Collector Crypt and the swap of its USDC into the token are one transaction the Player signs ([`saleSwap.ts`](apps/web/src/lib/saleSwap.ts), [`docs/adr/0017`](docs/adr/0017-a-sale-and-its-swap-are-one-transaction-the-player-signs.md)). A token swap and a Loan's repayment are one transaction ([`exits.ts`](apps/web/src/lib/exits.ts)); a member's swap and Pack Split seat are one transaction ([`tokenSeat.ts`](apps/web/src/lib/packSplit/tokenSeat.ts)); a Draw and a prediction-market bet are one transaction. Swaps route through Jupiter.
- **Rip again needs no new instruction.** A Draw pays USDC to the Player's own account, so a Pack bought with a Loan is a Deposit, a Draw and the Pack's payment ([`ripAgain.ts`](apps/web/src/lib/ripAgain.ts), [`pack.ts`](apps/web/src/lib/followUps/pack.ts)).
- **The checkout trusts the chain, not the browser.** The integrating app's server reads the session from Kasor, which confirmed the Card's sale on chain before reporting it ([`docs/adr/0015`](docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md)).
- **Pack or Pump's coins are Solana launches:** pools on Solana DEXes and launchpads, read through CoinGecko's on-chain endpoints.

- **A token's page is its mint.** `/?token=<mint>` opens the exact Solana mint. On mainnet a creator may manage a mint's page only by signing with its metadata update authority or its pump.fun bonding-curve creator; devnet accepts any signing wallet ([`ownership.ts`](apps/web/src/server/tokenPack/ownership.ts)).

### What runs on devnet, and what is mainnet only

| | Devnet (both hosted sites, and a local run) | Mainnet |
|---|---|---|
| Token search, a token's page, token verdicts, Pack or Pump (on devnet.kasor.app) | Run. CoinGecko's data is mainnet's, read live | Not deployed |
| Rip a Pack, the Reveal, selling the Card for USDC, Borrow, Pack Split, the pack checkout | Run for real, with devnet USDC | Not deployed |
| Selling a Card **for the token**, paying with a token you hold, repaying with a token | The amounts are shown at mainnet's prices, but no swap is sent: Jupiter does not run on devnet, so the sale ends in USDC | Built: the sale and its swap as one approval, two when the route does not fit. Tested on recorded answers and read-only simulation; never run with real funds |
| Perp trades on Phoenix | Practice only: Phoenix has no devnet | Built, never run with real funds |
| Prediction markets | Run | Hidden |

Kasor has sent no mainnet transaction. Everything a judge can press is on devnet.

Everything in this entry was built from December 1, 2026; the list with its code is in the next section.

## Built from December 1, 2026

Kasor existed before the event, as a way to borrow against a Card. The CoinGecko entry is a separate feature and newer: nothing in the repository read CoinGecko before December 1, and a token's Packs were started on December 11.

The Solana Perps and Prediction Markets hackathon opened on December 1, 2026 at 13:30 UTC. The tag `pre-event-baseline` marks `main` as it stood then, and every commit keeps its original date:

```sh
git log --oneline pre-event-baseline..main      # merged after the event opened
git log --since=2026-12-01T13:30:00Z            # committed during the event
```

**Before the event:** the program with Core and pNFT Loans, Settle and Forfeit; the SDK; the Attestor and the Settle Bot; the app's Pack rip, Reveal, Borrow and Loan screens; a first prediction-market integration, where a Draw and a bet share one approval ([`pm-swap.ts`](apps/service/src/pm-swap.ts)); and opening a perp trade on Phoenix.

**During the event:**

- **Prediction markets a Player can browse and follow.** Market cards by category ([`MarketCard.tsx`](apps/web/src/components/MarketCard.tsx)), a market's own screen with a bet sheet ([`MarketScreen.tsx`](apps/web/src/components/MarketScreen.tsx), [`BetSheet.tsx`](apps/web/src/components/BetSheet.tsx)) and a price line and trade list rebuilt from on-chain swap transactions ([`history.ts`](apps/web/src/lib/pm/history.ts), [`marketHistory.ts`](apps/web/src/server/marketHistory.ts)). On devnet the list also shows a few World preview markets, simulated with play money and settled on the real result ([`worldSource.ts`](apps/web/src/server/worldSource.ts)).
- **Closing a Phoenix perp trade from the Loan** and bringing its USDC back to repay ([`phoenix.ts`](apps/web/src/lib/phoenix.ts)).
- **Pack Split.** Two to six Players split one Pack and the true Answer wins the Card. The design was decided just before the event opened ([`docs/adr/0006`](docs/adr/0006-pack-split-decided-by-the-pull.md)); the program instructions and the screens were written during it ([`pack_split.rs`](programs/kasor/src/instructions/pack_split.rs)).
- **Legacy NFT Cards**, a third Card standard beside Core and pNFT ([`legacy_asset.rs`](programs/kasor/src/legacy_asset.rs)).
- **Pay with a token you hold.** A Player short of USDC rips a Pack or repays a Loan from another token through a Jupiter swap, and any Player can pay a Pack Split seat with one ([`tokenPay.ts`](apps/web/src/lib/tokenPay.ts), [`swapFit.ts`](apps/web/src/lib/swapFit.ts), [`tokenSeat.ts`](apps/web/src/lib/packSplit/tokenSeat.ts)). Each token gets a verdict from CoinGecko data first ([`tokenVerdict.ts`](apps/web/src/lib/tokenVerdict.ts), [`tokenVerdicts.ts`](apps/web/src/server/tokenVerdicts.ts)), with a read-only preview at `/check-wallet`.
- **Pack checkout for other apps.** A perps app opens Kasor's window at its deposit with one call ([`@kasor/checkout`](packages/checkout/README.md)); the Player rips, sells the Card and comes back with USDC, and the app's server reads the sale Kasor verified on chain ([`routes.ts`](apps/web/src/server/checkout/routes.ts), [`docs/adr/0015`](docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md)). [`apps/checkout-demo`](apps/checkout-demo) is a pretend perps app that uses it. The window takes a token for the Pack and can end with a swap into the app's own deposit token, priced and checked with CoinGecko ([`depositQuote.ts`](apps/web/src/server/depositQuote.ts)); the guide for developers and coding agents is [`DeveloperPage.tsx`](apps/web/src/components/developers/DeveloperPage.tsx).
- **Packs for token communities** (from December 11; `git log --since=2026-12-11 -- apps/web/src/server/tokenPack apps/web/src/components/tokens`):
  - Token search and the trending strip, from CoinGecko ([`read.ts`](apps/web/src/server/tokenPack/read.ts), [`TokenFindView.tsx`](apps/web/src/components/tokens/TokenFindView.tsx)).
  - A token's page: every Pack with the token's logo and colour, ripped in place ([`MintStore.tsx`](apps/web/src/components/tokens/MintStore.tsx), [`api.ts`](apps/web/src/server/tokenPack/api.ts)).
  - A checkout any Player opens for a token, with no integrating app, found again by her wallet ([`routes.ts`](apps/web/src/server/checkout/routes.ts), [`useTokenCheckout.ts`](apps/web/src/components/tokens/useTokenCheckout.ts)).
  - Selling a Card for the token: the sale and its swap are one transaction the Player approves once, built from Collector Crypt's signed Quote and a Jupiter route at the sale's own size, with a least amount out ([`saleSwap.ts`](apps/web/src/lib/saleSwap.ts), [`CardCheckout.tsx`](apps/web/src/components/tokens/CardCheckout.tsx), [`docs/adr/0017`](docs/adr/0017-a-sale-and-its-swap-are-one-transaction-the-player-signs.md)).
  - A creator's page for a token, with its visits, buyers and volume ([`CreatorEntryView.tsx`](apps/web/src/components/tokens/CreatorEntryView.tsx), [`ownership.ts`](apps/web/src/server/tokenPack/ownership.ts), [`report.ts`](apps/web/src/server/tokenPack/report.ts)).
  - Your Cards as a shelf per token, and an amount of a token shown as its figure and icon ([`YoursShelves.tsx`](apps/web/src/components/YoursShelves.tsx), [`TokenAmount.tsx`](apps/web/src/components/TokenAmount.tsx)).
  - Comparing a Pack with buying the token outright, at `/tokens` ([`TokenPacksView.tsx`](apps/web/src/components/tokens/TokenPacksView.tsx)).
- **Pack or Pump.** What a Pack's price did in the Pack beside the same money in the week's new Solana coins, from CoinGecko's on-chain data ([`rule.ts`](apps/web/src/server/packOrPump/rule.ts), [`job.ts`](apps/web/src/server/packOrPump/job.ts), [`PackOrPumpScreen.tsx`](apps/web/src/components/PackOrPumpScreen.tsx)).
- **Rip again with a Card.** A Card's Borrow can pay for the next Pack, with no change to the program ([`ripAgain.ts`](apps/web/src/lib/ripAgain.ts), [`RipAgainPanel.tsx`](apps/web/src/components/RipAgainPanel.tsx)).
- **A smaller program.** Built as sBPF v3 with one error builder ([`errors.rs`](programs/kasor/src/errors.rs)).
- **One builder for every Exit** in the SDK, shared by the app and the Settle Bot ([`exit.ts`](packages/sdk/src/exit.ts), [`docs/adr/0009`](docs/adr/0009-exits-are-built-by-the-sdk.md)).

## Architecture

| Piece | What it does |
|---|---|
| [`programs/kasor`](programs/kasor) | Anchor program. Holds Cards in Custody and USDC in the Pool, records Loans and enforces their exit terms for Core, pNFT, legacy NFT and compressed Cards. Also holds Pack Split |
| [`programs/cc_stub`](programs/cc_stub) | Test double for Collector Crypt's buyback program that pays a wrong amount on request. Never deployed |
| [`programs/cpi_relay`](programs/cpi_relay) | Test double that calls Kasor from inside another program, for the instructions that must be called directly. Never deployed |
| [`packages/sdk`](packages/sdk) | TypeScript client generated from the IDL with Codama, plus the Draw plan, the Settle rule and the Exit builder |
| [`apps/service`](apps/service) | The **Attestor**, which checks a Draw against Collector Crypt and co-signs it, and the **Settle Bot**, which settles each Loan after its Deadline from its own key |
| [`apps/web`](apps/web) | Next.js app, phone first: Packs, the rip, Borrow, Loans, Rip again, prediction markets, perps, Pack Split, Pack or Pump and the pack checkout's window. Its server imports the Attestor |

A judge following a prediction bet can read it end to end: the app builds the bet in [`apps/web/src/lib/pm`](apps/web/src/lib/pm), the Attestor places it inside the Draw in [`apps/service/src/pm-swap.ts`](apps/service/src/pm-swap.ts) and [`attestor.ts`](apps/service/src/attestor.ts), and the program checks the Draw in [`programs/kasor/src/engine.rs`](programs/kasor/src/engine.rs).

## Quick start

Requires Node 22 and pnpm 10. The web app, the SDK and the service need nothing else, and everything below runs on Solana devnet:

```sh
git clone https://github.com/AiltonSavio/kasor && cd kasor
pnpm install --frozen-lockfile

# Settings: a free CoinGecko Demo key (coingecko.com/en/api) and two files the server keeps Pack sales in.
mkdir -p .data
{
  echo "COINGECKO_DEMO_API_KEY=<your key>"      # an Analyst key goes in COINGECKO_PRO_API_KEY instead
  echo "PURCHASE_DB_FILE=$PWD/.data/purchases.sqlite"
  echo "CHECKOUT_DB_FILE=$PWD/.data/checkout.sqlite"
} > apps/web/.env.local

pnpm --filter @kasor/web dev        # http://localhost:3000, on devnet
```

Then, in a browser:

1. `http://localhost:3000`: the trending strip fills from CoinGecko. Type `bonk` and open the token.
2. On the token's page press **Rip**. A Rip needs a devnet wallet that holds devnet USDC. The hosted sites make a practice wallet and fund it for you; a local run has no funder, so the fastest way to rip is [kasor.app](https://kasor.app).
3. `http://localhost:3000/token-pack/preview`: a token's creator entry. Paste a mint to see its page with the token's name and logo from CoinGecko.
4. `http://localhost:3000/dev/screens/card-checkout-kept-token` and the other screens under `/dev` show every state from recorded data, with no keys.

```sh
pnpm --filter @kasor/web verify     # lint, types and unit tests
pnpm --filter @kasor/service test
```

Without keys the app shows Packs, markets and every fixture screen under `/dev`. [`.env.example`](.env.example) lists the settings each feature reads, with no values: export the ones you need in the shell that starts the server. Token verdicts, the checkout's deposit token and Pack or Pump need a CoinGecko key; the free Demo key is enough. Borrowing needs an Attestor key that the program's Config names; [`apps/service/README.md`](apps/service/README.md) lists every setting.

Run a Settle Bot against devnet with a key of your own (`solana-keygen new -o bot-key.json`). With `DRY_RUN=1` it simulates every Settle and sends nothing:

```sh
RPC_URL=https://api.devnet.solana.com \
  PROGRAM_ID=DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh \
  CC_API_BASE=https://dev-gacha.collectorcrypt.com \
  LOOKUP_TABLE=Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs \
  BOT_KEY_FILE="$PWD/bot-key.json" BOT_STATE_DIR="$PWD/bot-state" DRY_RUN=1 \
  pnpm --filter @kasor/service bot
```

It logs `bot-started`, then one JSON line per event. Solana's public devnet endpoint rate-limits; a provider's URL in `RPC_URL` is steadier.

<details>
<summary><b>Building and testing the program</b></summary>

Needs a recent Rust (1.97 works), the Agave CLI with platform tools v1.58 and Anchor 0.31.

```sh
./scripts/build.sh   # program .so in target/deploy, IDL in target/idl
./scripts/test.sh    # build, then the LiteSVM suite and the SDK's tests
./scripts/lint.sh    # Markdown links, rustfmt, clippy, ast-grep rules, then every package's Biome and type check
./scripts/size.sh    # the .so's bytes, SHA-256 and ELF flags
```

The LiteSVM suite runs against Collector Crypt's real `cc_buyback` and the Metaplex programs, saved under [`programs/kasor/tests/fixtures`](programs/kasor/tests/fixtures); `./scripts/dump-fixtures.sh` regenerates them.

`pnpm install` turns on the git hooks in `.githooks` (listed in [`lefthook.yml`](lefthook.yml); they need [lefthook](https://lefthook.dev/install)). A commit runs Biome and the type check for the packages its staged files touch, and the Rust format check. A merge commit runs every package's lint and the tests of the web app, the service, the checkout package and its demo, so merge with `--no-ff`.

</details>

## Repo layout

```
programs/kasor      Anchor program and its LiteSVM tests
programs/cc_stub    Buyback test double
programs/cpi_relay  CPI test double
packages/sdk        Generated client and transaction builders
packages/checkout   The pack checkout's browser package for other apps
apps/service        Attestor and Settle Bot
apps/web            Next.js app and its server routes
apps/checkout-demo  A pretend perps app that deposits through the pack checkout
docs/               Decision records, program notes, compute units
scripts/            Build, test, lint and fixture scripts
sg-rules/           ast-grep lint rules, with their cases in sg-tests/
.riptide/           Economic stress simulation and its report
```

## Risks

- **Collector Crypt's buyback is a promise.** If it pauses or refuses a Card, the Pool is not repaid by a Settle; the Player can still Reclaim.
- **The Attestor is trusted on timing.** It cannot move a Card or the Pool's money, but a wrong Buyback Window could set a Deadline too early or too late. The program bounds it.
- **The admin is trusted** with the Config and the Pool, within hard bounds compiled into the program.
- **pNFT Cards depend on Metaplex rule sets**, which can change while a Card is in Custody.

The full list is in [`docs/program-notes.md`](docs/program-notes.md).

## Licences

| Path | Licence |
|---|---|
| `programs/` | [Business Source License 1.1](programs/LICENSE). Any use except running it as a lending service for real funds on mainnet. MIT from 2028-12-08 |
| `apps/web/` | [Business Source License 1.1](apps/web/LICENSE), non-production use. MIT from 2028-12-08 |
| `packages/sdk/` | [MIT](packages/sdk/LICENSE) |
| `apps/service/` | [MIT](apps/service/LICENSE) |
| `packages/checkout/` | [MIT](packages/checkout/LICENSE) |
| `apps/checkout-demo/` | [MIT](apps/checkout-demo/LICENSE) |

Artwork, logos, fonts, recorded responses and third-party program binaries keep their own terms, listed in [`NOTICE.md`](NOTICE.md). Why the program and the app are not MIT yet: [`docs/adr/0001`](docs/adr/0001-program-under-business-source-license.md).

## Learn more

- [`GLOSSARY.md`](GLOSSARY.md): one term per thing.
- [`docs/adr/`](docs/adr): the design decisions, including the ones that were superseded.
- [`docs/program-notes.md`](docs/program-notes.md): risks in full, pNFT and legacy NFT Cards.
- [`docs/compute-units.md`](docs/compute-units.md): what each instruction costs.
- [`apps/service/README.md`](apps/service/README.md): the Attestor's checks, the Settle Bot's rules and every setting.
- [`apps/web/README.md`](apps/web/README.md): prediction markets, Pack Split, referrals and paying with a token.
- [`.riptide/assess-root/assessment.md`](.riptide/assess-root/assessment.md): the buyback price drop simulation.
