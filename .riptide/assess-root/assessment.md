# Protocol assessment — Kasor

This report records simulation evidence. It is not audit signoff, complete protocol safety, formal verification, mainnet monitoring, or certification.

## Executive summary

- **Protocol:** Kasor
- **Verdict:** ready_to_send
- **Headline claim:** The smallest buyback price drop at which the Pool fails to recover its principal is 10%: a Loan of 34.20 USDC (the 90% launch draw share of a 38.00 USDC Buyback Price, under the 35 USDC cap) owes 34.542 USDC with its 0.342 USDC fee, a 10% drop leaves the Card's buyback at 34.20 USDC, the Settle at the Recovery Time is refused with PriceBelowDebt (6040) in 3/3 runs, and the Forfeit after the Grace Period sends the Card to the Treasury with the 34.20 USDC principal recorded in forfeited_unpaid until the Card is sold and the admin calls repay_forfeited. At a 9% drop (34.58 USDC) the same Loan settles at the Recovery Time, the Pool gets back its 34.542 USDC and the Player Collects 0.038 USDC from the Claim account (3/3 runs); the onset is any drop above 9.1%, where the price falls below the debt (38.00 x 0.909 = 34.542). What held across all 48 runs (16 drop levels from 0% to 15% in 1% steps x 3 seeds) on the sBPF v3 launch binary kasor.so (636,848 bytes, sha256 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721, the build devnet runs since its upgrade at slot 528855971) with the real cc_buyback.so and mpl_core.so: no program rule broke (no wrong payout, no action refused that should pass or passed that should be refused), Pool accounting was conserved exactly (pool USDC + outstanding_principal + forfeited_unpaid = 100 USDC + realized fees), every Loan ended by exactly one of Settle or Forfeit with its Loan account closed and the Card with the buyer or the Treasury, every Claim account received exactly the price minus 34.542 USDC, and the three negative controls refused with their exact error in 48/48 runs. The onset is a fact about the 90% draw share's cushion (100% - 90.9% of the Buyback Price), not a fault in the program.
- **Main finding:** Invariant failures rise with `buyback_price_drop_bps`
- **Main limit:** pNFT, legacy NFT and Pack Split instructions is out of scope: Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/pnft_*.rs, legacy_*.rs, pack_split.rs and pack_message.rs.

Short summary:

Evidence source: a guided-simulation parameter sweep converted into campaign-cartography artifacts via `riptide sim surface`. The failure rates and gradient are real guided-sim execution over the declared, fixed-seed swept region.

Kasor was assessed over a guided-simulation sweep `buyback_price_drop_bps sweep` (lending.v1), rendered as cartography artifacts: 48 of 48 swept iteration(s) completed under the fixed:5252525252525252525252525252525252525252525252525252525252525252 seed policy, sweeping `buyback_price_drop_bps`.

Verdict — ready to send: Declared ready to send for the declared, fixed-seed simulation region.

A declared invariant fired in 37.5% of completed runs, and `buyback_price_drop_bps` moved the failure rate most across the swept region. The declared invariant held while `buyback_price_drop_bps` stayed at or below 900 and began to fire beyond that bound. This bounds the protocol's observed resilience to `buyback_price_drop_bps` under the tested configuration: a safe region observed at or under the 5% failure-rate threshold within the declared, fixed-seed swept region — an observed boundary, not a parameter to set.

This assessment records simulation evidence observed within the campaign's declared, fixed-seed parameter region and run budget. It is evidence over that region only — not audit signoff, formal verification, complete protocol safety, or a prediction of mainnet behavior.

## Scope

### In scope

