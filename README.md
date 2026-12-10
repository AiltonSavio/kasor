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

**Kasor is the financial layer for trading card packs.** It lets a Player borrow USDC against a Collector Crypt Card the moment it is pulled, and put that USDC on a perp trade or, on devnet, a prediction market without selling the Card. Risk the Card, not your cash: repay and the Card comes back; do nothing and Collector Crypt's buyback repays the Loan.

> **Try it:** [devnet.kasor.app](https://devnet.kasor.app) is the devnet sandbox ([kasor.app](https://kasor.app) leads there until mainnet). It needs no wallet and no real money: the page makes a practice wallet and funds it with devnet USDC.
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

## Built during the hackathon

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
- **Pay with a token you hold.** A Player short of USDC rips a Pack or repays a Loan from another token through a Jupiter swap, and any Player can pay a Pack Split seat with one ([`tokenPay.ts`](apps/web/src/lib/tokenPay.ts), [`swapFit.ts`](apps/web/src/lib/swapFit.ts), [`tokenSeat.ts`](apps/web/src/lib/packSplit/tokenSeat.ts)), with a read-only preview at `/check-wallet`.
- **Pack checkout for other apps.** A perps app opens Kasor's window at its deposit with one call ([`@kasor/checkout`](packages/checkout/README.md)); the Player rips, sells the Card and comes back with USDC, and the app's server reads the sale Kasor verified on chain ([`routes.ts`](apps/web/src/server/checkout/routes.ts), [`docs/adr/0015`](docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md)). [`apps/checkout-demo`](apps/checkout-demo) is a pretend perps app that uses it.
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
| [`apps/web`](apps/web) | Next.js app, phone first: Packs, the rip, Borrow, Loans, prediction markets, perps and Pack Split. Its server imports the Attestor |

A judge following a prediction bet can read it end to end: the app builds the bet in [`apps/web/src/lib/pm`](apps/web/src/lib/pm), the Attestor places it inside the Draw in [`apps/service/src/pm-swap.ts`](apps/service/src/pm-swap.ts) and [`attestor.ts`](apps/service/src/attestor.ts), and the program checks the Draw in [`programs/kasor/src/engine.rs`](programs/kasor/src/engine.rs).

## Quick start

Requires Node 22 and pnpm 10. The web app, the SDK and the service need nothing else:

```sh
pnpm install --frozen-lockfile
pnpm --filter @kasor/web dev        # http://localhost:3000, on devnet
pnpm --filter @kasor/web verify     # lint, types and unit tests
pnpm --filter @kasor/service test
```

Without keys the app shows Packs, markets and every fixture screen under `/dev`. Borrowing needs an Attestor key that the program's Config names; [`apps/service/README.md`](apps/service/README.md) lists every setting.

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
