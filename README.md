# Card Margin

Risk the card, not your cash. At the moment a Player pulls a Collector Crypt card, Card Margin offers a third choice beside keep and sell: borrow USDC against the card's buyback price and trade a perp with it.

One Solana program (`card_margin`), a TypeScript SDK and the Settle Bot, which anyone can run to Settle a Loan after its Deadline. Terms are in [GLOSSARY.md](GLOSSARY.md).

| Path | What it is | Licence |
|---|---|---|
| `programs/card_margin` | Anchor program: Config, Pool, Loans, Custody | Business Source License 1.1 ([programs/LICENSE](programs/LICENSE)) |
| `programs/cc_stub` | Test double for Collector Crypt's buyback program; never deployed | Business Source License 1.1 |
| `packages/sdk` | TypeScript client generated from the IDL, plus transaction builders | MIT ([packages/sdk/LICENSE](packages/sdk/LICENSE)) |
| `apps/service` | The Settle Bot | MIT |

Anyone may read, build, test and verify the program. Running it as a lending service for real funds needs the Licensor's permission until the Change Date in `programs/LICENSE`, when it becomes MIT. The SDK and the Settle Bot are MIT from the start. The reasoning is in [docs/adr/0001-program-under-business-source-license.md](docs/adr/0001-program-under-business-source-license.md).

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
- **Forfeiture and the Treasury key.** Once the Grace Period is over anyone may call `forfeit`: the Card goes to the Treasury named in the Config, the debt is cleared and the Player receives nothing above it. The Treasury is set once by the admin with the Treasury's own signature and cannot be changed. If every copy of its key is lost, forfeited Cards cannot be moved. Forfeited principal counts against the cap until the admin pays it back with `repay_forfeited`. The receipt account's rent goes to whoever calls `forfeit` (as in a Settle) and the Loan's rent goes to the Player; no call into another program credits the Player's wallet, unless the Player is the caller (then the receipt account's rent comes to them as the caller). A Player whose own wallet has become an executable account cannot Settle or forfeit for themselves; anyone else still can.
- **Loan versions.** Version 3 can be forfeited; version 1 Loans never can. Version 2 was the Default Sale's terms, never deployed, and is refused everywhere.
- **The admin and the forfeited total.** `repay_forfeited` lowers the forfeited total only by moving the same USDC into the Pool, but the admin can later take that USDC out again with `withdraw_pool`. That is inside the admin's trust, as `update_config` already is.
- **Repaying twice.** `repay_forfeited(amount, expected_unpaid)` is refused unless the Config's forfeited total equals `expected_unpaid` when it runs, so a second payment built from the same intent fails once the first has landed, unless forfeitures since then have brought the total back to the same figure: then it pays again, and what it pays is real forfeited principal. Read the Config before any retry.

## Compute units

`forfeit` costs between about 57,000 and 74,000 compute units, depending on the receipt account's state. The Player's Claim authority and its token address are found with `find_program_address`, and each bump attempt costs about 1,500 units, so with a random Player key the same path moves by multiples of 1,500 between runs (54,572 to 65,072 over 12 runs of one path in an earlier measurement). The figures below come from the test `a_forfeiture_stays_within_the_compute_budget_on_every_receipt_path`, which uses one fixed Player key, so they are the same in every run:
- no receipt account: 57,572;
- an empty receipt account (one extra close call): 63,913;
- a funded receipt account swept to the Claim account: 73,659.