- scenario family `guided_sim_sweep`
- guided-sim flow `claim`
- guided-sim flow `deposit_card`
- guided-sim flow `draw`
- guided-sim flow `early_forfeit_negctrl`
- guided-sim flow `early_settle_negctrl`
- guided-sim flow `forfeit`
- guided-sim flow `fund_pool`
- guided-sim flow `initialize`
- guided-sim flow `set_treasury`
- guided-sim flow `settle`
- guided-sim flow `settle_below_floor_negctrl`
- parameter axis `buyback_price_drop_bps` (discrete(0|100|200|300|400|500|600|700|800|900|1000|1100|1200|1300|1400|1500))
- risk objective `pool unrecovered principal and settlement-tier transition when Collector Crypt buyback quote prices drop between draw and settlement (local Ed25519 quote signer in cc_buyback policy; off-chain attestor availability and pNFT custody out of scope)` over the fixed:5252525252525252525252525252525252525252525252525252525252525252 seed policy

### Out of scope

- Mainnet behavior, historical replay, and live monitoring.
- Audit signoff, formal verification, and complete protocol safety.
- Flows, parameters, and seeds outside this campaign's declared region.
- Guided-sim boundary: Program under test: kasor.so built from the program sources of main f55d23c (unchanged on this branch) as sBPF v3 with platform tools v1.58 (./scripts/build.sh --program-only), 636,848 bytes, sha256 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721, run with the checked-in real cc_buyback.so and mpl_core.so on LiteSVM 0.18.3 with mainnet's active features (p-token, SIMD-0437 rent) through riptide-sim 247845a41807abf9657cd9a9c01f7f644c4c256b; the riptide CLI that ran the sweep and rendered this report is 0.12.0 from source f5eb65c.
- Guided-sim boundary: Launch settings, held fixed: a 100 USDC Pool, max_outstanding 100 USDC, max_loan 35 USDC, max_draw_bps 9000, fee_bps 100, a 72-hour Buyback Window with a 4-hour buffer, the Recovery Time 1 hour before the window ends, and the Grace Period ending 7 days after it.
- Guided-sim boundary: One Core Card Loan drawn at the full share: 38.00 USDC Buyback Price, 34.20 USDC principal, 0.342 USDC fee, 34.542 USDC debt. A Card whose 90% share is above the 35 USDC cap borrows a smaller part of its price and has a larger cushion (a 50 USDC Card borrows 35, owes 35.35 and is covered down to a 29.3% drop); that case was not run.
- Guided-sim boundary: One exogenous axis: buyback_price_drop_bps in 0..1500 in steps of 100, applied to the Quote at settlement; timing is fixed (a stranger's Settle at the Deadline, then at the Recovery Time, then Forfeit when the Grace Period ends).
- Guided-sim boundary: Collector Crypt's Quotes are signed by a local Ed25519 key written into the checked-in cc_buyback policy at offset 72; Collector Crypt's quoting, its USDC allowance, the Attestor's availability and the off-chain sale of a forfeited Card are out of scope.
- Guided-sim boundary: Simulation evidence over this declared, fixed-seed region only: not a mainnet prediction and not audit signoff.

### Claim boundary

This assessment records simulation evidence observed within the campaign's declared, fixed-seed parameter region and run budget. It is evidence over that region only — not audit signoff, formal verification, complete protocol safety, or a prediction of mainnet behavior.

## Risk Plan

- **Protocol class:** lending.v1
- **Target claim:** The smallest buyback price drop at which the Pool fails to recover its principal is 10%: a Loan of 34.20 USDC (the 90% launch draw share of a 38.00 USDC Buyback Price, under the 35 USDC cap) owes 34.542 USDC with its 0.342 USDC fee, a 10% drop leaves the Card's buyback at 34.20 USDC, the Settle at the Recovery Time is refused with PriceBelowDebt (6040) in 3/3 runs, and the Forfeit after the Grace Period sends the Card to the Treasury with the 34.20 USDC principal recorded in forfeited_unpaid until the Card is sold and the admin calls repay_forfeited. At a 9% drop (34.58 USDC) the same Loan settles at the Recovery Time, the Pool gets back its 34.542 USDC and the Player Collects 0.038 USDC from the Claim account (3/3 runs); the onset is any drop above 9.1%, where the price falls below the debt (38.00 x 0.909 = 34.542). What held across all 48 runs (16 drop levels from 0% to 15% in 1% steps x 3 seeds) on the sBPF v3 launch binary kasor.so (636,848 bytes, sha256 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721, the build devnet runs since its upgrade at slot 528855971) with the real cc_buyback.so and mpl_core.so: no program rule broke (no wrong payout, no action refused that should pass or passed that should be refused), Pool accounting was conserved exactly (pool USDC + outstanding_principal + forfeited_unpaid = 100 USDC + realized fees), every Loan ended by exactly one of Settle or Forfeit with its Loan account closed and the Card with the buyer or the Treasury, every Claim account received exactly the price minus 34.542 USDC, and the three negative controls refused with their exact error in 48/48 runs. The onset is a fact about the 90% draw share's cushion (100% - 90.9% of the Buyback Price), not a fault in the program.
- **Evidence profile:** ci-regression
- **P0 flows:** deposit_card; draw; settle; forfeit; claim
- **P1 flows:** none
- **Expected failure modes:** The Card's buyback price drops more than 9.1% between Draw and settlement: settle is refused with PriceBelowDebt (6040), the Loan is forfeited after the Grace Period and its principal is held in forfeited_unpaid against the cap until the Card is sold off-chain and repay_forfeited is called.; A stranger settles before the Deadline (refused: OnlyPlayerBeforeDeadline, 6039) or between the Deadline and the Recovery Time below the Floor (refused: PriceBelowFloor, 6041).; Anyone forfeits before the Grace Period ends (refused: ForfeitNotOpen, 6058).
- **Guided-sim boundaries:** Program under test: kasor.so built from the program sources of main f55d23c (unchanged on this branch) as sBPF v3 with platform tools v1.58 (./scripts/build.sh --program-only), 636,848 bytes, sha256 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721, run with the checked-in real cc_buyback.so and mpl_core.so on LiteSVM 0.18.3 with mainnet's active features (p-token, SIMD-0437 rent) through riptide-sim 247845a41807abf9657cd9a9c01f7f644c4c256b; the riptide CLI that ran the sweep and rendered this report is 0.12.0 from source f5eb65c.; Launch settings, held fixed: a 100 USDC Pool, max_outstanding 100 USDC, max_loan 35 USDC, max_draw_bps 9000, fee_bps 100, a 72-hour Buyback Window with a 4-hour buffer, the Recovery Time 1 hour before the window ends, and the Grace Period ending 7 days after it.; One Core Card Loan drawn at the full share: 38.00 USDC Buyback Price, 34.20 USDC principal, 0.342 USDC fee, 34.542 USDC debt. A Card whose 90% share is above the 35 USDC cap borrows a smaller part of its price and has a larger cushion (a 50 USDC Card borrows 35, owes 35.35 and is covered down to a 29.3% drop); that case was not run.; One exogenous axis: buyback_price_drop_bps in 0..1500 in steps of 100, applied to the Quote at settlement; timing is fixed (a stranger's Settle at the Deadline, then at the Recovery Time, then Forfeit when the Grace Period ends).; Collector Crypt's Quotes are signed by a local Ed25519 key written into the checked-in cc_buyback policy at offset 72; Collector Crypt's quoting, its USDC allowance, the Attestor's availability and the off-chain sale of a forfeited Card are out of scope.; Simulation evidence over this declared, fixed-seed region only: not a mainnet prediction and not audit signoff.
- **Known coverage limits:** pNFT Cards (deposit_pnft, draw_pnft, reclaim_pnft, settle_pnft, forfeit_pnft): programs/kasor/tests/pnft_*.rs.; Legacy NFT Cards (deposit_legacy, draw_legacy, reclaim_legacy, settle_legacy, forfeit_legacy): programs/kasor/tests/legacy_*.rs.; Pack Split (init_split_config, set_split_config, open_split, join_split, cancel_split, refund_stake, pay_pack, confirm_delivery, reimburse_stake, release_late_card, close_split): programs/kasor/tests/pack_split.rs and pack_message.rs.; reclaim and the Player's own settle before the Deadline: programs/kasor/tests/reclaim.rs and settle.rs.; Admin instructions update_config, withdraw_pool, set_paused, repay_forfeited and migrate_config: programs/kasor/tests/config.rs, treasury.rs and migrate.rs.; A cc_buyback that pays a wrong amount (programs/cc_stub): programs/kasor/tests/settle.rs and stateful_proptest.rs.

