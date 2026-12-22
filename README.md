<p align="center">
  <img src="docs/images/banner.png" alt="Kasor. Trading card Packs for every token. A graded Charizard rises from a torn green $25 Pokémon Pack bearing the dogwifhat logo." width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Solana-mainnet-9945FF?style=flat-square&logo=solana&logoColor=white" alt="Solana mainnet">
  <img src="https://img.shields.io/badge/Anchor-0.31-1E1E1E?style=flat-square" alt="Anchor 0.31">
  <img src="https://img.shields.io/badge/Rust-sBPF%20v3-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust, sBPF v3">
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7">
  <img src="https://img.shields.io/badge/LiteSVM-0.18-4B5563?style=flat-square" alt="LiteSVM 0.18">
</p>

**[Kasor](https://kasor.app) gives every Solana token community its own page of real graded trading card Packs.**

[Try it at kasor.app](https://kasor.app) on Solana mainnet. Packs cost USDC. What is still being tested runs on devnet at [beta.kasor.app](https://beta.kasor.app), with devnet USDC.

## Find a token and rip a Pack

Ana holds WIF. She searches by name, ticker or Solana mint. CoinGecko’s on-chain data fills the results. She picks dogwifhat on Solana and sees its name, logo and colour on the page. Each Pack wears the WIF logo on its foil.

Ana pays 25 USDC and rips a Pokémon Pack. She pulls a PSA 5 Zapdos Holo from 1999. Collector Crypt vaults the physical Cards. Ownership is represented by an NFT delivered to the buyer’s Solana wallet. The devnet demo uses test assets.

On the Reveal, the ribbon shows WIF’s price and its change over the past day. The **Buyback Price** is 89.25 USDC, about 889 WIF at CoinGecko’s price. Ana can keep the Card or sell it back while the offer is open.

<p align="center">
  <img src="docs/images/token-find.webp" width="24%" alt="Find a token with Trending on Solana, search by name, ticker or mint, and the CoinGecko API credit">
  <img src="docs/images/token-page.webp" width="24%" alt="dogwifhat on Solana with its logo on a green $25 Pokémon Meadow Pack">
  <img src="docs/images/reveal.webp" width="24%" alt="PSA 5 Zapdos Holo with a Sell button for 888.95 WIF, about $89.25, and a Keep button">
  <img src="docs/images/sold.webp" width="24%" alt="Sold stamp and devnet receipt showing 888.95 WIF received from 89.25 USDC">
</p>

**Every Card sold for WIF is a market buy of WIF.** Where a swap is available, Jupiter swaps the buyback’s USDC into WIF. The amount can change between the Reveal and the sale.

**On devnet, at [beta.kasor.app](https://beta.kasor.app), Ana receives 89.25 USDC.** Jupiter does not run there. Kasor checks the sale on Solana and simulates the swap at CoinGecko’s price. That’s the WIF amount on the receipt pictured above.

## Design a token page

Ben created a token. He connects the wallet he used to create it and opens **Your communities**. He selects **Set up a token community**. He chooses a colour, adds links and picks which Packs to offer. He previews the page on a phone or laptop, tries a sample Rip and publishes.

Anyone can share `https://kasor.app/tokens/<mint>` using the full Solana mint address. Add `?pack=pokemon_25` to open that Pack. Ben can track visits, buyers, Packs sold and earnings in **Your communities**.

![Edit page with a pink accent, link fields, the Packs offered and a phone preview of dogwifhat’s page](docs/images/your-tokens.webp)

## Deposit with a Pack

Any app can add a **Deposit with a Pack** button with the [Pack checkout SDK](packages/checkout/README.md). [Read the integration guide](https://beta.kasor.app/developers/checkout). The checkout for other apps runs on devnet only for now.

![Kasor’s developer guide showing a sample $31 Card sale over a trading app and a link to the devnet demo](docs/images/developers.webp)

Ana taps the button in a trading app. Its server opens a Checkout session. She rips a Pack in a popup on desktop or a full-page checkout on mobile. CoinGecko’s price shows the Card’s value in the app’s Deposit token.

![Demo Perps with the checkout window over the chart, offering to sell a PSA 5 Koffing for $14.45 or keep the Card](docs/images/checkout.webp)

Ana sells. The app’s server claims a receipt once Kasor verifies the sale on Solana. The [demo app](apps/checkout-demo) credits her practice balance by $14.45. In a real app, the proceeds stay in Ana’s wallet until she makes the app’s usual deposit. The app credits what it receives.

![Deposit with a Pack in six steps: Ana presses the button on Ben’s trading app, Ben’s server opens a session with its key, Kasor’s checkout window opens, she pays 25 USDC and sells the Card for $14.45 on Solana, Ben’s server claims the receipt once, and she makes the app’s usual deposit](docs/images/checkout-flow.webp)

## Who earns

On a $25 Pack, Kasor is paid $0.25 when Ana buys it and another $0.25 only if she sells the Card back. Each payment is **1% of the Pack price**. Kasor splits each payment equally with the partner.

| What Ana does | Partner earns in total | Kasor keeps in total |
|---|---:|---:|
| Rips the Pack and keeps the Card | $0.125 | $0.125 |
| Rips the Pack and sells the Card back through checkout | $0.25 | $0.25 |

The partner earns **up to 1% of each Pack’s price**. It’s either the App that opened checkout or the owner of the published page when the Pack was reserved. The owner earns the same share on their own Rips. A direct Rip without a published page has no partner.

The App share starts with a paid Rip. The Owner share requires payment and delivery. A refunded Pack earns the owner nothing. The second half requires a sale verified through that checkout. Selling elsewhere adds nothing. Kasor records shares even for machines that don’t yet pay a Pack Fee. The operator pays partners by hand. See the [fee calculation](apps/web/src/server/checkout/fees.ts) and [split rules](docs/adr/0018-a-token-pages-owner-is-owed-a-share-of-the-pack-fee.md).

## Play together

Two Players can open Packs together at [beta.kasor.app](https://beta.kasor.app), on devnet with test USDC. These games are off on kasor.app: its pages don't show them and its server refuses them.

**Mystery Pack Rooms.** Ana opens a room with a $25 Pack and the next price up, $50. She and Ben each pay 37.50, half of the two prices. One [MagicBlock VRF](https://docs.magicblock.gg) result decides who gets which Pack. Both Packs open, and each Player keeps their own Card.

1. The [rooms program](programs/kasor_rooms/src/lib.rs) holds both entries and pays for both Packs before it asks for randomness.
2. It asks MagicBlock once per room. The request carries a hash of the Players, Packs, prices and cutoff, so nobody can change them afterwards.
3. MagicBlock's VRF program calls the rooms program back. The lowest bit of the result's first byte assigns the Packs, and the program accepts one result per room.
4. The result stays on chain, where anyone can check it. If a room or a Pack cannot finish, the program owes the Players their money back under fixed rules.

MagicBlock decides the Pack, not the Card inside it. The program is `82mt8coDzaqcRqL4QuM9tTYZUaDSo2bY7dqFmjm2m1HM` on devnet. Read [how the result is bound to the room](docs/adr/0025-one-magicblock-vrf-result-assigns-a-rooms-two-packs.md) and [how the money is held](docs/adr/0026-a-funded-mystery-pack-room-holds-its-entries-reserve-and-two-slots.md).

**Pack Battles.** Ana and Ben each buy the same Pack. The Card with the higher signed Buyback Price wins both Cards, and a tie leaves each Player their own. No randomness of ours is involved. See [the rules](docs/adr/0030-the-vaults-signed-price-decides-a-pack-battle.md).

The weekly **Leaderboard** adds the insured value of the Cards pulled in these games to each token's score. It pays no rewards yet.

## What’s next

The multiplayer games on mainnet, community tournaments, and more ways for creators to customise their pages.

## Also in Kasor

The devnet sandbox runs at [devnet.kasor.app](https://devnet.kasor.app).

- **Borrow** puts a Card in Custody. The on-chain program lends USDC against its Buyback Price. Use it to open a practice perp trade or rip another Pack.
- **Pack Split** lets two to six Players share one Pack. Each buys an Answer to a question about the pull. The true Answer wins the Card.
- **Token verdicts** check the tokens in a wallet before payment and explain concerns such as shallow liquidity or a creator’s power to freeze accounts.

<p align="center">
  <img src="docs/images/pack-split.webp" width="24%" alt="Pack Split with four Answers to How rare is it, each with its price and chance">
  <img src="docs/images/borrow.webp" width="24%" alt="Card Loan with $30.30 due, Repay and Sell Card to repay actions, and a SOL long position">
</p>

## How Kasor uses CoinGecko’s API

We built this integration for Superteam’s Long Tail: Consumer Apps with CoinGecko Data track.

Kasor makes the calls on the server and credits CoinGecko beside the data. The server tries the Pro key first and falls back to the Demo key. The browser never needs an API key. These paths are relative to API v3.

![How Kasor runs: Ana’s phone opens the Worker at Cloudflare, which reaches the Origin server through a private tunnel; CoinGecko, Collector Crypt, Jupiter, Helius, Alchemy and Solana sit around them, with one $25 Pack followed in six numbered steps](docs/images/architecture.webp)

| Endpoint | What it supplies |
|---|---|
| `/onchain/search/pools` | Name and ticker matches from the first page of pools. Kasor separates Solana from other networks. |
| `/onchain/networks/solana/tokens/multi/{mints}` | Direct mint lookup, names, logos, decimals, prices, 24-hour changes and liquidity. Kasor requests `include=top_pools` for market data. |
| `/onchain/networks/solana/trending_pools` | Candidates for Trending on Solana. |
| `/simple/price?ids=usd-coin&vs_currencies={currencies}` | USDC in dollars and local currency. Checkout divides the buyback’s dollar value by the token’s dollar price. |
| `/onchain/networks/solana/tokens/{mint}/info` | Trust score, mint and freeze authority, holder count and concentration. A sale can show a notice if the creator can still mint or freeze. |
| `/onchain/networks/solana/tokens/{mint}/pools` | Pool depth and age for token verdicts. |
| `/onchain/networks/solana/tokens/{mint}?include=top_pools` | The deepest pool for a selected token. |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | Hourly prices to compare three-day returns. |

See the [token client](apps/web/src/server/coingecko.ts), [checkout pricing](apps/web/src/server/depositQuote.ts), [hourly candles](apps/web/src/server/coins/coingeckoReads.ts) and [price history](apps/web/src/server/coins/coinRange.ts).

## How Kasor uses Solana

A page’s link identifies the token by its Solana mint. Collector Crypt’s programs sell the Pack and buy the Card back. Kasor checks the finalized transaction against the wallet, Card and amounts before it reports a sale.

For a Core Card, Kasor can combine Collector Crypt’s signed Quote and a Jupiter swap into [one transaction](docs/adr/0017-a-sale-and-its-swap-are-one-transaction-the-player-signs.md). Ana approves once. Both steps succeed together or she keeps her Card. If they can’t fit, she approves the sale and swap separately. If the second step fails, she keeps the USDC.

### Mainnet and devnet

[kasor.app](https://kasor.app) runs on **Solana mainnet** and sells Packs on token pages. [beta.kasor.app](https://beta.kasor.app) runs the same app on **devnet** with every feature on. No Kasor program is deployed to mainnet.

| Feature | kasor.app, mainnet | beta.kasor.app, devnet |
|---|---|---|
| Token pages and Packs | Real USDC payments, NFT delivery and buybacks, from Kasor's own machines. | Devnet USDC, mainnet market data. |
| Publishing | The signer must be the token's controller: its update authority, its pump.fun creator or fee-sharing admin, or the wallet a Squads multisig named with a memo ([ADR 0021](docs/adr/0021-who-may-claim-a-tokens-page.md)). | Any signing wallet can try the editor. |
| Jupiter swaps | A Card is sold for the page's token where a route exists. | No swap is sent. Token receipts simulate it. |
| Loans, Pack Split, Predictions and practice perps | Off. | On. |
| Mystery Pack Rooms, Pack Battles and the Leaderboard | Off. | On. |
| Deposit with a Pack, for other apps | Off. | On. |

See [swap modes](apps/web/src/lib/checkout/swapMode.ts), [checkout configuration](apps/web/src/server/checkout/runtime.ts) and [creator checks](apps/web/src/server/tokenPack/ownership.ts).

## Built from December 1, 2026

Kasor already let Players rip a Pack and borrow against a Card. The program, lending SDK, Attestor and Settle Bot predate this entry. The work since December 1 falls into six groups.

- **Token discovery and Packs.** Added CoinGecko search, Trending on Solana, a page per mint and a Rip on that page. [Your Cards](apps/web/src/components/YoursShelves.tsx) groups pulls by token.
- **Selling for a token.** Added the price ribbon, token estimates, [wallet recovery](docs/adr/0016-a-token-pack-purchase-is-a-checkout-session-without-an-app.md), sale receipts and the [combined sale and swap](apps/web/src/lib/saleSwap.ts).
- **Creator pages.** Added Your communities, ownership checks, phone and laptop previews, sample Rips, publishing, [reports](apps/web/src/server/tokenPack/report.ts) and the Owner share.
- **Pack checkout.** Built the browser SDK, demo trading app, developer guide, verified receipts, Deposit token pricing and the two-part App share.
- **Token payments.** Added [wallet verdicts](apps/web/src/lib/tokenVerdict.ts) and Jupiter routes for Pack purchases, Pack Split seats and Loan repayment.
- **Cards and Loans.** Built [Pack Split](programs/kasor/src/instructions/pack_split.rs), added Legacy NFT and Compressed Card support, shared the [Exit builder](packages/sdk/src/exit.ts) and let a Loan pay for another Pack.

To inspect this branch’s history, run `git log --since=2026-12-01 --oneline`.

## Architecture

The [diagram above](#how-kasor-uses-coingeckos-api) shows how these parts and the outside services fit together.

| Component | Responsibility |
|---|---|
| [Next.js app](apps/web/README.md) | Renders token pages, the editor and checkout. The server reads CoinGecko and stores purchases, sessions and published pages in SQLite. |
| [Checkout server](apps/web/src/server/checkout/routes.ts) | Binds each Pack to a session, verifies finalized sales and records partner shares. An App’s server claims the receipt with its own key. |
| [Browser SDK](packages/checkout/README.md) | Opens checkout and returns the session result to the App. |
| [Anchor program](programs/kasor/src/lib.rs) | Holds Cards in Custody, lends USDC from the Pool and enforces Repay, Settle and Forfeit for Core, pNFT, Legacy NFT and Compressed Cards. It also runs Pack Split. |
| [Solana SDK](packages/sdk) and [service](apps/service/README.md) | The SDK builds transactions. The Attestor checks and co-signs a Draw. The Settle Bot attempts to settle Loans at their Deadline. |

## Quick start

Use Node 22.13 or later in the 22.x series and pnpm 10. From the repository root, install dependencies and start the web app on devnet. Replace the key with a [CoinGecko Demo key](https://www.coingecko.com/en/api).

```sh
pnpm install --frozen-lockfile
mkdir -p .data
export NEXT_PUBLIC_NETWORK=devnet
export COINGECKO_DEMO_API_KEY='<your key>'
export PURCHASE_DB_FILE="$PWD/.data/purchases.sqlite"
export CHECKOUT_DB_FILE="$PWD/.data/checkout.sqlite"
export TOKEN_PACK_ORIGIN="http://127.0.0.1:3000"
pnpm --filter @kasor/web dev
```

Open the configured origin. Search for **WIF**, choose Solana and compare Packs. A paid Rip needs a wallet funded with devnet USDC. To publish, use a wallet that can sign messages. If the server picks another port, update `TOKEN_PACK_ORIGIN` and restart.

Without a key, open `/dev/screens/card-checkout-kept-token` for a recorded example. See [the environment settings](.env.example) for optional services. Borrow requires a configured Attestor.

```sh
python3 scripts/check-doc-links.py
pnpm --filter @kasor/web verify
pnpm --filter @kasor/checkout test
pnpm --filter @kasor/checkout-demo test
pnpm --filter @kasor/service test
```

For the program, install Rust, Agave with platform tools v1.58 and Anchor 0.31. [Build](scripts/build.sh) produces the program and IDL. [Test](scripts/test.sh) rebuilds, checks the SDK’s IDL and runs the Rust, LiteSVM and SDK tests.

```sh
./scripts/build.sh
./scripts/test.sh
./scripts/lint.sh
./scripts/size.sh
```

## Repo layout

```text
apps/web            Token pages, creator tools, checkout and server routes
apps/checkout-demo  Trading app with a practice balance
apps/service        Attestor and Settle Bot
packages/checkout   Pack checkout SDK for other apps
packages/sdk        Solana client and transaction builders
programs/kasor      Anchor program and LiteSVM tests
programs/cc_stub    Buyback test double
programs/cpi_relay  Cross-program invocation test double
programs/kasor_rooms  Devnet pilot: funded Mystery Pack Rooms with the one MagicBlock VRF result that assigns their two Packs, and Pack Battles
programs/vrf_stub   VRF program test double
docs/               Design decisions, program notes and compute costs
scripts/            Build, test, lint and fixture tools
sg-rules/           Static checks with cases in sg-tests/
.riptide/           Economic simulation and assessment
```

## Risks

- A Card’s Buyback Price can be less than the Pack price. The Buyback Window expires. If Collector Crypt pauses buybacks, a Settle cannot repay the Pool.
- A CoinGecko price is an estimate. A route may disappear or pay less. Token creators may retain mint or freeze authority.
- A checkout receipt proves a sale. Apps must verify their own deposits before crediting a real balance.
- A Player can lose the Card on an unpaid Loan. The program bounds the timing the Attestor supplies and the settings the admin controls. Metaplex rules can change while a pNFT is in Custody.

See [program risks and assumptions](docs/program-notes.md).

## Licences

| Path | Licence |
|---|---|
| `programs/` | [Business Source License 1.1](programs/LICENSE). The additional grant excludes operating a lending service for real funds on mainnet. Changes to MIT on 2028-12-08. |
| `apps/web/` | [Business Source License 1.1](apps/web/LICENSE) for non-production use. Changes to MIT on 2028-12-08. |
| `packages/checkout/` | [MIT](packages/checkout/LICENSE) |
| `apps/checkout-demo/` | [MIT](apps/checkout-demo/LICENSE) |
| `packages/sdk/` | [MIT](packages/sdk/LICENSE) |
| `apps/service/` | [MIT](apps/service/LICENSE) |

Artwork, logos, fonts, recordings and third-party binaries have [separate terms](NOTICE.md). See the [licensing decision](docs/adr/0001-program-under-business-source-license.md).

## Learn more

- [Glossary](GLOSSARY.md) and [design decisions](docs/adr)
- [Pack checkout guide](https://beta.kasor.app/developers/checkout) and [receipt verification](docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md)
- [Web app setup and token verdicts](apps/web/README.md)
- [Attestor and Settle Bot configuration](apps/service/README.md)
- [Program compute costs](docs/compute-units.md) and [buyback price simulation](.riptide/assess-root/assessment.md)
