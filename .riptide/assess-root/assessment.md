# Protocol assessment — Card Margin

This report records simulation evidence. It is not audit signoff, complete protocol safety, formal verification, mainnet monitoring, or certification.

## Executive summary

- **Protocol:** Card Margin
- **Verdict:** ready_to_send
- **Headline claim:** What held: across all 24 deterministic guided-sim runs (8 buyback-price-drop levels x 3 seeds) on the real card_margin.so, cc_buyback.so, and mpl_core.so binaries, pool solvency and exact USDC accounting conservation (pool_usdc + outstanding_principal + forfeited_unpaid == 300 USDC + realized_fees) held with zero trapped custody, zero unexpected errors, and zero panics, and all three negative controls rejected with their exact Anchor error code and name in 24/24 runs (early stranger settle -> OnlyPlayerBeforeDeadline/6039, early forfeit -> ForfeitNotOpen/6058, below-floor settle at deadline -> PriceBelowFloor/6041, probing floor - 1 on the 3 zero-drop runs before settling at the 50 USDC floor and the dropped quote on all 21 drop > 0 runs). Surface finding (inherent economic onset, not an accounting bug): at max_draw_bps = 7500 (37.50 USDC principal) and fee_bps = 100 (0.375 USDC fee, 37.875 USDC total debt) against a 50 USDC opening quote, the two-tier settlement design absorbs exogenous buyback quote drops up to 2000 bps (20% drop -> 40.00 USDC) cleanly during the recovery_at window with 0 USDC unrecovered principal and exact surplus routed to the player's Claim account; the onset of unrecovered pool principal sits at buyback_price_drop_bps = 2500 (analytically >24.25% drop, where quote < 37.875 USDC debt), at which point permissionless settle rejects with exact Anchor error PriceBelowDebt/6040 (9/9 runs >= 2500 bps) and the loan falls through to the 10-day forfeit_start path, moving the card to treasury and locking 37.50 USDC in config.forfeited_unpaid against the pool cap until off-chain card liquidation and admin repay_forfeited.
- **Main finding:** Invariant failures rise with `buyback_price_drop_bps`
- **Main limit:** pnft_lifecycle / reclaim / repay_forfeited / cc_stub_short_pay is out of scope: Out of scope for this single-axis Riptide Core lending surface; covered by Card Margin's LiteSVM integration and stateful proptest suites.

Short summary:

Evidence source: a guided-simulation parameter sweep converted into campaign-cartography artifacts via `riptide sim surface`. The failure rates and gradient are real guided-sim execution over the declared, fixed-seed swept region.

Card Margin was assessed over a guided-simulation sweep `buyback_price_drop_bps sweep` (lending.v1), rendered as cartography artifacts: 24 of 24 swept iteration(s) completed under the fixed:5252525252525252525252525252525252525252525252525252525252525252 seed policy, sweeping `buyback_price_drop_bps`.

Verdict — ready to send: Declared ready to send for the declared, fixed-seed simulation region.

A declared invariant fired in 37.5% of completed runs, and `buyback_price_drop_bps` moved the failure rate most across the swept region. The declared invariant held while `buyback_price_drop_bps` stayed at or below 2000 and began to fire beyond that bound. This bounds the protocol's observed resilience to `buyback_price_drop_bps` under the tested configuration: a safe region observed at or under the 5% failure-rate threshold within the declared, fixed-seed swept region — an observed boundary, not a parameter to set.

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
- parameter axis `buyback_price_drop_bps` (discrete(0|500|1000|1500|2000|2500|3000|4000))
- risk objective `pool unrecovered principal and settlement-tier transition when Collector Crypt buyback quote prices drop between draw and settlement (local Ed25519 quote signer in cc_buyback policy; off-chain attestor availability and pNFT custody out of scope)` over the fixed:5252525252525252525252525252525252525252525252525252525252525252 seed policy

### Out of scope

- Mainnet behavior, historical replay, and live monitoring.
- Audit signoff, formal verification, and complete protocol safety.
- Flows, parameters, and seeds outside this campaign's declared region.
- Guided-sim boundary: Collector Crypt buyback quotes are signed deterministically by a local Ed25519 keypair installed at offset 72 of the checked-in cc_buyback policy fixture; Collector Crypt's off-chain quoting availability, attestor liveness, and mainnet market liquidity are out of scope.
- Guided-sim boundary: The sweep holds fixed a single Core Card loan (50 USDC opening quote, 7500 bps max_draw_bps = 37.50 USDC principal, 100 bps fee_bps = 0.375 USDC fee, 72-hour buyback window, 4-hour buffer, 1-hour recovery window, 7-day grace period) against a 300 USDC pool on one exogenous axis (buyback_price_drop_bps in {0, 500, 1000, 1500, 2000, 2500, 3000, 4000}).
- Guided-sim boundary: Simulation evidence covers the declared fixed-seed region only, not a mainnet prediction or audit signoff.