## Coverage & Limits

This is the negative-space map for the assessment: what Riptide probed, where risk signals concentrated, where the campaign produced no signal, and which declared flows were blocked, out of scope, or not assessed. Flat or zero-failure entries mean no signal in this campaign, not safety.

### Probed surface

Riptide probed the `pool unrecovered principal and settlement-tier transition when Collector Crypt buyback quote prices drop between draw and settlement (local Ed25519 quote signer in cc_buyback policy; off-chain attestor availability and pNFT custody out of scope)` surface with 48 completed run(s) under the fixed:5252525252525252525252525252525252525252525252525252525252525252 seed policy; 18 run(s) fired a declared invariant (37.5%).

| Axis | Range | Granularity | Populated bins | Runs | Failed runs | Failure rate |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| buyback_price_drop_bps | {0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500} | value, 16 bin(s), min cell run count 2 | 16/16 | 48 | 18 | 37.5% |

### Hot regions

| Region | Runs or dispatches | Observed signal | Notes |
| --- | ---: | --- | --- |
| buyback_price_drop_bps=1000 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |
| buyback_price_drop_bps=1100 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |
| buyback_price_drop_bps=1200 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |
| buyback_price_drop_bps=1300 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |
| buyback_price_drop_bps=1400 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |
| buyback_price_drop_bps=1500 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |

### Flat and no-signal regions

These entries are negative space. They record no signal in this campaign, not safety; use them as targets for additional scenarios, manual review, or prover work when the claim matters.

| Region | Signal type | Runs or dispatches | Observed signal | Interpretation |
| --- | --- | ---: | --- | --- |
| zero-failure cell buyback_price_drop_bps=0 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=100 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=200 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=300 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=400 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=500 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=600 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=700 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=800 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=900 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |

### Blocked or out of scope

Primary limit: pNFT, legacy NFT and Pack Split instructions is out of scope: Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/pnft_*.rs, legacy_*.rs, pack_split.rs and pack_message.rs.

| Flow | Status | Evidence tier | Notes |
| --- | --- | --- | --- |
| pNFT, legacy NFT and Pack Split instructions | out of scope | LiteSVM test suite | Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/pnft_*.rs, legacy_*.rs, pack_split.rs and pack_message.rs. |
| reclaim, the Player's own settle, admin instructions, short-paying cc_buyback | out of scope | LiteSVM test suite | Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/reclaim.rs, settle.rs, config.rs, treasury.rs, migrate.rs and stateful_proptest.rs (with programs/cc_stub). |

## Coverage Matrix

Status values: `covered`, `covered by guided sim`, `blocked`, `out of scope`, `not assessed`.

