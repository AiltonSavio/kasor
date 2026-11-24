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

## Risks

- **USDC sent to a Custody's receipt account from outside a Settle.** A Custody's receipt account (the USDC account of the Custody, where Collector Crypt pays a buyback) is meant to receive money only inside a Settle, which sweeps it in the same instruction. Money a stranger or a Player sends there by hand reduces no debt. A Reclaim leaves it behind, and it goes to the Player of whichever Loan next sweeps that account (a Settle, or a forfeiture whose Claim account can receive it). A Player who sends USDC there by mistake and then reclaims can lose it to the next Player who borrows against the same Card.
- **An old client's Draw.** A `draw` encoded without `terms_version`, `max_fee` or `min_deadline` fails with `ProgramFailedToComplete` ("memory allocation failed"): the shorter data shifts the quote memo's length. It changes nothing and costs only the fee, and the Attestor never signs such a transaction.
- **Forfeiture and the Treasury key.** Once the Grace Period is over anyone may call `forfeit`: the Card goes to the Treasury named in the Config, the debt is cleared and the Player receives nothing above it. The Treasury is set once by the admin with the Treasury's own signature and cannot be changed. If every copy of its key is lost, forfeited Cards cannot be moved. Forfeited principal counts against the cap until the admin pays it back with `repay_forfeited`. The receipt account's rent goes to whoever calls `forfeit` (as in a Settle), and the Loan's rent goes to the Player; no call into another program ever credits the Player's wallet.
- **Loan versions.** Version 3 can be forfeited; version 1 Loans never can. Version 2 was the Default Sale's terms, never deployed, and is refused everywhere.
- **The admin and the forfeited total.** `repay_forfeited` lowers the forfeited total only by moving the same USDC into the Pool, but the admin can later take that USDC out again with `withdraw_pool`. That is inside the admin's trust, as `update_config` already is.
- **Repaying twice.** Two repayments of the same amount are two payments. On devnet `scripts/devnet-repay-forfeited.ts` writes the signed transaction's signature to a file before sending and refuses a second repayment while the first is unresolved. On mainnet the admin is a wallet: write down the signature before sending, and after a lost response read the Config's forfeited total and the signature's status before sending anything again.

## Compute units

`forfeit` costs about 54,000 to 79,000 compute units, depending on the path, and the same path moves by about 1,500 units between runs. The Player's Claim authority and its token address are found with `find_program_address`, and each bump attempt costs about 1,500 units, so a different Player key means a different number of attempts. Measured in LiteSVM (12 runs of one path, random keys each run: 54,572 to 65,072 in steps of exactly 1,500):
- no receipt account: 54,572 at its best;
- an empty receipt account (one extra close call): 62,072 in the run reported;
- a funded receipt account swept to the Claim account: 78,157 in the run reported.