### Claim boundary

This assessment records simulation evidence observed within the campaign's declared, fixed-seed parameter region and run budget. It is evidence over that region only — not audit signoff, formal verification, complete protocol safety, or a prediction of mainnet behavior.

## Risk Plan

- **Protocol class:** lending.v1
- **Target claim:** What held: across all 24 deterministic guided-sim runs (8 buyback-price-drop levels x 3 seeds) on the real card_margin.so, cc_buyback.so, and mpl_core.so binaries, pool solvency and exact USDC accounting conservation (pool_usdc + outstanding_principal + forfeited_unpaid == 300 USDC + realized_fees) held with zero trapped custody, zero unexpected errors, and zero panics, and all three negative controls rejected with their exact Anchor error code and name in 24/24 runs (early stranger settle -> OnlyPlayerBeforeDeadline/6039, early forfeit -> ForfeitNotOpen/6058, below-floor settle at deadline -> PriceBelowFloor/6041, probing floor - 1 on the 3 zero-drop runs before settling at the 50 USDC floor and the dropped quote on all 21 drop > 0 runs). Surface finding (inherent economic onset, not an accounting bug): at max_draw_bps = 7500 (37.50 USDC principal) and fee_bps = 100 (0.375 USDC fee, 37.875 USDC total debt) against a 50 USDC opening quote, the two-tier settlement design absorbs exogenous buyback quote drops up to 2000 bps (20% drop -> 40.00 USDC) cleanly during the recovery_at window with 0 USDC unrecovered principal and exact surplus routed to the player's Claim account; the onset of unrecovered pool principal sits at buyback_price_drop_bps = 2500 (analytically >24.25% drop, where quote < 37.875 USDC debt), at which point permissionless settle rejects with exact Anchor error PriceBelowDebt/6040 (9/9 runs >= 2500 bps) and the loan falls through to the 10-day forfeit_start path, moving the card to treasury and locking 37.50 USDC in config.forfeited_unpaid against the pool cap until off-chain card liquidation and admin repay_forfeited.
- **Evidence profile:** -; c; e; g; i; n; o; r; s
- **P0 flows:** deposit_card; draw; settle; forfeit; claim
- **P1 flows:** none
- **Expected failure modes:** Buyback quote price drops below principal + fee before settlement, blocking cc_buyback settlement (PriceBelowDebt) and shifting 37.50 USDC principal into config.forfeited_unpaid until manual off-chain recovery; Premature stranger settlement before deadline or below floor before recovery_at (verified rejected by negative controls); Premature forfeiture before the 10-day forfeit_start grace window (verified rejected by negative controls)
- **Guided-sim boundaries:** Collector Crypt buyback quotes are signed deterministically by a local Ed25519 keypair installed at offset 72 of the checked-in cc_buyback policy fixture; Collector Crypt's off-chain quoting availability, attestor liveness, and mainnet market liquidity are out of scope.; The sweep holds fixed a single Core Card loan (50 USDC opening quote, 7500 bps max_draw_bps = 37.50 USDC principal, 100 bps fee_bps = 0.375 USDC fee, 72-hour buyback window, 4-hour buffer, 1-hour recovery window, 7-day grace period) against a 300 USDC pool on one exogenous axis (buyback_price_drop_bps in {0, 500, 1000, 1500, 2000, 2500, 3000, 4000}).; Simulation evidence covers the declared fixed-seed region only, not a mainnet prediction or audit signoff.
- **Known coverage limits:** pNFT instructions (deposit_pnft, draw_pnft, reclaim_pnft, settle_pnft, forfeit_pnft), player reclaim, admin repay_forfeited/withdraw_pool/set_paused/migrate_config, and cc_stub short-pay adversarial payouts are outside this single-axis Riptide surface and are exercised by Card Margin's LiteSVM integration and stateful proptest suites.

## Coverage & Limits

This is the negative-space map for the assessment: what Riptide probed, where risk signals concentrated, where the campaign produced no signal, and which declared flows were blocked, out of scope, or not assessed. Flat or zero-failure entries mean no signal in this campaign, not safety.

### Probed surface