| Priority | Flow | Status | Evidence tier | Commands | Artifacts | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| P0 | claim | covered by guided sim | guided-sim on-chain execution | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: in 30/30 settled runs the Claim account received exactly the price minus 34.542 USDC and the Player Collected all of it with claim, from 3.458 USDC at 0% down to 0.038 USDC at 9%. |
| P0 | deposit_card | covered by guided sim | guided-sim on-chain execution | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: 48/48 runs moved the Core Card into the Custody through mpl_core and opened the Loan. |
| P0 | draw | covered by guided sim | guided-sim on-chain execution | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: 48/48 runs drew the full 90% share, 34.20 USDC against the 38.00 USDC Quote, with the Attestor's co-signature and the Ed25519 Quote check, a 0.342 USDC fee and the Claim account created. |
| P0 | forfeit | covered by guided sim | guided-sim sweep | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json; .riptide/assess-root/risk-surface.json | HELD + FINDING: in 18/18 runs at a 10% to 15% drop the Forfeit, sent when the Grace Period ended, moved the Card to the Treasury, closed the Loan and moved 34.20 USDC from outstanding_principal to forfeited_unpaid, leaving 65.80 USDC in the Pool (this fires pool_unrecovered_principal). |
| P0 | initialize, set_treasury, fund_pool | covered by guided sim | guided-sim on-chain execution | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: 48/48 runs initialized Config at the launch limits, set the Treasury and funded the Pool with 100 USDC. |
| P0 | negative control: forfeit before the Grace Period ends | covered by guided sim | guided-sim negative control | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: refused in 48/48 runs with ForfeitNotOpen (6058), "The Loan cannot be forfeited yet". |
| P0 | negative control: stranger settle before the Deadline | covered by guided sim | guided-sim negative control | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: refused in 48/48 runs with OnlyPlayerBeforeDeadline (6039), "Before the Deadline only the Loan's Player may settle". |
| P0 | negative control: stranger settle below the Floor at the Deadline | covered by guided sim | guided-sim negative control | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: refused in 48/48 runs with PriceBelowFloor (6041), "The price is below the Floor" (the Floor minus one base unit at 0%, the dropped price at 1% to 15%). |
| P0 | settle | covered by guided sim | guided-sim sweep + negative controls | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep`; `riptide sim surface .riptide/sim/artifacts/buyback-drop-sweep --sim .riptide/sim --out .riptide/assess-root` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json; .riptide/assess-root/risk-surface.json | HELD in 30/30 runs where the price covered the debt: at 0% the stranger settled at the Deadline at the 38.00 USDC Floor (3/3); at 1% to 9% (37.62 to 34.58 USDC) the stranger settled at the Recovery Time (27/27); the Pool got back exactly 34.542 USDC each time. ONSET: at 10% to 15% (34.20 to 32.30 USDC) the Settle at the Recovery Time was refused with PriceBelowDebt (6040) in 18/18 runs. |
| P1 | pNFT, legacy NFT and Pack Split instructions | out of scope | LiteSVM test suite | none | none | Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/pnft_*.rs, legacy_*.rs, pack_split.rs and pack_message.rs. |
| P1 | reclaim, the Player's own settle, admin instructions, short-paying cc_buyback | out of scope | LiteSVM test suite | none | none | Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/reclaim.rs, settle.rs, config.rs, treasury.rs, migrate.rs and stateful_proptest.rs (with programs/cc_stub). |

## Risk Surface

This surface reports invariant-failure rates and metric percentiles observed within this campaign's declared, fixed-seed parameter region and run budget. It is evidence over that region only, not a proof of protocol safety or a prediction of mainnet behavior.

### Parameter sensitivity

Method: Per-axis marginal invariant-failure-rate spread: for each axis, the failure rate is computed per bin by marginalizing over the other axes (failed runs / runs in that bin), and the spread is max − min across that axis's populated bins. Axes are ranked by spread descending, ties broken by axis name ascending. The monotonic note compares consecutive populated bins by increasing bin index. The elasticity note is the signed average failure-rate change per bin step from the first to the last populated bin: (rate_last − rate_first) / (index_last − index_first); positive means risk rises with the axis.

| Rank | Parameter | Failure-rate spread | Min bin | Max bin | Trend | Elasticity / bin step |
|---:|---|---:|---:|---:|---|---:|
| 1 | buyback_price_drop_bps | 100.0% | 0.0% | 100.0% | increasing | +6.7% |

### Failure-rate heatmap

Legend: `░` 0–25%  `▒` 25–50%  `▓` 50–75%  `█` 75–100%  `·` no runs

Axis: `buyback_price_drop_bps` (most sensitive).

| buyback_price_drop_bps | Failure rate | Runs |
|---|---|---:|
| 0 | ░ 0.0% | 3 |
| 100 | ░ 0.0% | 3 |
| 200 | ░ 0.0% | 3 |
| 300 | ░ 0.0% | 3 |
| 400 | ░ 0.0% | 3 |
| 500 | ░ 0.0% | 3 |
| 600 | ░ 0.0% | 3 |
| 700 | ░ 0.0% | 3 |
| 800 | ░ 0.0% | 3 |
| 900 | ░ 0.0% | 3 |
| 1000 | █ 100.0% | 3 |
| 1100 | █ 100.0% | 3 |
| 1200 | █ 100.0% | 3 |
| 1300 | █ 100.0% | 3 |
| 1400 | █ 100.0% | 3 |
| 1500 | █ 100.0% | 3 |

### Safe region (failure rate ≤ 5.0%)

Recommended bounds are a single representable region whose populated cells stayed at or under the 5% failure-rate threshold within this declared, fixed-seed parameter region.

Recommended bounds within this declared, fixed-seed parameter region:

- **buyback_price_drop_bps:** allow `0`, `100`, `200`, `300`, `400`, `500`, `600`, `700`, `800`, `900`

Worst-case in-region failure rate: 0.0%.

## Simulations run

### Calibration

| Objective | Command | Result | Retained evidence | Hashes | Notes |
| --- | --- | --- | --- | --- | --- |
| Build the program under test | `./scripts/build.sh --program-only && sha256sum target/deploy/kasor.so` | last line: 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721  target/deploy/kasor.so | — | kasor.so sha256 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721 | 636,848 bytes, ELF flags 0x3 (sBPF v3). |

### Guided sims

| Objective | Command | Result | Retained evidence | Hashes | Notes |
| --- | --- | --- | --- | --- | --- |
| Where the Pool stops recovering a 90%-share Loan's principal as Collector Crypt's buyback price drops between Draw and settlement | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | 48 iterations, 432 flows, 318 successful transactions, 162 expected errors, 0 unexpected errors, 0 errors, 0 panics; last line: riptide sim iteration=47 seed=5252525252525252525252525252525252525252525252527d52525252525252 | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | guided-sim-run.json sha256 6954a191fe92fcd4f16161ff37b0d04035956901c65500def69f351838f51cad; kasor.so sha256 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721 | Two runs gave byte-identical guided-sim-run.json. |
| Risk surface and execution-honesty gates over the sweep | `riptide sim surface .riptide/sim/artifacts/buyback-drop-sweep --sim .riptide/sim --out .riptide/assess-root` | execution-honesty gates: pass (positive_control, lifecycle_executed, determinism); last line: next: riptide assess .riptide/assess-root | .riptide/assess-root/risk-surface.json | none | 18 of 48 runs fired pool_unrecovered_principal, all at a 10% drop or more. |
| This report | `riptide assess .riptide/assess-root --input .riptide/assessment-input.json --protocol-name Kasor --brief` | execution-honesty gates: pass; last line: Simulation evidence over the campaign's declared, fixed-seed region — not audit signoff, formal verification, complete protocol safety, or a mainnet prediction. | .riptide/assess-root/assessment.json | none | riptide assess refuses to overwrite assessment.json or assessment.md when its rendering differs, so .riptide/rerun.sh exits non-zero unless it reproduced them; brief.html and brief.pdf are outside that check. |

## Findings

Reproducible issues or risk signals observed in the declared simulations.

### Finding 1: Invariant failures rise with `buyback_price_drop_bps`

- **Severity or priority:** P0
- **Affected flow:** parameter axis `buyback_price_drop_bps`
- **Evidence tier:** guided-sim sweep
- **Reproduction command:**

  ```bash
  .riptide/rerun.sh
  ```
- **Artifacts:** .riptide/assess-root/risk-surface.json
- **Hashes:** risk-surface.json sha256 486e09fedb6bbda3c5f9327e49e65ff95227e356d2a84bf7ce106b30901210f6; campaign-digest a78abfe9765565a2afe4228184064fbb5fd836d73714110927dacdc331a700e1
- **Observed result:** 18 of 48 completed run(s) (37.5%) fired a declared invariant; the worst surface cell reached a 100% invariant-failure rate.
- **Why it matters:** Failures cluster in part of the declared parameter region rather than spreading uniformly, so a bounded parameter recommendation is more actionable than a single region-wide verdict.
- **Recommended fix or review:** The declared invariant held while `buyback_price_drop_bps` stayed at or below 900 and began to fire beyond that bound. This bounds the protocol's observed resilience to `buyback_price_drop_bps` under the tested configuration: a safe region observed at or under the 5% failure-rate threshold within the declared, fixed-seed swept region — an observed boundary, not a parameter to set.

## Non-Findings

Tested claims where no declared invariant fired under the listed inputs. A non-finding is not proof that the protocol is safe.

| Flow | Evidence | Statement | Limit |
| --- | --- | --- | --- |
| recommended parameter region (`buyback_price_drop_bps` in {0, 100, 200, 300, 400, 500, 600, 700, 800, 900}) | risk-surface.json sha256 486e09fedb6bbda3c5f9327e49e65ff95227e356d2a84bf7ce106b30901210f6 | No declared invariant fired under the inputs that fell inside the recommended bounds. | Holds only within `buyback_price_drop_bps` in {0, 100, 200, 300, 400, 500, 600, 700, 800, 900} at or under the 5% failure-rate threshold; cells outside it are covered by the finding above. |

## Blocked and out-of-scope surfaces

| Surface | Status | Reason | Needed next step | Owner |
| --- | --- | --- | --- | --- |
| pNFT, legacy NFT and Pack Split instructions | out of scope | Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/pnft_*.rs, legacy_*.rs, pack_split.rs and pack_message.rs. | Cover by manual review, audit, or monitoring outside this assessment. | protocol owner |
| reclaim, the Player's own settle, admin instructions, short-paying cc_buyback | out of scope | Outside this single-axis Core Loan surface. Covered by programs/kasor/tests/reclaim.rs, settle.rs, config.rs, treasury.rs, migrate.rs and stateful_proptest.rs (with programs/cc_stub). | Cover by manual review, audit, or monitoring outside this assessment. | protocol owner |

## Reproduction Commands

Run these commands from the repository root at the assessed checkout.

```bash
.riptide/rerun.sh
./scripts/build.sh --program-only
sha256sum target/deploy/kasor.so
riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep
riptide sim surface .riptide/sim/artifacts/buyback-drop-sweep --sim .riptide/sim --out .riptide/assess-root
riptide assess .riptide/assess-root --input .riptide/assessment-input.json --protocol-name Kasor --brief
```

Expected artifacts:

| Artifact | Hash or result |
| --- | --- |
| .riptide/assess-root/campaign-summary.json | not emitted |
| .riptide/assess-root/risk-surface.json | 486e09fedb6bbda3c5f9327e49e65ff95227e356d2a84bf7ce106b30901210f6 |
| .riptide/assess-root/retention-manifest.json | not emitted |

Canonical hashes:

- **Campaign digest:** `a78abfe9765565a2afe4228184064fbb5fd836d73714110927dacdc331a700e1`
- **Surface digest:** `9296f33c08d496208000311b453aa5f21fe3bd51f23f690472536bc7bebab77e`
- **`risk-surface.json` sha256:** `486e09fedb6bbda3c5f9327e49e65ff95227e356d2a84bf7ce106b30901210f6`

## Execution Honesty

- **Status:** `pass`
- **Surface hash:** `486e09fedb6bbda3c5f9327e49e65ff95227e356d2a84bf7ce106b30901210f6`

| Gate | Status | Detail |
| --- | --- | --- |
| positive_control | pass | positive control buyback_price_drop_bps=0 passed across 3 iteration(s). |
| lifecycle_executed | pass | all 5 declared lifecycle flow(s) executed on-chain. |
| determinism | pass | risk-surface.json byte-stable (sha256 486e09fedb6bbda3…); assessment.json and assessment.md are checked for byte-stability at emit time. |

## Recommended next work

- The declared invariant held while `buyback_price_drop_bps` stayed at or below 900 and began to fire beyond that bound. This bounds the protocol's observed resilience to `buyback_price_drop_bps` under the tested configuration: a safe region observed at or under the 5% failure-rate threshold within the declared, fixed-seed swept region — an observed boundary, not a parameter to set.
- Guided sim needed: Program under test: kasor.so built from the program sources of main f55d23c (unchanged on this branch) as sBPF v3 with platform tools v1.58 (./scripts/build.sh --program-only), 636,848 bytes, sha256 360eef7e6d18e3bba191eebfd941010cf0fe6d2f5e2d8f8763eee90b27535721, run with the checked-in real cc_buyback.so and mpl_core.so on LiteSVM 0.18.3 with mainnet's active features (p-token, SIMD-0437 rent) through riptide-sim 247845a41807abf9657cd9a9c01f7f644c4c256b; the riptide CLI that ran the sweep and rendered this report is 0.12.0 from source f5eb65c.
- Guided sim needed: Launch settings, held fixed: a 100 USDC Pool, max_outstanding 100 USDC, max_loan 35 USDC, max_draw_bps 9000, fee_bps 100, a 72-hour Buyback Window with a 4-hour buffer, the Recovery Time 1 hour before the window ends, and the Grace Period ending 7 days after it.
- Guided sim needed: One Core Card Loan drawn at the full share: 38.00 USDC Buyback Price, 34.20 USDC principal, 0.342 USDC fee, 34.542 USDC debt. A Card whose 90% share is above the 35 USDC cap borrows a smaller part of its price and has a larger cushion (a 50 USDC Card borrows 35, owes 35.35 and is covered down to a 29.3% drop); that case was not run.
- Guided sim needed: One exogenous axis: buyback_price_drop_bps in 0..1500 in steps of 100, applied to the Quote at settlement; timing is fixed (a stranger's Settle at the Deadline, then at the Recovery Time, then Forfeit when the Grace Period ends).
- Guided sim needed: Collector Crypt's Quotes are signed by a local Ed25519 key written into the checked-in cc_buyback policy at offset 72; Collector Crypt's quoting, its USDC allowance, the Attestor's availability and the off-chain sale of a forfeited Card are out of scope.
- Guided sim needed: Simulation evidence over this declared, fixed-seed region only: not a mainnet prediction and not audit signoff.
- Coverage limit to extend: pNFT Cards (deposit_pnft, draw_pnft, reclaim_pnft, settle_pnft, forfeit_pnft): programs/kasor/tests/pnft_*.rs.
- Coverage limit to extend: Legacy NFT Cards (deposit_legacy, draw_legacy, reclaim_legacy, settle_legacy, forfeit_legacy): programs/kasor/tests/legacy_*.rs.
- Coverage limit to extend: Pack Split (init_split_config, set_split_config, open_split, join_split, cancel_split, refund_stake, pay_pack, confirm_delivery, reimburse_stake, release_late_card, close_split): programs/kasor/tests/pack_split.rs and pack_message.rs.
- Coverage limit to extend: reclaim and the Player's own settle before the Deadline: programs/kasor/tests/reclaim.rs and settle.rs.
- Coverage limit to extend: Admin instructions update_config, withdraw_pool, set_paused, repay_forfeited and migrate_config: programs/kasor/tests/config.rs, treasury.rs and migrate.rs.
- Coverage limit to extend: A cc_buyback that pays a wrong amount (programs/cc_stub): programs/kasor/tests/settle.rs and stateful_proptest.rs.

## Toolchain

- **Adapter:** guided-sim
- **Campaign class:** lending.v1
- **Seed policy:** fixed:5252525252525252525252525252525252525252525252525252525252525252
- **Environment notes:** Assessment is generated from existing campaign artifacts (ingest-only); it does not run the engine.

## Reviewer checklist

Before forwarding this report, verify each item.

- [ ] The commit SHA is present and matches the assessed checkout.
- [ ] Every headline claim points to a command, artifact, and hash when one was emitted.
- [ ] Every P0 Risk Plan flow appears in the Coverage Matrix.
- [ ] `blocked`, `out of scope`, and `not assessed` rows explain why the flow is not covered.
- [ ] Findings and Non-Findings are separate.
- [ ] Non-Findings use bounded language such as "no declared invariant fired under these inputs."
- [ ] Reproduction Commands are exact and runnable from the repository root.
- [ ] Artifacts are attached or their paths are valid for the reviewer.
- [ ] Hashes are copied exactly from the Riptide output or marked "not emitted."
- [ ] The report says this is simulation evidence, not audit signoff or complete protocol safety.
