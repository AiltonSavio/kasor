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

## Check a wallet

[Open the wallet preview locally](http://localhost:3000/check-wallet) or visit `/check-wallet` on the running Kasor site. Connect a Solana wallet or paste its public address, choose a Pack price or enter an amount, and check which tokens could cover the missing USDC. The preview reads mainnet balances, uses CoinGecko prices, liquidity and safety data, and shows Jupiter’s quoted spend and minimum USDC received. It works without a Loan or a signature.

## Build and test

Program builds and the LiteSVM suite need the Solana toolchain (Agave 2.3 with platform tools v1.52, Anchor 0.31, a recent Rust).

```sh
./scripts/build.sh   # program .so in target/deploy, IDL in target/idl
./scripts/test.sh    # build, then the LiteSVM suite against the real cc_buyback and Metaplex Core binaries
./scripts/lint.sh    # rustfmt and clippy, warnings denied
```

The test fixtures (devnet program binaries and accounts) are committed under `programs/card_margin/tests/fixtures`; `./scripts/dump-fixtures.sh` regenerates them.

`pnpm install` turns on the git hooks in `.githooks`, which run the checks listed in [`lefthook.yml`](lefthook.yml) and need [lefthook](https://lefthook.dev/install) on your `PATH`. A commit is refused when a package with staged changes, or one that imports it, fails Biome or the type check, or when staged Rust is not formatted. A merge commit, with or without conflicts, is refused when the merged tree fails those checks or the web app's and the service's tests, or when the checkout holds files that are not part of the merge. A fast-forward merge, a rebase and a cherry-pick run no hook, so merge with `--no-ff`. The commit checks read the files on disk, so they can miss a file that was never staged.

## Risks

- **USDC sent to a Custody's receipt account from outside a Settle.** A Custody's receipt account (the USDC account of the Custody, where Collector Crypt pays a buyback) is meant to receive money only inside a Settle, which sweeps it in the same instruction. Money a stranger or a Player sends there by hand reduces no debt. A Reclaim leaves it behind, and it goes to the Player of whichever Loan next sweeps that account (a Settle, or a forfeiture whose Claim account can receive it). A Player who sends USDC there by mistake and then reclaims can lose it to the next Player who borrows against the same Card.
- **An old client's Draw.** A `draw` encoded without `terms_version`, `max_fee` or `min_deadline` fails with `ProgramFailedToComplete` ("memory allocation failed"): the shorter data shifts the quote memo's length. It changes nothing and costs only the fee, and the Attestor never signs such a transaction.
- **Forfeiture and the Treasury key.** Once the Grace Period is over anyone may call `forfeit`: the Card goes to the Treasury named in the Config, the debt is cleared and the Player receives nothing above it. The Treasury is set once by the admin with the Treasury's own signature and cannot be changed. If every copy of its key is lost, forfeited Cards cannot be moved. Forfeited principal counts against the cap until the admin pays it back with `repay_forfeited`. The receipt account's rent goes to whoever calls `forfeit`; in a Settle it goes to the payer (the caller in a Core Settle; in a pNFT Settle the caller too, except when the Player calls and another wallet is named as payer, who then gets it), and in every case the Loan's rent goes to the Player, while whoever sends the transaction pays its fee; no call into another program credits the Player's wallet, unless the Player is the caller (then the receipt account's rent comes to them as the caller). A Player whose own wallet has become an executable account cannot Settle or forfeit for themselves, except in a pNFT Settle that another wallet pays for; anyone else still can.
- **Loan versions.** Version 3 can be forfeited; version 1 Loans never can. Version 2 was the Default Sale's terms, never deployed, and is refused everywhere.
- **The admin and the forfeited total.** `repay_forfeited` lowers the forfeited total only by moving the same USDC into the Pool, but the admin can later take that USDC out again with `withdraw_pool`. That is inside the admin's trust, as `update_config` already is.
- **Repaying twice.** `repay_forfeited(amount, expected_unpaid)` is refused unless the Config's forfeited total equals `expected_unpaid` when it runs, so a second payment built from the same intent fails once the first has landed, unless forfeitures since then have brought the total back to the same figure: then it pays again, and what it pays is real forfeited principal. Read the Config before any retry.
- **pNFTs depend on Metaplex and on Collector Crypt.** A programmable NFT in a Custody can be moved only if Token Metadata's transfer passes the rule set its Metadata names at that moment. We accept Collector Crypt's verified pNFT collection at Deposit (the collection is checked there only), and the Metaplex Foundation Rule Set (or none) at Deposit and Draw, where any other rule set is refused (Draw rechecks the token standard and the rule set, not the collection). Every exit (Reclaim, Settle, forfeiture) reads the rule set the Metadata names at that moment and passes exactly that account, leaving the decision to Token Metadata, so a Card repointed to a rule set that still permits the transfer is not stranded. Metaplex can publish a new revision of that rule set, and Collector Crypt (the Metadata's update authority) can point a Card at another rule set while we hold it. Either can make a Card in a Custody impossible to move: the Player could not get it back, nobody could Settle or forfeit it, and the Pool's principal would stay out until it was undone. This has happened once: revisions 0 to 6 of the mainnet rule set carried a program allow-list (devnet 0 and 1), under which a Custody cannot release a pNFT and, with the same Auth Rules error, a pNFT whose TokenRecord pins such a revision cannot be deposited. The program has no revision check; the Attestor and the pre-flight refuse a pNFT Draw unless the rule set is the Foundation one at the revision reviewed for the cluster (`latestRuleSetRevision` in the SDK reads it). The caps limit the exposure.
- **A stranger needs SOL to forfeit a pNFT.** The caller pays for the Treasury's token account and TokenRecord when they are new (about 0.0035 SOL: 2,039,280 and 1,447,680 lamports) and is refunded the Custody's TokenRecord and token account. The Treasury must be able to send a pNFT on with its own signature; a multisig works only as a program-owned vault, since an SPL Token multisig cannot sign `set_treasury` or a transfer.
- **No way back to a Core-only binary.** After the first pNFT Deposit a Core-only program could not exit that Loan, so every pNFT exit ships in the same deployment as `deposit_pnft`.

## pNFT Cards

Programmable NFTs have their own instructions (`deposit_pnft`, `draw_pnft`, `reclaim_pnft`, `settle_pnft`, `forfeit_pnft`) next to the Core ones; each side refuses the other's Loans by name (`WrongCardStandard`), and the checks, accounting and payout are one implementation (`engine.rs`). `Loan.standard` is written once at the Deposit (0 Core, 1 pNFT) and `Loan.card` is the Core asset or the pNFT's mint. Every pNFT instruction that transfers takes a plain-wallet `payer` that signs: Token Metadata's transfer refunds the closed TokenRecord to its payer and the payer funds what it creates, and a payer that is an executable account cannot pay at all. A Settle closes the Custody's emptied pNFT token account to the rent destination in Collector Crypt's policy (bytes 1676..1708, read at every sale) between the transfer and `authorize_and_pay`, as direct children.

## Legacy NFT Cards

Some mainnet packs hand out a legacy Token Metadata NFT (token standard 0, an SPL Token mint, no TokenRecord, no rule set) in the same verified collection as the pNFTs. They have their own instructions (`deposit_legacy`, `draw_legacy`, `reclaim_legacy`, `settle_legacy`, `forfeit_legacy`), Loan `standard` 2, and their own reading of the Card (`legacy_asset.rs`): the mint's mint and freeze authority are its MasterEdition, the token standard is exactly 0 with no programmable configuration and no collection details, and the token account holds the Card unfrozen with no delegate or close authority. Every move is Token Metadata's `TransferV1` in the shape of Collector Crypt's own buyback (no edition, no TokenRecords, no rule set): `cc_buyback` checks the sale's sibling instructions and refuses a Card moved by a plain SPL Token transfer. A Settle closes the emptied token account to the policy's rent destination, as for a pNFT. Token Metadata can no longer turn a legacy NFT into a pNFT (`Migrate` is removed, `Update` refuses a new token standard; `tests/legacy_migrate.rs`); if that changed, the Card's token account would be frozen, and every legacy instruction refuses a frozen Custody account by name (`LegacyCardFrozen`). The Attestor signs a legacy Draw only with `LEGACY_NFT_ENABLED=on` (`apps/service/README.md`); the exits never depend on it.

## Compute units

`forfeit` costs between about 57,000 and 74,000 compute units, depending on the receipt account's state. The Player's Claim authority and its token address are found with `find_program_address`, and each bump attempt costs about 1,500 units, so with a random Player key the same path moves by multiples of 1,500 between runs (54,572 to 65,072 over 12 runs of one path in an earlier measurement). The figures below come from the test `a_forfeiture_stays_within_the_compute_budget_on_every_receipt_path`, which uses one fixed Player key, so they are the same in every run:
- no receipt account: 57,572;
- an empty receipt account (one extra close call): 63,913;
- a funded receipt account swept to the Claim account: 73,659.

### What the shared engine cost the Core instructions

Compute units of the Core instructions at one fixed Player key, before and after the refactor into `engine.rs` (commits `3568010` and `8ad7d64`), from the tests with `--nocapture`:

| Instruction | Before | After | Change |
|---|---|---|---|
| `deposit_card` | 40,848 | 40,908 | +0.15% |
| `draw` | 72,644 | 73,241 | +0.82% |
| `reclaim`, never drawn | 28,918 | 28,918 | 0.00% |
| `reclaim`, drawn | 57,771 | 57,905 | +0.23% |
| `settle` by the Player | 203,351 | 204,406 | +0.52% |
| `settle` by a stranger | 205,086 | 206,092 | +0.49% |
| `forfeit`, no receipt account | 57,572 | 57,996 | +0.74% |
| `forfeit`, an empty receipt account | 63,913 | 64,327 | +0.65% |
| `forfeit`, a funded receipt account swept | 73,659 | 74,055 | +0.54% |

So the forfeiture figures in the list above (57,572; 63,913; 73,659) are the ones before the refactor; the current ones are 57,996, 64,327 and 74,055.

### pNFT instructions

Measured with the real Token Metadata, Auth Rules and `cc_buyback` binaries of each cluster in LiteSVM (the test files `pnft_*.rs`, run with `PNFT_CLUSTER=mainnet` for the mainnet pair), a fixed Player key, destination accounts that do not exist yet. The pNFT's own transfer is 74,000 to 114,000 of each figure, so set the compute budget: the SDK's builders do (deposit 400,000, draw 200,000, reclaim 400,000, settle 600,000, forfeiture 400,000).

| Instruction | Program compute units (Rust tests, devnet binaries) |
|---|---|
| `deposit_pnft` | about 259,000 |
| `draw_pnft` | about 92,000 |
| `reclaim_pnft` (undrawn / drawn) | about 216,000 / 247,000 |
| `settle_pnft` (the Player) | about 396,000 |
| `forfeit_pnft` | about 267,000 |

The SDK test `pnft.test.ts` measures whole transactions in the Node LiteSVM: Draw 971 bytes and Settle 1,051 bytes (a 21-byte memo, the caller paying) with our own lookup table (Collector Crypt's 12 entries plus ours), against a limit of 1,232 (Draw 1,216 and Settle 1,482 without one); the longest Settle the program accepts, a 100-byte memo with the Player calling and another wallet paying, is 1,227 bytes with our table, so it fits only with it, and the SDK refuses to sign any transaction over the limit. About 78,000 to 92,000 compute units for the Draw, 317,000 to 329,000 for a Settle, 221,000 to 233,000 for a forfeiture (the spread is the cost of each key's PDA bump searches; the SDK test draws fresh keys on every run).

### Legacy NFT instructions

Measured with mainnet's Token Metadata and `cc_buyback` in LiteSVM (`tests/legacy_*.rs`, the SDK's `legacy.test.ts`): `deposit_legacy` about 107,000, `draw_legacy` about 85,000, `reclaim_legacy` about 88,000 undrawn and 119,000 drawn, `settle_legacy` about 214,000 to 267,000, `forfeit_legacy` about 129,000. With the pNFT lookup table a Draw is 971 bytes and a Settle 978 (1,154 with a 100-byte memo and a separate payer); without it, 1,216 and 1,316.