Riptide probed the `pool unrecovered principal and settlement-tier transition when Collector Crypt buyback quote prices drop between draw and settlement (local Ed25519 quote signer in cc_buyback policy; off-chain attestor availability and pNFT custody out of scope)` surface with 24 completed run(s) under the fixed:5252525252525252525252525252525252525252525252525252525252525252 seed policy; 9 run(s) fired a declared invariant (37.5%).

| Axis | Range | Granularity | Populated bins | Runs | Failed runs | Failure rate |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| buyback_price_drop_bps | {0, 500, 1000, 1500, 2000, 2500, 3000, 4000} | value, 8 bin(s), min cell run count 2 | 8/8 | 24 | 9 | 37.5% |

### Hot regions

| Region | Runs or dispatches | Observed signal | Notes |
| --- | ---: | --- | --- |
| buyback_price_drop_bps=2500 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |
| buyback_price_drop_bps=3000 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |
| buyback_price_drop_bps=4000 | 3 | 3 failed run(s), 100.0% failure rate | populated cell |

### Flat and no-signal regions

These entries are negative space. They record no signal in this campaign, not safety; use them as targets for additional scenarios, manual review, or prover work when the claim matters.

| Region | Signal type | Runs or dispatches | Observed signal | Interpretation |
| --- | --- | ---: | --- | --- |
| zero-failure cell buyback_price_drop_bps=0 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=500 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=1000 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=1500 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |
| zero-failure cell buyback_price_drop_bps=2000 | invariant_failure | 3 | 0 failed run(s), 0.0% failure rate | no signal in this campaign; not safety |

### Blocked or out of scope

Primary limit: pnft_lifecycle / reclaim / repay_forfeited / cc_stub_short_pay is out of scope: Out of scope for this single-axis Riptide Core lending surface; covered by Card Margin's LiteSVM integration and stateful proptest suites.

| Flow | Status | Evidence tier | Notes |
| --- | --- | --- | --- |
| pnft_lifecycle / reclaim / repay_forfeited / cc_stub_short_pay | out of scope | none | Out of scope for this single-axis Riptide Core lending surface; covered by Card Margin's LiteSVM integration and stateful proptest suites. |

## Coverage Matrix

Status values: `covered`, `covered by guided sim`, `blocked`, `out of scope`, `not assessed`.

