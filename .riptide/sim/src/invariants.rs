//! Card Margin guided-sim invariants (evaluated once per iteration in `end`).
//!
//! Hard protocol correctness checks (`ensure!` -> engine error on any breach):
//!   1. Full setup + deposit + draw lifecycle executed on-chain.
//!   2. All three negative controls rejected with their exact Anchor error code & name across 24/24 runs:
//!      - `early_settle_negctrl` -> `OnlyPlayerBeforeDeadline` (6039)
//!      - `early_forfeit_negctrl` -> `ForfeitNotOpen` (6058)
//!      - `settle_below_floor_negctrl` -> `PriceBelowFloor` (6041)
//!   3. Recovery settlement below debt rejected with `PriceBelowDebt` (6040) whenever `settled_price < EXPECTED_DEBT`.
//!   4. Exact pool accounting conservation:
//!        pool_usdc + outstanding_principal + forfeited_unpaid == INITIAL_POOL_FUND + realized_fees
//!   5. No trapped custody: Loan PDA closed and Card held by `DESTINATION_OWNER` (settled)
//!      or `treasury` (forfeited).
//!
//! Risk-surface signal (recorded via `record_metric` / `record_invariant_fire`):
//!   - `unrecovered_principal_usdc`: principal moved into `forfeited_unpaid` when the buyback
//!     price drops below `debt` (`37.875 USDC` = 75.75% of opening quote, onset at >24.25% drop).
//!   - `shortfall_vs_debt_usdc`: mark-to-market deficit `max(debt - settled_price, 0)` at the
//!     dropped buyback quote.
//!   - Deciding invariant `pool_unrecovered_principal`: fires when `forfeited_unpaid > 0`
//!     (pool capital locked in forfeited inventory awaiting off-chain liquidation + `repay_forfeited`).

use riptide_sim::anyhow::{ensure, Result};

use crate::flows::{
    card_owner, destination_owner_pk, read_config_totals, spl_balance, EXPECTED_DEBT,
    EXPECTED_FEE, INITIAL_POOL_FUND, USDC,
};
use crate::Simulation;

pub fn check(sim: &mut Simulation) -> Result<()> {
    let s = &sim.scenario;

    // --- HARD correctness #1: setup + loan opening reached.
    ensure!(s.initialized, "initialize did not succeed");
    ensure!(s.treasury_set, "set_treasury did not succeed");
    ensure!(s.pool_funded, "fund_pool did not succeed");
    ensure!(s.deposited, "deposit_card did not succeed");
    ensure!(s.drawn, "draw did not succeed");

    // --- HARD correctness #2: negative controls held with exact Anchor error codes.
    ensure!(
        s.early_settle_rejected,
        "negative control failed: stranger settle before deadline did not reject with OnlyPlayerBeforeDeadline (6039)"
    );
    ensure!(
        s.early_forfeit_rejected,
        "negative control failed: stranger forfeit before forfeit_start did not reject with ForfeitNotOpen (6058)"
    );
    ensure!(
        s.floor_guard_held,
        "negative control failed: below-floor stranger settle at deadline did not reject with PriceBelowFloor (6041)"
    );
    if s.settled_price < EXPECTED_DEBT {
        ensure!(
            s.below_debt_rejected,
            "below-debt recovery settle did not reject with PriceBelowDebt (6040)"
        );
    }

    // --- HARD correctness #3: terminal exit reached cleanly.
    ensure!(
        s.settled_via_buyback ^ s.forfeited,
        "loan must terminate via exactly one of settle or forfeit (settled={}, forfeited={})",
        s.settled_via_buyback,
        s.forfeited
    );

    // --- HARD correctness #4: exact pool solvency & accounting conservation.
    let (outstanding, funded, next_loan_number, forfeited_unpaid) =
        read_config_totals(&sim.world, &s.config)
            .expect("Config account must exist and decode cleanly");
    let pool_usdc = spl_balance(&sim.world, &s.pool_token);
    let realized_fees = if s.settled_via_buyback {
        EXPECTED_FEE
    } else {
        0
    };
    ensure!(
        funded == INITIAL_POOL_FUND,
        "config.funded drifted: expected {INITIAL_POOL_FUND}, got {funded}"
    );
    ensure!(
        next_loan_number == 2,
        "next_loan_number drifted: expected 2, got {next_loan_number}"
    );
    ensure!(
        outstanding == 0,
        "outstanding_principal should be 0 after terminal exit, got {outstanding}"
    );
    ensure!(
        pool_usdc + outstanding + forfeited_unpaid == INITIAL_POOL_FUND + realized_fees,
        "pool conservation breached: pool={pool_usdc} + open={outstanding} + forfeited={forfeited_unpaid} != {} + {realized_fees}",
        INITIAL_POOL_FUND
    );

    // --- HARD correctness #5: zero trapped custody & exact claim payout.
    let loan_closed = sim
        .world
        .get_account(&s.loan)
        .is_none_or(|a| a.data.is_empty());
    ensure!(loan_closed, "Loan PDA was not closed on terminal exit");

    let owner = card_owner(&sim.world, &s.card).expect("Card account must exist");
    if s.settled_via_buyback {
        ensure!(
            owner == destination_owner_pk(),
            "settled card owner mismatch: expected {}, got {owner}",
            destination_owner_pk()
        );
        ensure!(s.claimed_surplus, "player claim did not succeed");
        let expected_surplus = s.settled_price.saturating_sub(EXPECTED_DEBT);
        ensure!(
            s.claim_payout == expected_surplus,
            "claim payout mismatch: expected {expected_surplus}, got {}",
            s.claim_payout
        );
    } else {
        ensure!(
            owner == s.treasury,
            "forfeited card owner mismatch: expected {}, got {owner}",
            s.treasury
        );
    }

    // --- Risk-surface metrics & deciding invariant ---
    let shortfall_vs_debt = EXPECTED_DEBT.saturating_sub(s.settled_price);
    let unrecovered_usdc = forfeited_unpaid as f64 / USDC as f64;
    let pool_usdc_f = pool_usdc as f64 / USDC as f64;
    // Canonical lending.v1 cartography metrics (p10/p50/p90 in risk-surface.json).
    sim.world.record_metric("bad_debt", unrecovered_usdc);
    sim.world.record_metric("available_liquidity", pool_usdc_f);
    sim.world
        .record_metric("tvl", (pool_usdc + forfeited_unpaid) as f64 / USDC as f64);
    sim.world.record_metric(
        "utilization",
        (crate::flows::PRINCIPAL as f64) / (INITIAL_POOL_FUND as f64),
    );
    // Protocol-specific metrics.
    sim.world
        .record_metric("buyback_price_drop_bps", s.buyback_price_drop_bps as f64);
    sim.world
        .record_metric("settled_price_usdc", s.settled_price as f64 / USDC as f64);
    sim.world
        .record_metric("unrecovered_principal_usdc", unrecovered_usdc);
    sim.world.record_metric(
        "shortfall_vs_debt_usdc",
        shortfall_vs_debt as f64 / USDC as f64,
    );
    sim.world
        .record_metric("settled_via_buyback", s.settled_via_buyback as u8 as f64);
    sim.world
        .record_metric("forfeited", s.forfeited as u8 as f64);
    sim.world
        .record_metric("claim_payout_usdc", s.claim_payout as f64 / USDC as f64);
    sim.world.record_metric("pool_usdc_balance", pool_usdc_f);

    if forfeited_unpaid > 0 {
        sim.world
            .record_invariant_fire("pool_unrecovered_principal");
    }

    Ok(())
}
