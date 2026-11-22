# Card Margin

Risk the card, not your cash. At the moment a Player pulls a Collector Crypt card, Card Margin offers a third choice beside keep and sell: borrow USDC against the card's buyback price and trade a perp with it.

One Solana program (`card_margin`), a TypeScript SDK, a small service and a web app. Terms are in [GLOSSARY.md](GLOSSARY.md).

| Path | What it is |
|---|---|
| `programs/card_margin` | Anchor program: Config, Pool, Loans, Custody |
| `packages/sdk` | TypeScript client generated from the IDL, plus transaction builders |
| `apps/service` | Attestor endpoint and Settle Bot |
| `apps/web` | Next.js web app |

## Build and test

Program builds and the LiteSVM suite need the Solana toolchain (Agave 2.3 with platform tools v1.52, Anchor 0.31, a recent Rust).

```sh
./scripts/build.sh   # program .so in target/deploy, IDL in target/idl
./scripts/test.sh    # build, then the LiteSVM suite against the real cc_buyback and Metaplex Core binaries
./scripts/lint.sh    # rustfmt and clippy, warnings denied
```

The test fixtures (devnet program binaries and accounts) are committed under `programs/card_margin/tests/fixtures`; `./scripts/dump-fixtures.sh` regenerates them.