| Priority | Flow | Status | Evidence tier | Commands | Artifacts | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| P0 | claim | covered by guided sim | guided-sim on-chain execution | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: in all 15/15 settled runs (buyback_price_drop_bps in 0..=2000), player claimed exact surplus (settled_price - 37.875 USDC) from Claim ATA with zero dust left behind. |
| P0 | deposit_card | covered by guided sim | guided-sim on-chain execution | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: real mpl_core Transfer CPI moves the Collector Crypt Core Card into Custody PDA and initializes Loan v3 in 24/24 runs. |
| P0 | draw | covered by guided sim | guided-sim on-chain execution | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json | HELD: Ed25519SigVerify precompile introspection, attestor co-signing, 75% share limit, 1% fee calculation, Claim ATA creation, and Pool USDC disbursement executed cleanly in 24/24 runs. |
| P0 | forfeit | covered by guided sim | guided-sim sweep + negative controls | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep`; `riptide sim surface .riptide/sim/artifacts/buyback-drop-sweep --sim .riptide/sim --out .riptide/assess-root` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json; .riptide/assess-root/risk-surface.json | HELD + FINDING (inherent economic exposure): early forfeit rejected with exact Anchor error ForfeitNotOpen (6058) in 24/24 runs; at buyback_price_drop_bps >= 2500 (9/9 runs), forfeit executed at forfeit_start (10 days), transferred Card to Treasury, closed Loan, and moved 37.50 USDC from outstanding_principal to forfeited_unpaid (firing pool_unrecovered_principal). |
| P0 | settle | covered by guided sim | guided-sim sweep + negative controls | `riptide sim run .riptide/sim --flows 9 --out .riptide/sim/artifacts/buyback-drop-sweep`; `riptide sim surface .riptide/sim/artifacts/buyback-drop-sweep --sim .riptide/sim --out .riptide/assess-root` | .riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json; .riptide/assess-root/risk-surface.json | HELD + ONSET MAPPED: early stranger settle rejected with exact Anchor error OnlyPlayerBeforeDeadline (6039) in 24/24 runs; below-floor settle at deadline rejected with exact Anchor error PriceBelowFloor (6041) in 24/24 runs (probing floor - 1 on the 3 zero-drop runs and the dropped quote on all 21 drop > 0 runs); positive control (0 bps) settled at deadline (3/3) and recovery_at settled 500..=2000 bps drops (12/12) with exact debt repaid to Pool; onset of PriceBelowDebt (6040) sits at buyback_price_drop_bps=2500 (9/9 runs >=2500 bps rejected settlement with PriceBelowDebt and fell through to forfeit). |
| P1 | pnft_lifecycle / reclaim / repay_forfeited / cc_stub_short_pay | out of scope | none | none | none | Out of scope for this single-axis Riptide Core lending surface; covered by Card Margin's LiteSVM integration and stateful proptest suites. |

## Risk Surface

This surface reports invariant-failure rates and metric percentiles observed within this campaign's declared, fixed-seed parameter region and run budget. It is evidence over that region only, not a proof of protocol safety or a prediction of mainnet behavior.

### Parameter sensitivity

Method: Per-axis marginal invariant-failure-rate spread: for each axis, the failure rate is computed per bin by marginalizing over the other axes (failed runs / runs in that bin), and the spread is max − min across that axis's populated bins. Axes are ranked by spread descending, ties broken by axis name ascending. The monotonic note compares consecutive populated bins by increasing bin index. The elasticity note is the signed average failure-rate change per bin step from the first to the last populated bin: (rate_last − rate_first) / (index_last − index_first); positive means risk rises with the axis.

| Rank | Parameter | Failure-rate spread | Min bin | Max bin | Trend | Elasticity / bin step |
|---:|---|---:|---:|---:|---|---:|
| 1 | buyback_price_drop_bps | 100.0% | 0.0% | 100.0% | increasing | +14.3% |

### Failure-rate heatmap

Legend: `░` 0–25%  `▒` 25–50%  `▓` 50–75%  `█` 75–100%  `·` no runs

Axis: `buyback_price_drop_bps` (most sensitive).

| buyback_price_drop_bps | Failure rate | Runs |
|---|---|---:|
| 0 | ░ 0.0% | 3 |
| 500 | ░ 0.0% | 3 |
| 1000 | ░ 0.0% | 3 |
| 1500 | ░ 0.0% | 3 |
| 2000 | ░ 0.0% | 3 |
| 2500 | █ 100.0% | 3 |
| 3000 | █ 100.0% | 3 |
| 4000 | █ 100.0% | 3 |

### Safe region (failure rate ≤ 5.0%)

Recommended bounds are a single representable region whose populated cells stayed at or under the 5% failure-rate threshold within this declared, fixed-seed parameter region.

Recommended bounds within this declared, fixed-seed parameter region:

- **buyback_price_drop_bps:** allow `0`, `500`, `1000`, `1500`, `2000`

Worst-case in-region failure rate: 0.0%.

## Simulations run

### Guided sims

| Objective | Command | Result | Retained evidence | Hashes | Notes |
| --- | --- | --- | --- | --- | --- |
| pool unrecovered principal and settlement-tier transition when Collector Crypt buyback quote prices drop between draw and settlement (local Ed25519 quote signer in cc_buyback policy; off-chain attestor availability and pNFT custody out of scope) | `riptide sim run (sweep) -> riptide sim surface -> riptide assess` | 9 of 24 runs fired an invariant | .riptide/assess-root/retention-manifest.json | campaign-digest b5171d4bde8c4e741130a6343c97249a89d8adf300123aa0610cefafb7851711; risk-surface.json sha256 afde9f41537321f000a4ed075ba4e613a38d7bc2b29744ca08dcd0f6c18fc785 | Failure rate 37.5% over the declared fixed:5252525252525252525252525252525252525252525252525252525252525252 region. |

## Findings

Reproducible issues or risk signals observed in the declared simulations.

### Finding 1: Invariant failures rise with `buyback_price_drop_bps`

- **Severity or priority:** P0
- **Affected flow:** parameter axis `buyback_price_drop_bps`
- **Evidence tier:** guided-sim sweep
- **Reproduction command:**

  ```bash
  riptide assess .riptide/assess-root
  ```
- **Artifacts:** .riptide/assess-root/risk-surface.json
- **Hashes:** risk-surface.json sha256 afde9f41537321f000a4ed075ba4e613a38d7bc2b29744ca08dcd0f6c18fc785; campaign-digest b5171d4bde8c4e741130a6343c97249a89d8adf300123aa0610cefafb7851711
- **Observed result:** 9 of 24 completed run(s) (37.5%) fired a declared invariant; the worst surface cell reached a 100% invariant-failure rate.
- **Why it matters:** Failures cluster in part of the declared parameter region rather than spreading uniformly, so a bounded parameter recommendation is more actionable than a single region-wide verdict.
- **Recommended fix or review:** The declared invariant held while `buyback_price_drop_bps` stayed at or below 2000 and began to fire beyond that bound. This bounds the protocol's observed resilience to `buyback_price_drop_bps` under the tested configuration: a safe region observed at or under the 5% failure-rate threshold within the declared, fixed-seed swept region — an observed boundary, not a parameter to set.

## Non-Findings

Tested claims where no declared invariant fired under the listed inputs. A non-finding is not proof that the protocol is safe.

| Flow | Evidence | Statement | Limit |
| --- | --- | --- | --- |
| recommended parameter region (`buyback_price_drop_bps` in {0, 500, 1000, 1500, 2000}) | risk-surface.json sha256 afde9f41537321f000a4ed075ba4e613a38d7bc2b29744ca08dcd0f6c18fc785 | No declared invariant fired under the inputs that fell inside the recommended bounds. | Holds only within `buyback_price_drop_bps` in {0, 500, 1000, 1500, 2000} at or under the 5% failure-rate threshold; cells outside it are covered by the finding above. |

## Blocked and out-of-scope surfaces

| Surface | Status | Reason | Needed next step | Owner |
| --- | --- | --- | --- | --- |
| pnft_lifecycle / reclaim / repay_forfeited / cc_stub_short_pay | out of scope | Out of scope for this single-axis Riptide Core lending surface; covered by Card Margin's LiteSVM integration and stateful proptest suites. | Cover by manual review, audit, or monitoring outside this assessment. | protocol owner |

## Reproduction Commands

Run these commands from the repository root at the assessed checkout.

```bash
riptide assess .riptide/assess-root
```

Expected artifacts:

| Artifact | Hash or result |
| --- | --- |
| .riptide/assess-root/campaign-summary.json | not emitted |
| .riptide/assess-root/risk-surface.json | afde9f41537321f000a4ed075ba4e613a38d7bc2b29744ca08dcd0f6c18fc785 |
| .riptide/assess-root/retention-manifest.json | not emitted |

Canonical hashes:

- **Campaign digest:** `b5171d4bde8c4e741130a6343c97249a89d8adf300123aa0610cefafb7851711`
- **Surface digest:** `47783348726ba9cf0a072a2efccf2c1ce2eb5660a7da8825f1ed5f7075a9f637`
- **`risk-surface.json` sha256:** `afde9f41537321f000a4ed075ba4e613a38d7bc2b29744ca08dcd0f6c18fc785`

## Execution Honesty

- **Status:** `pass`
- **Surface hash:** `afde9f41537321f000a4ed075ba4e613a38d7bc2b29744ca08dcd0f6c18fc785`

| Gate | Status | Detail |
| --- | --- | --- |
| positive_control | pass | positive control buyback_price_drop_bps=0 passed across 3 iteration(s). |
| lifecycle_executed | pass | all 5 declared lifecycle flow(s) executed on-chain. |
| determinism | pass | risk-surface.json byte-stable (sha256 afde9f41537321f0…); assessment.json and assessment.md are checked for byte-stability at emit time. |

## Recommended next work

- The declared invariant held while `buyback_price_drop_bps` stayed at or below 2000 and began to fire beyond that bound. This bounds the protocol's observed resilience to `buyback_price_drop_bps` under the tested configuration: a safe region observed at or under the 5% failure-rate threshold within the declared, fixed-seed swept region — an observed boundary, not a parameter to set.
- Guided sim needed: Collector Crypt buyback quotes are signed deterministically by a local Ed25519 keypair installed at offset 72 of the checked-in cc_buyback policy fixture; Collector Crypt's off-chain quoting availability, attestor liveness, and mainnet market liquidity are out of scope.
- Guided sim needed: The sweep holds fixed a single Core Card loan (50 USDC opening quote, 7500 bps max_draw_bps = 37.50 USDC principal, 100 bps fee_bps = 0.375 USDC fee, 72-hour buyback window, 4-hour buffer, 1-hour recovery window, 7-day grace period) against a 300 USDC pool on one exogenous axis (buyback_price_drop_bps in {0, 500, 1000, 1500, 2000, 2500, 3000, 4000}).
- Guided sim needed: Simulation evidence covers the declared fixed-seed region only, not a mainnet prediction or audit signoff.
- Coverage limit to extend: pNFT instructions (deposit_pnft, draw_pnft, reclaim_pnft, settle_pnft, forfeit_pnft), player reclaim, admin repay_forfeited/withdraw_pool/set_paused/migrate_config, and cc_stub short-pay adversarial payouts are outside this single-axis Riptide surface and are exercised by Card Margin's LiteSVM integration and stateful proptest suites.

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
