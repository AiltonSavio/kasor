# Compute units

`forfeit` costs between about 57,000 and 74,000 compute units, depending on the receipt account's state. The Player's Claim authority and its token address are found with `find_program_address`, and each bump attempt costs about 1,500 units, so with a random Player key the same path moves by multiples of 1,500 between runs (54,572 to 65,072 over 12 runs of one path in an earlier measurement). The figures below come from the test `a_forfeiture_stays_within_the_compute_budget_on_every_receipt_path`, which uses one fixed Player key, so they are the same in every run:
- no receipt account: 57,572;
- an empty receipt account (one extra close call): 63,913;
- a funded receipt account swept to the Claim account: 73,659.

## What the shared engine cost the Core instructions

Compute units of the Core instructions at one fixed Player key, before and after the refactor into `engine.rs`, from the tests with `--nocapture`:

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

## pNFT instructions

Measured with the real Token Metadata, Auth Rules and `cc_buyback` binaries of each cluster in LiteSVM (the test files `pnft_*.rs`, run with `PNFT_CLUSTER=mainnet` for the mainnet pair), a fixed Player key, destination accounts that do not exist yet. The pNFT's own transfer is 74,000 to 114,000 of each figure, so set the compute budget: the SDK's builders do (deposit 400,000, draw 200,000, reclaim 400,000, settle 600,000, forfeiture 400,000).

| Instruction | Program compute units (Rust tests, devnet binaries) |
|---|---|
| `deposit_pnft` | about 259,000 |
| `draw_pnft` | about 92,000 |
| `reclaim_pnft` (undrawn / drawn) | about 216,000 / 247,000 |
| `settle_pnft` (the Player) | about 396,000 |
| `forfeit_pnft` | about 267,000 |

The SDK test `pnft.test.ts` measures whole transactions in the Node LiteSVM: Draw 971 bytes and Settle 1,051 bytes (a 21-byte memo, the caller paying) with our own lookup table (Collector Crypt's 12 entries plus ours), against a limit of 1,232 (Draw 1,216 and Settle 1,482 without one); the longest Settle the program accepts, a 100-byte memo with the Player calling and another wallet paying, is 1,227 bytes with our table, so it fits only with it, and the SDK refuses to sign any transaction over the limit. About 78,000 to 92,000 compute units for the Draw, 317,000 to 329,000 for a Settle, 221,000 to 233,000 for a forfeiture (the spread is the cost of each key's PDA bump searches; the SDK test draws fresh keys on every run).

## Legacy NFT instructions

Measured with mainnet's Token Metadata and `cc_buyback` in LiteSVM (`tests/legacy_*.rs`, the SDK's `legacy.test.ts`): `deposit_legacy` about 107,000, `draw_legacy` about 85,000, `reclaim_legacy` about 88,000 undrawn and 119,000 drawn, `settle_legacy` about 214,000 to 267,000, `forfeit_legacy` about 129,000. With the pNFT lookup table a Draw is 971 bytes and a Settle 978 (1,154 with a 100-byte memo and a separate payer); without it, 1,216 and 1,316.

## Compressed Card instructions

Measured with devnet's Bubblegum V2, account compression, noop, Collector Crypt's tree and `cc_buyback` in LiteSVM (`tests/compressed_loan.rs`, the SDK's `compressedLoan.test.ts`): `deposit_compressed` about 175,000, `draw_compressed` about 127,000 to 139,000 (the read-only proof included), `reclaim_compressed` about 183,000, `settle_compressed` about 260,000 to 268,000, `forfeit_compressed` about 178,000 to 187,000. With our compressed lookup table and a 100-byte memo a Draw is 1,231 bytes, a Settle 1,180 (a stranger) to 1,189 (the Player), a Reclaim 758 and a forfeiture 854; the SDK asks for 250,000, 200,000, 250,000, 400,000 and 250,000. `forfeit_lost_compressed` (`tests/compressed_lost.rs`) uses about 97,000 (burned) to 106,000 (moved, a receipt swept) and is 991 bytes with no lookup table, 870 through the Exit builder with our table; the SDK asks for 150,000.

## Pack Split handover

Measured with the real Token Metadata, Auth Rules and Foundation rule set in LiteSVM (`tests/pack_split_pnft.rs`, `tests/pack_split_legacy.rs`, `CU_REPORT=1`), the pNFT moving out of a real PackSplit PDA: `confirm_delivery_pnft` about 246,000 to 249,000, `release_late_pnft` about 214,000, `confirm_delivery_legacy` about 115,000 to 117,000, `release_late_legacy` about 93,000, and the Core `confirm_delivery` about 52,000 to 55,000. A compressed Card, with the real Bubblegum V2, account compression and noop and Collector Crypt's devnet tree (`tests/pack_split_compressed.rs`): `confirm_delivery_compressed` about 186,000 to 193,000 (the Bubblegum transfer is most of it) and `release_late_compressed` about 165,000. The SDK's builders ask for 400,000 (pNFT), 300,000 (Legacy NFT and compressed) and 200,000 (Core) (`SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT`).

## Settles on the `cc_buyback` build of 2026-12-19

For a pNFT or legacy NFT, `cc_buyback` takes the destination's token account and the Card's Metadata after its 13 common accounts. Compute units over every Settle of `tests/every_card.rs` (`CU_REPORT=1`) on that build (sha256 `351b423e…`), 50 a standard with random Player keys, against the limit the SDK asks for:

| Instruction | Lowest | Highest | Limit |
|---|---|---|---|
| `settle` | 127,723 | 168,197 | 400,000 |
| `settle_pnft` | 284,044 | 354,838 | 600,000 |
| `settle_legacy` | 182,353 | 233,069 | 450,000 |
| `settle_compressed` | 228,588 | 271,783 | 400,000 |

The Settle figures in the sections above were measured on the earlier build. The two accounts were already in both transactions, so their sizes did not change.
