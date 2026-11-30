//! Property-based and stateful LiteSVM sequence tests for `card_margin`.
//!
//! - `pure_*` tests verify `rules`, `quote`, `state`, and `pnft_asset` invariants over full
//!   integer / byte domains without requiring compiled `.so` binaries (run in CI `lint-and-verify`).
//! - `stateful_*` tests drive real LiteSVM instances with randomized multi-step sequences of Core
//!   loans, pNFT loans, `cc_stub` adversarial payouts, pool funding/withdrawals, pauses, claims,
//!   forfeits, and clock warps, asserting solvency, cap, fee, and custody invariants at every step.
mod common;

use card_margin::{
    pnft_asset::{
        decode_metadata, decode_named_rule_set, decode_token_record, latest_rule_set_revision,
    },
    quote::{parse_ed25519_data, QuoteArgs},
    rules::{check_caller_and_price, forfeit_start, payout},
    state::{
        Limits, LoanState, GRACE_SECS, HARD_MAX_DEBT_BPS, HARD_MAX_DRAW_BPS, HARD_MAX_FEE_BPS,
        HARD_MAX_LOAN, HARD_MAX_OUTSTANDING, HARD_MAX_WINDOW_SECS, RECOVERY_SECS,
        SHORTEST_LONGEST_LOAN_SECS, STANDARD_WINDOW_SECS,
    },
};
use common::*;
use proptest::prelude::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

fn error_name(err: anchor_lang::error::Error) -> String {
    format!("{err:?}")
}

fn fee_for(principal: u64, fee_bps: u16) -> u64 {
    let fee = u128::from(principal)
        .checked_mul(u128::from(fee_bps))
        .unwrap()
        .div_ceil(10_000);
    u64::try_from(fee).unwrap()
}

// ================================================================================================
// Part 1: Pure Math & Decoder Property Tests (non-SBF)
// ================================================================================================

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    #[test]
    fn pure_payout_conservation_and_refusal_codes(
        before in any::<u64>(),
        after in any::<u64>(),
        price in any::<u64>(),
        debt in any::<u64>(),
    ) {
        match payout(before, after, price, debt) {
            Ok(p) => {
                prop_assert_eq!(p.to_pool, debt);
                prop_assert_eq!(p.prior_balance, before);
                prop_assert_eq!(after.checked_sub(before), Some(price));
                prop_assert_eq!(p.to_pool.checked_add(p.to_player_side), Some(after));
                prop_assert!(after >= debt);
            }
            Err(err) => {
                let name = error_name(err);
                if after.checked_sub(before) != Some(price) {
                    prop_assert!(
                        name.contains("PayoutMismatch"),
                        "expected PayoutMismatch, got {name}"
                    );
                } else {
                    prop_assert!(after < debt);
                    prop_assert!(
                        name.contains("PriceDoesNotCoverDebt"),
                        "expected PriceDoesNotCoverDebt, got {name}"
                    );
                }
            }
        }
    }

    #[test]
    fn pure_forfeit_start_monotonic_and_ten_day_floor(
        w1 in -1_000_000_000i64..=4_000_000_000i64,
        w2 in -1_000_000_000i64..=4_000_000_000i64,
        d1 in -1_000_000_000i64..=4_000_000_000i64,
        d2 in -1_000_000_000i64..=4_000_000_000i64,
    ) {
        let s1 = forfeit_start(w1, d1).unwrap();
        let min_from_draw = d1 + STANDARD_WINDOW_SECS + GRACE_SECS;
        let min_from_window = w1 + GRACE_SECS;
        prop_assert!(s1 >= min_from_draw);
        prop_assert!(s1 >= min_from_window);
        prop_assert_eq!(s1, min_from_draw.max(min_from_window));

        // Monotonic in window_end and drawn_at.
        if w2 >= w1 {
            let sw = forfeit_start(w2, d1).unwrap();
            prop_assert!(sw >= s1);
        }
        if d2 >= d1 {
            let sd = forfeit_start(w1, d2).unwrap();
            prop_assert!(sd >= s1);
        }
    }

    #[test]
    fn pure_forfeit_start_overflow_refuses_with_error_name(
        window_end in (i64::MAX - GRACE_SECS + 1)..=i64::MAX,
        drawn_at in (i64::MAX - STANDARD_WINDOW_SECS + 1)..=i64::MAX,
    ) {
        match forfeit_start(window_end, drawn_at) {
            Ok(start) => prop_assert!(start >= 0, "impossible overflow produced {start}"),
            Err(err) => {
                let name = error_name(err);
                prop_assert!(
                    name.contains("ForfeitNotOpen"),
                    "expected ForfeitNotOpen, got {name}"
                );
            }
        }
    }

    #[test]
    fn pure_check_caller_and_price_boundaries(
        caller_is_player in any::<bool>(),
        now in -10_000_000i64..=10_000_000i64,
        deadline in -10_000_000i64..=10_000_000i64,
        recovery_at in -10_000_000i64..=10_000_000i64,
        price in any::<u64>(),
        debt in any::<u64>(),
        floor in any::<u64>(),
    ) {
        match check_caller_and_price(caller_is_player, now, deadline, recovery_at, price, debt, floor) {
            Ok(()) => {
                prop_assert!(price >= debt);
                if !caller_is_player && now < recovery_at {
                    prop_assert!(now >= deadline);
                    prop_assert!(price >= floor);
                }
            }
            Err(err) => {
                let name = error_name(err);
                if caller_is_player || now >= recovery_at {
                    prop_assert!(price < debt);
                    prop_assert!(
                        name.contains("PriceBelowDebt"),
                        "expected PriceBelowDebt, got {name}"
                    );
                } else if now < deadline {
                    prop_assert!(
                        name.contains("OnlyPlayerBeforeDeadline"),
                        "expected OnlyPlayerBeforeDeadline, got {name}"
                    );
                } else if price < floor {
                    prop_assert!(
                        name.contains("PriceBelowFloor"),
                        "expected PriceBelowFloor, got {name}"
                    );
                } else {
                    prop_assert!(price < debt);
                    prop_assert!(
                        name.contains("PriceDoesNotCoverDebt"),
                        "expected PriceDoesNotCoverDebt, got {name}"
                    );
                }
            }
        }
    }

    #[test]
    fn pure_limits_validate_and_fee_bounds(
        max_draw_bps in 0u16..=10_000u16,
        fee_bps in 0u16..=1_000u16,
        min_draw in 0u64..=(HARD_MAX_LOAN + 10),
        max_loan in 0u64..=(HARD_MAX_LOAN + 10),
        max_outstanding in 0u64..=(HARD_MAX_OUTSTANDING + 10),
        window_buffer_secs in 0i64..=(4 * RECOVERY_SECS),
        min_time_left_secs in -100i64..=100_000i64,
        max_window_secs in 0i64..=(HARD_MAX_WINDOW_SECS + 100),
        longest_loan_secs in prop::option::of(-100i64..=(HARD_MAX_WINDOW_SECS + 100)),
    ) {
        let limits = Limits {
            max_draw_bps,
            fee_bps,
            min_draw,
            max_loan,
            max_outstanding,
            window_buffer_secs,
            min_time_left_secs,
            max_window_secs,
            longest_loan_secs,
        };
        match limits.validate() {
            Ok(()) => {
                prop_assert!((1..=HARD_MAX_DRAW_BPS).contains(&limits.max_draw_bps));
                prop_assert!(limits.fee_bps <= HARD_MAX_FEE_BPS);
                prop_assert!(
                    u64::from(limits.max_draw_bps) * (10_000 + u64::from(limits.fee_bps))
                        <= u64::from(HARD_MAX_DEBT_BPS) * 10_000
                );
                prop_assert!(limits.min_draw > 0 && limits.min_draw <= limits.max_loan);
                prop_assert!(limits.max_loan <= HARD_MAX_LOAN);
                prop_assert!(limits.max_loan <= limits.max_outstanding);
                prop_assert!(limits.max_outstanding <= HARD_MAX_OUTSTANDING);
                prop_assert!(limits.window_buffer_secs >= 2 * RECOVERY_SECS);
                prop_assert!(limits.min_time_left_secs >= 0);
                prop_assert!(limits.max_window_secs <= HARD_MAX_WINDOW_SECS);
                prop_assert!(limits.window_buffer_secs + limits.min_time_left_secs < limits.max_window_secs);
                if let Some(secs) = limits.longest_loan_secs {
                    prop_assert!((SHORTEST_LONGEST_LOAN_SECS..=limits.max_window_secs).contains(&secs));
                }
                // Fee at max_loan never overflows and stays bounded by 5% + 1 base unit.
                let max_fee = fee_for(limits.max_loan, limits.fee_bps);
                prop_assert!(limits.max_loan.checked_add(max_fee).is_some());
                prop_assert!(max_fee <= limits.max_loan / 20 + 1);
            }
            Err(err) => {
                let name = error_name(err);
                prop_assert!(
                    name.contains("SettingOutOfBounds"),
                    "expected SettingOutOfBounds, got {name}"
                );
            }
        }
    }

    #[test]
    fn pure_binary_decoders_never_panic_on_arbitrary_bytes(
        bytes in prop::collection::vec(any::<u8>(), 0..=512),
    ) {
        if let Some(facts) = decode_metadata(&bytes) {
            prop_assert!(facts.token_standard.is_none_or(|s| s <= 5));
            if !facts.has_programmable_config {
                prop_assert!(facts.rule_set.is_none());
            }
        }
        if let Some(record) = decode_token_record(&bytes) {
            prop_assert!(bytes.len() == 80 || bytes.len() == 47);
            prop_assert!(record.state <= 2);
            prop_assert!(record.delegate_role.is_none_or(|r| r <= 6));
        }
        let _ = decode_named_rule_set(&bytes);
        if let Ok(rev) = latest_rule_set_revision(&bytes) {
            prop_assert!(bytes.len() >= 22);
            prop_assert!(rev < (bytes.len() as u64) / 8);
        }
        if let Ok(_fields) = parse_ed25519_data(&bytes) {
            prop_assert!(bytes.len() >= 16);
            prop_assert_eq!(bytes[0], 1);
        }
    }
}

// ================================================================================================
// Part 2: Stateful Multi-Step LiteSVM State-Machine Proptest (Core Loans + Pool + Treasury + Claims)
// ================================================================================================

#[derive(Debug, Clone)]
enum CoreOp {
    Deposit {
        slot: usize,
    },
    Draw {
        slot: usize,
        principal_usdc: u64,
        price_usdc: u64,
        window_hours: i64,
    },
    Reclaim {
        slot: usize,
    },
    Settle {
        slot: usize,
        by_player: bool,
        price_usdc: u64,
    },
    Forfeit {
        slot: usize,
    },
    Claim {
        player_idx: usize,
    },
    RepayForfeited {
        amount_usdc: u64,
    },
    FundPool {
        amount_usdc: u64,
    },
    WithdrawPool {
        amount_usdc: u64,
    },
    SetPaused {
        paused: bool,
    },
    WarpTime {
        delta_secs: i64,
    },
}

fn core_op_strategy() -> impl Strategy<Value = CoreOp> {
    prop_oneof![
        4 => (0usize..3).prop_map(|slot| CoreOp::Deposit { slot }),
        6 => (0usize..3, 10u64..=65, 20u64..=90, 12i64..=72).prop_map(
            |(slot, principal_usdc, price_usdc, window_hours)| CoreOp::Draw {
                slot,
                principal_usdc,
                price_usdc,
                window_hours,
            }
        ),
        4 => (0usize..3).prop_map(|slot| CoreOp::Reclaim { slot }),
        5 => (0usize..3, any::<bool>(), 20u64..=90).prop_map(
            |(slot, by_player, price_usdc)| CoreOp::Settle {
                slot,
                by_player,
                price_usdc,
            }
        ),
        3 => (0usize..3).prop_map(|slot| CoreOp::Forfeit { slot }),
        2 => (0usize..2).prop_map(|player_idx| CoreOp::Claim { player_idx }),
        2 => (1u64..=70).prop_map(|amount_usdc| CoreOp::RepayForfeited { amount_usdc }),
        2 => (10u64..=80).prop_map(|amount_usdc| CoreOp::FundPool { amount_usdc }),
        2 => (5u64..=80).prop_map(|amount_usdc| CoreOp::WithdrawPool { amount_usdc }),
        1 => any::<bool>().prop_map(|paused| CoreOp::SetPaused { paused }),
        3 => prop_oneof![
            Just(3_600i64),
            Just(18 * 3_600i64),
            Just(68 * 3_600i64),
            Just(71 * 3_600i64),
            Just(11 * 86_400i64),
        ].prop_map(|delta_secs| CoreOp::WarpTime { delta_secs }),
    ]
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SlotPhase {
    Free,
    Deposited {
        loan_number: u64,
    },
    Drawn {
        loan_number: u64,
        principal: u64,
        fee: u64,
        floor: u64,
        window_end: i64,
        deadline: i64,
        drawn_at: i64,
        recovery_at: i64,
    },
    Settled,
    Forfeited,
}

struct SlotState {
    card: Pubkey,
    player_idx: usize,
    phase: SlotPhase,
}

struct CoreModel {
    w: World,
    limits: Limits,
    players: [Keypair; 2],
    player_tokens: [Pubkey; 2],
    stranger: Keypair,
    slots: [SlotState; 3],
    now: i64,
    paused: bool,
    next_loan_number: u64,
    outstanding_principal: u64,
    forfeited_unpaid: u64,
    total_funded: u64,
    total_withdrawn: u64,
    config_funded: u64,
    total_fees_collected: u64,
    claim_owed: [u64; 2],
    next_quote_id: u64,
}

impl CoreModel {
    fn new(fee_bps: u16) -> Self {
        let mut w = initialized_with_treasury();
        let limits = Limits {
            max_draw_bps: 9_500,
            fee_bps,
            min_draw: 10 * USDC,
            max_loan: 60 * USDC,
            max_outstanding: 120 * USDC,
            window_buffer_secs: 4 * 3_600,
            min_time_left_secs: 2 * 3_600,
            max_window_secs: 72 * 3_600,
            longest_loan_secs: None,
        };
        let ix = update_config_ix(&w.admin.pubkey(), w.attestor, limits);
        w.h.send(&w.admin, &[], &[ix]).unwrap();

        // Give admin plenty of USDC for funding & repaying forfeited loans.
        w.h.set_token_amount(&w.admin_token, 5_000 * USDC);
        let initial_fund = 300 * USDC;
        let ix = fund_pool_ix(&w.admin.pubkey(), &w.admin_token, initial_fund);
        w.h.send(&w.admin, &[], &[ix]).unwrap();

        let p0 = Keypair::new();
        let p1 = Keypair::new();
        let stranger = Keypair::new();
        for kp in [&p0, &p1, &stranger] {
            w.h.fund(&kp.pubkey(), 10_000_000_000);
        }
        let pt0 = player_token_for(&mut w, &p0.pubkey());
        let pt1 = player_token_for(&mut w, &p1.pubkey());
        // Seed players with USDC for repayments.
        w.h.set_token_amount(&pt0, 1_000 * USDC);
        w.h.set_token_amount(&pt1, 1_000 * USDC);

        // Place 3 Core cards: slot 0 & 1 owned by p0, slot 2 owned by p1.
        w.h.place_card(&p0.pubkey());
        let card0 = pk(CARD);
        let card1 = Pubkey::new_unique();
        let card2 = Pubkey::new_unique();
        w.h.copy_card_to(&card0, card1, &p0.pubkey());
        w.h.copy_card_to(&card0, card2, &p1.pubkey());

        Self {
            w,
            limits,
            players: [p0, p1],
            player_tokens: [pt0, pt1],
            stranger,
            slots: [
                SlotState {
                    card: card0,
                    player_idx: 0,
                    phase: SlotPhase::Free,
                },
                SlotState {
                    card: card1,
                    player_idx: 0,
                    phase: SlotPhase::Free,
                },
                SlotState {
                    card: card2,
                    player_idx: 1,
                    phase: SlotPhase::Free,
                },
            ],
            now: NOW,
            paused: false,
            next_loan_number: 1,
            outstanding_principal: 0,
            forfeited_unpaid: 0,
            total_funded: initial_fund,
            total_withdrawn: 0,
            config_funded: initial_fund,
            total_fees_collected: 0,
            claim_owed: [0, 0],
            next_quote_id: 100,
        }
    }

    fn sign_core_quote(
        &mut self,
        card: &Pubkey,
        price: u64,
        memo_prefix: &str,
    ) -> (QuoteArgs, solana_sdk::instruction::Instruction, Pubkey) {
        let quote_id = self.next_quote_id;
        self.next_quote_id += 1;
        let expires_at = self.now + 600;
        let memo = format!("{memo_prefix}{quote_id}:buyback");
        let custody = custody_address(card);
        let destination_owner = pk(DESTINATION_OWNER);
        let digest = quote_digest_for(
            &pk(CC_PROGRAM),
            &pk(USDC_MINT),
            &custody,
            card,
            &destination_owner,
            price,
            expires_at,
            quote_id,
            &memo,
        );
        let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
        let signature: [u8; 64] = self
            .w
            .h
            .quote_signer
            .sign_message(&digest)
            .as_ref()
            .try_into()
            .unwrap();
        let ed_ix =
            Ed25519Spec::standard(self.w.h.quote_signer.pubkey(), signature, digest.to_vec())
                .instruction();
        let quote = QuoteArgs {
            price,
            expires_at,
            quote_id,
            destination_owner,
            memo,
        };
        (quote, ed_ix, marker)
    }

    fn check_invariants(&self, step: usize, op: &CoreOp) {
        let cfg = config(&self.w);
        let pool_bal = self.w.h.token_balance(&pool_token());

        // 1. Exact accounting conservation: pool_usdc + open_principal + forfeited_unpaid == net_funded + fees
        let lhs = u128::from(pool_bal)
            + u128::from(cfg.outstanding_principal)
            + u128::from(cfg.forfeited_unpaid);
        let rhs = u128::from(self.total_funded) + u128::from(self.total_fees_collected)
            - u128::from(self.total_withdrawn);
        assert_eq!(
            lhs, rhs,
            "step {step} ({op:?}): pool solvency/conservation violated: pool={pool_bal}, open={}, forfeited={}, funded={}, withdrawn={}, fees={}",
            cfg.outstanding_principal, cfg.forfeited_unpaid, self.total_funded, self.total_withdrawn, self.total_fees_collected
        );

        // 2. Borrow cap invariant: open_principal + forfeited_unpaid <= max_outstanding
        assert!(
            cfg.outstanding_principal + cfg.forfeited_unpaid <= self.limits.max_outstanding,
            "step {step} ({op:?}): cap exceeded: open={} + forfeited={} > max={}",
            cfg.outstanding_principal,
            cfg.forfeited_unpaid,
            self.limits.max_outstanding
        );

        // 3. Reference-model counter parity.
        assert_eq!(
            cfg.outstanding_principal, self.outstanding_principal,
            "step {step} ({op:?}): outstanding_principal mismatch"
        );
        assert_eq!(
            cfg.forfeited_unpaid, self.forfeited_unpaid,
            "step {step} ({op:?}): forfeited_unpaid mismatch"
        );
        assert_eq!(
            cfg.next_loan_number, self.next_loan_number,
            "step {step} ({op:?}): next_loan_number mismatch"
        );
        assert_eq!(
            cfg.funded, self.config_funded,
            "step {step} ({op:?}): config.funded mismatch"
        );
        assert_eq!(
            cfg.paused, self.paused,
            "step {step} ({op:?}): paused mismatch"
        );

        // 4. Claim balances match model.
        for idx in 0..2 {
            let claim_addr = claim_token_address(&self.players[idx].pubkey());
            let actual_claim = self.w.h.token_balance_or_zero(&claim_addr);
            assert_eq!(
                actual_claim, self.claim_owed[idx],
                "step {step} ({op:?}): player {idx} claim balance mismatch"
            );
        }

        // 5. No trapped custody & exact card owner + Loan PDA parity.
        for (i, slot) in self.slots.iter().enumerate() {
            let owner = self.w.h.card_owner_of(&slot.card);
            let onchain_loan = loan(&self.w, &slot.card);
            match &slot.phase {
                SlotPhase::Free => {
                    assert_eq!(
                        owner,
                        self.players[slot.player_idx].pubkey(),
                        "step {step} ({op:?}): free slot {i} owner mismatch"
                    );
                    assert!(
                        onchain_loan.is_none(),
                        "step {step} ({op:?}): free slot {i} has dangling loan"
                    );
                }
                SlotPhase::Deposited { loan_number } => {
                    assert_eq!(
                        owner,
                        custody_address(&slot.card),
                        "step {step} ({op:?}): deposited slot {i} not in custody"
                    );
                    let l = onchain_loan.expect("deposited loan exists");
                    assert_eq!(l.state, LoanState::Deposited);
                    assert_eq!(l.loan_number, *loan_number);
                    assert_eq!(l.principal, 0);
                }
                SlotPhase::Drawn {
                    loan_number,
                    principal,
                    fee,
                    ..
                } => {
                    assert_eq!(
                        owner,
                        custody_address(&slot.card),
                        "step {step} ({op:?}): drawn slot {i} not in custody"
                    );
                    let l = onchain_loan.expect("drawn loan exists");
                    assert_eq!(l.state, LoanState::Drawn);
                    assert_eq!(l.loan_number, *loan_number);
                    assert_eq!(l.principal, *principal);
                    assert_eq!(l.fee, *fee);
                    assert!(l.principal.checked_add(l.fee).unwrap() <= l.floor);
                }
                SlotPhase::Settled => {
                    assert_eq!(
                        owner,
                        pk(DESTINATION_OWNER),
                        "step {step} ({op:?}): settled slot {i} not at destination"
                    );
                    assert!(
                        onchain_loan.is_none(),
                        "step {step} ({op:?}): settled slot {i} loan not closed"
                    );
                }
                SlotPhase::Forfeited => {
                    assert_eq!(
                        owner,
                        self.w.treasury.pubkey(),
                        "step {step} ({op:?}): forfeited slot {i} not at treasury"
                    );
                    assert!(
                        onchain_loan.is_none(),
                        "step {step} ({op:?}): forfeited slot {i} loan not closed"
                    );
                }
            }
        }
    }

    fn apply(&mut self, op: &CoreOp) {
        match *op {
            CoreOp::Deposit { slot } => {
                if self.slots[slot].phase != SlotPhase::Free {
                    return;
                }
                let card = self.slots[slot].card;
                let pidx = self.slots[slot].player_idx;
                let player = Keypair::from_bytes(&self.players[pidx].to_bytes()).unwrap();
                let ix = deposit_card_ix(&player.pubkey(), &card, &pk(COLLECTION));
                self.w.h.send(&player, &[], &[ix]).unwrap();
                let num = self.next_loan_number;
                self.next_loan_number += 1;
                self.slots[slot].phase = SlotPhase::Deposited { loan_number: num };
            }
            CoreOp::Draw {
                slot,
                principal_usdc,
                price_usdc,
                window_hours,
            } => {
                let SlotPhase::Deposited { loan_number } = self.slots[slot].phase else {
                    return;
                };
                let card = self.slots[slot].card;
                let pidx = self.slots[slot].player_idx;
                let player = Keypair::from_bytes(&self.players[pidx].to_bytes()).unwrap();
                let player_tok = self.player_tokens[pidx];
                let attestor = Keypair::from_bytes(&self.w.attestor_key.to_bytes()).unwrap();
                let principal = principal_usdc * USDC;
                let price = price_usdc * USDC;
                let window_end = self.now + window_hours * 3_600;
                let (quote, ed_ix, _) = self.sign_core_quote(&card, price, "prop-draw-");
                let ix = draw_ix(
                    &player.pubkey(),
                    &attestor.pubkey(),
                    &card,
                    &pk(COLLECTION),
                    &player_tok,
                    card_margin::instruction::Draw {
                        expected_loan_number: loan_number,
                        terms_version: card_margin::state::LOAN_VERSION,
                        max_fee: u64::MAX,
                        min_deadline: i64::MIN,
                        principal,
                        quote,
                        window_end,
                        ed25519_ix_index: 0,
                    },
                );
                let pool_bal = self.w.h.token_balance(&pool_token());
                let res = self.w.h.send(&player, &[&attestor], &[ed_ix, ix]);
                let share_limit =
                    (u128::from(price) * u128::from(self.limits.max_draw_bps)) / 10_000;
                if self.paused {
                    refused(res, "Paused", "draw while paused");
                } else if u128::from(principal) > share_limit {
                    refused(res, "AboveShareLimit", "draw above share limit");
                } else if principal > self.limits.max_loan {
                    refused(res, "AboveLoanCap", "draw above loan cap");
                } else if self.outstanding_principal + principal + self.forfeited_unpaid
                    > self.limits.max_outstanding
                {
                    refused(res, "AboveTotalCap", "draw above total cap");
                } else if principal > pool_bal {
                    refused(res, "insufficient funds", "draw above pool liquidity");
                } else {
                    res.unwrap();
                    let fee = fee_for(principal, self.limits.fee_bps);
                    let deadline = window_end - self.limits.window_buffer_secs;
                    let recovery_at = window_end.saturating_sub(RECOVERY_SECS);
                    self.outstanding_principal += principal;
                    self.slots[slot].phase = SlotPhase::Drawn {
                        loan_number,
                        principal,
                        fee,
                        floor: price,
                        window_end,
                        deadline,
                        drawn_at: self.now,
                        recovery_at,
                    };
                }
            }
            CoreOp::Reclaim { slot } => {
                let card = self.slots[slot].card;
                let pidx = self.slots[slot].player_idx;
                let player = Keypair::from_bytes(&self.players[pidx].to_bytes()).unwrap();
                let player_tok = self.player_tokens[pidx];
                match self.slots[slot].phase {
                    SlotPhase::Deposited { loan_number } => {
                        let ix = reclaim_ix(&player.pubkey(), &card, &pk(COLLECTION), loan_number);
                        self.w.h.send(&player, &[], &[ix]).unwrap();
                        self.slots[slot].phase = SlotPhase::Free;
                    }
                    SlotPhase::Drawn {
                        loan_number,
                        principal,
                        fee,
                        ..
                    } => {
                        let ix = reclaim_paid_ix(
                            &player.pubkey(),
                            &card,
                            &pk(COLLECTION),
                            loan_number,
                            &player_tok,
                        );
                        self.w.h.send(&player, &[], &[ix]).unwrap();
                        self.outstanding_principal -= principal;
                        self.total_fees_collected += fee;
                        self.slots[slot].phase = SlotPhase::Free;
                    }
                    _ => {}
                }
            }
            CoreOp::Settle {
                slot,
                by_player,
                price_usdc,
            } => {
                let SlotPhase::Drawn {
                    loan_number,
                    principal,
                    fee,
                    floor,
                    deadline,
                    recovery_at,
                    ..
                } = self.slots[slot].phase
                else {
                    return;
                };
                let card = self.slots[slot].card;
                let pidx = self.slots[slot].player_idx;
                let player_pk = self.players[pidx].pubkey();
                let caller = if by_player {
                    Keypair::from_bytes(&self.players[pidx].to_bytes()).unwrap()
                } else {
                    Keypair::from_bytes(&self.stranger.to_bytes()).unwrap()
                };
                let price = price_usdc * USDC;
                let debt = principal + fee;
                let (quote, ed_ix, marker) = self.sign_core_quote(&card, price, "prop-settle-");
                let ix = settle_ix(
                    &SettleAccounts {
                        caller: caller.pubkey(),
                        player: player_pk,
                        card,
                        collection: pk(COLLECTION),
                        destination: pk(DESTINATION_OWNER),
                        quote_marker: marker,
                        player_destination: by_player.then_some(self.player_tokens[pidx]),
                    },
                    loan_number,
                    quote,
                );
                let res = self
                    .w
                    .h
                    .send(&caller, &[], &[compute_budget_ix(400_000), ed_ix, ix]);
                if by_player || self.now >= recovery_at {
                    if price < debt {
                        refused(res, "PriceBelowDebt", "settle price below debt");
                        return;
                    }
                } else if self.now < deadline {
                    refused(
                        res,
                        "OnlyPlayerBeforeDeadline",
                        "stranger settle before deadline",
                    );
                    return;
                } else if price < floor {
                    refused(res, "PriceBelowFloor", "stranger settle below floor");
                    return;
                } else if price < debt {
                    refused(res, "PriceDoesNotCoverDebt", "settle below debt");
                    return;
                }
                res.unwrap();
                self.outstanding_principal -= principal;
                self.total_fees_collected += fee;
                if !by_player {
                    self.claim_owed[pidx] += price - debt;
                }
                self.slots[slot].phase = SlotPhase::Settled;
            }
            CoreOp::Forfeit { slot } => {
                let SlotPhase::Drawn {
                    loan_number,
                    principal,
                    window_end,
                    drawn_at,
                    ..
                } = self.slots[slot].phase
                else {
                    return;
                };
                let card = self.slots[slot].card;
                let pidx = self.slots[slot].player_idx;
                let player_pk = self.players[pidx].pubkey();
                let caller = Keypair::from_bytes(&self.stranger.to_bytes()).unwrap();
                let ix = forfeit_ix(
                    &caller.pubkey(),
                    &player_pk,
                    &card,
                    &pk(COLLECTION),
                    &self.w.treasury.pubkey(),
                    loan_number,
                );
                let res = self.w.h.send(&caller, &[], &[ix]);
                let start = forfeit_start(window_end, drawn_at).unwrap();
                if self.now < start {
                    refused(res, "ForfeitNotOpen", "forfeit before grace period");
                } else {
                    res.unwrap();
                    self.outstanding_principal -= principal;
                    self.forfeited_unpaid += principal;
                    self.slots[slot].phase = SlotPhase::Forfeited;
                }
            }
            CoreOp::Claim { player_idx } => {
                let player = Keypair::from_bytes(&self.players[player_idx].to_bytes()).unwrap();
                let claim_addr = claim_token_address(&player.pubkey());
                if self.w.h.svm.get_account(&claim_addr).is_none() {
                    return;
                }
                let ix = claim_ix(&player.pubkey(), &self.player_tokens[player_idx]);
                let res = self.w.h.send(&player, &[], &[ix]);
                if self.claim_owed[player_idx] == 0 {
                    refused(res, "NothingToClaim", "claim with zero balance");
                } else {
                    res.unwrap();
                    self.claim_owed[player_idx] = 0;
                }
            }
            CoreOp::RepayForfeited { amount_usdc } => {
                let amount = amount_usdc * USDC;
                let ix = repay_forfeited_now_ix(&self.w, amount);
                let res = self.w.h.send(&self.w.admin, &[], &[ix]);
                if amount > self.forfeited_unpaid {
                    refused(res, "AboveForfeitedUnpaid", "repay above forfeited_unpaid");
                } else {
                    res.unwrap();
                    self.forfeited_unpaid -= amount;
                }
            }
            CoreOp::FundPool { amount_usdc } => {
                let amount = amount_usdc * USDC;
                let ix = fund_pool_ix(&self.w.admin.pubkey(), &self.w.admin_token, amount);
                self.w.h.send(&self.w.admin, &[], &[ix]).unwrap();
                self.total_funded += amount;
                self.config_funded += amount;
            }
            CoreOp::WithdrawPool { amount_usdc } => {
                let amount = amount_usdc * USDC;
                let pool_bal = self.w.h.token_balance(&pool_token());
                let ix = withdraw_pool_ix(&self.w.admin.pubkey(), &self.w.admin_token, amount);
                let res = self.w.h.send(&self.w.admin, &[], &[ix]);
                if amount > pool_bal {
                    refused(res, "insufficient funds", "withdraw above pool balance");
                } else {
                    res.unwrap();
                    self.total_withdrawn += amount;
                    self.config_funded = self.config_funded.saturating_sub(amount);
                }
            }
            CoreOp::SetPaused { paused } => {
                let ix = set_paused_ix(&self.w.admin.pubkey(), paused);
                self.w.h.send(&self.w.admin, &[], &[ix]).unwrap();
                self.paused = paused;
            }
            CoreOp::WarpTime { delta_secs } => {
                self.now += delta_secs;
                self.w.h.set_time(self.now);
            }
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]

    #[test]
    fn stateful_core_litesvm_invariants(
        fee_bps in prop_oneof![Just(0u16), Just(100), Just(105), 0..=105u16],
        ops in prop::collection::vec(core_op_strategy(), 10..=26),
    ) {
        let mut model = CoreModel::new(fee_bps);
        // Every sequence opens at exactly 95% before exercising other operations.
        for op in [
            CoreOp::Deposit { slot: 0 },
            CoreOp::Draw {
                slot: 0,
                principal_usdc: 19,
                price_usdc: 20,
                window_hours: 72,
            },
        ] {
            model.apply(&op);
            model.check_invariants(0, &op);
        }
        for (step, op) in ops.iter().enumerate() {
            model.apply(op);
            model.check_invariants(step, op);
        }
    }
}

// ================================================================================================
// Part 3: cc_stub Adversarial Short-Pay + Mixed Core & pNFT Shared Cap/Custody Proptest
// ================================================================================================

#[derive(Debug, Clone, Copy)]
enum StubMode {
    Short,
    Long,
    None,
    Debit,
    Exact,
}

impl StubMode {
    fn prefix(self) -> &'static str {
        match self {
            StubMode::Short => "short:",
            StubMode::Long => "long:",
            StubMode::None => "none:",
            StubMode::Debit => "debit:",
            StubMode::Exact => "exact:",
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum PnftExit {
    Reclaim,
    SettleByPlayer,
    SettleByStranger,
    ForfeitAndRepay,
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(16))]

    #[test]
    fn stateful_cc_stub_short_pay_and_pnft_conservation(
        core_principal_usdc in 10u64..=35,
        pnft_principal_usdc in 10u64..=35,
        bad_modes in prop::collection::vec(
            prop_oneof![
                Just(StubMode::Short),
                Just(StubMode::Long),
                Just(StubMode::None),
                Just(StubMode::Debit),
            ],
            1..=3
        ),
        settle_by_player in any::<bool>(),
        pnft_exit in prop_oneof![
            Just(PnftExit::Reclaim),
            Just(PnftExit::SettleByPlayer),
            Just(PnftExit::SettleByStranger),
            Just(PnftExit::ForfeitAndRepay),
        ],
    ) {
        // Shared Config with tight cap = core_principal + pnft_principal.
        let core_principal = core_principal_usdc * USDC;
        let pnft_principal = pnft_principal_usdc * USDC;
        let cap = core_principal + pnft_principal;

        let mut core = setup();
        let ix = update_config_ix(
            &core.w.admin.pubkey(),
            core.w.attestor,
            Limits {
                max_loan: (core_principal.max(pnft_principal) + USDC).min(cap),
                max_outstanding: cap,
                ..default_limits()
            },
        );
        core.w.h.send(&core.w.admin, &[], &[ix]).unwrap();

        // Draw the Core loan first.
        let mut attempt = Attempt::valid(&core).priced(60 * USDC);
        attempt.principal = core_principal;
        run(&mut core, &attempt).unwrap();
        let core_loan = loan(&core.w, &core.card).unwrap();
        let core_fee = fee_for(core_principal, 100);
        prop_assert_eq!(core_loan.fee, core_fee);

        let core_player = Keypair::from_bytes(&core.player.to_bytes()).unwrap();
        let core_card = core.card;
        let core_collection = core.collection;
        let core_token = core.player_token;

        // Add a real pNFT loan on the exact same World/Config/Pool.
        let mut s = pnft_on(core.w, Keypair::new());
        s.w.h.set_token_amount(&s.player_usdc, 200 * USDC);
        s.deposit().unwrap();

        // Over-cap pNFT draw must be refused with AboveTotalCap.
        let mut over = PnftDraw::valid();
        over.principal = pnft_principal + USDC;
        over.price = 60 * USDC;
        assert_refused(s.draw(&over), "AboveTotalCap", "over-cap pNFT draw");

        // Exact-cap pNFT draw succeeds.
        let mut at_cap = PnftDraw::valid();
        at_cap.principal = pnft_principal;
        at_cap.price = 60 * USDC;
        s.draw(&at_cap).unwrap();
        let pnft_loan = s.loan().unwrap();
        let pnft_fee = fee_for(pnft_principal, 100);
        prop_assert_eq!(pnft_loan.fee, pnft_fee);
        prop_assert_eq!(config(&s.w).outstanding_principal, cap);

        // Swap in cc_stub and verify every adversarial short/long/none/debit payout reverts atomically.
        s.w.h.use_stub_cc();
        let mut now = NOW;
        if !settle_by_player {
            now = core_loan.deadline;
            s.w.h.set_time(now);
        }
        let stranger = s.funded(5_000_000_000);
        let mut qid = 500u64;
        let mut total_fees = 0u64;

        for mode in bad_modes {
            qid += 1;
            let pool_before = s.w.h.token_balance(&pool_token());
            let cfg_before = config(&s.w);
            let price = 60 * USDC;
            let expires_at = now + 600;
            let memo = format!("{}{qid}:buyback", mode.prefix());
            let custody = custody_address(&core_card);
            let digest = quote_digest_for(
                &pk(CC_PROGRAM),
                &pk(USDC_MINT),
                &custody,
                &core_card,
                &pk(DESTINATION_OWNER),
                price,
                expires_at,
                qid,
                &memo,
            );
            let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
            let sig: [u8; 64] = s
                .w
                .h
                .quote_signer
                .sign_message(&digest)
                .as_ref()
                .try_into()
                .unwrap();
            let ed_ix =
                Ed25519Spec::standard(s.w.h.quote_signer.pubkey(), sig, digest.to_vec())
                    .instruction();
            let caller = if settle_by_player { &core_player } else { &stranger };
            let ix = settle_ix(
                &SettleAccounts {
                    caller: caller.pubkey(),
                    player: core_player.pubkey(),
                    card: core_card,
                    collection: core_collection,
                    destination: pk(DESTINATION_OWNER),
                    quote_marker: marker,
                    player_destination: settle_by_player.then_some(core_token),
                },
                core_loan.loan_number,
                QuoteArgs {
                    price,
                    expires_at,
                    quote_id: qid,
                    destination_owner: pk(DESTINATION_OWNER),
                    memo,
                },
            );
            let res = s
                .w
                .h
                .send(caller, &[], &[compute_budget_ix(400_000), ed_ix, ix]);
            refused(res, "PayoutMismatch", "cc_stub adversarial payout");
            // Zero state or balance drift on rollback.
            prop_assert_eq!(s.w.h.token_balance(&pool_token()), pool_before);
            prop_assert_eq!(config(&s.w).outstanding_principal, cfg_before.outstanding_principal);
            prop_assert_eq!(s.w.h.card_owner_of(&core_card), custody);
            prop_assert!(loan(&s.w, &core_card).is_some());
        }

        // Now settle the Core loan with `exact:` via cc_stub and verify conservation.
        qid += 1;
        let price = 60 * USDC;
        let expires_at = now + 600;
        let memo = format!("{}{qid}:buyback", StubMode::Exact.prefix());
        let custody = custody_address(&core_card);
        let digest = quote_digest_for(
            &pk(CC_PROGRAM),
            &pk(USDC_MINT),
            &custody,
            &core_card,
            &pk(DESTINATION_OWNER),
            price,
            expires_at,
            qid,
            &memo,
        );
        let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
        let sig: [u8; 64] = s
            .w
            .h
            .quote_signer
            .sign_message(&digest)
            .as_ref()
            .try_into()
            .unwrap();
        let ed_ix =
            Ed25519Spec::standard(s.w.h.quote_signer.pubkey(), sig, digest.to_vec()).instruction();
        let caller = if settle_by_player { &core_player } else { &stranger };
        let ix = settle_ix(
            &SettleAccounts {
                caller: caller.pubkey(),
                player: core_player.pubkey(),
                card: core_card,
                collection: core_collection,
                destination: pk(DESTINATION_OWNER),
                quote_marker: marker,
                player_destination: settle_by_player.then_some(core_token),
            },
            core_loan.loan_number,
            QuoteArgs {
                price,
                expires_at,
                quote_id: qid,
                destination_owner: pk(DESTINATION_OWNER),
                memo,
            },
        );
        s.w.h
            .send(caller, &[], &[compute_budget_ix(400_000), ed_ix, ix])
            .unwrap();
        total_fees += core_fee;
        prop_assert!(loan(&s.w, &core_card).is_none());
        prop_assert_eq!(s.w.h.card_owner_of(&core_card), pk(DESTINATION_OWNER));

        // Now exit the pNFT loan via the chosen path and verify zero trapped custody + exact pool balance.
        match pnft_exit {
            PnftExit::Reclaim => {
                let player = s.player_key();
                s.reclaim(&player, pnft_loan.loan_number).unwrap();
                total_fees += pnft_fee;
                prop_assert_eq!(s.w.h.token_balance(&s.k.player_token), 1);
            }
            PnftExit::SettleByPlayer => {
                let sale = s.sale_by_player(60 * USDC);
                s.settle(&sale).unwrap();
                total_fees += pnft_fee;
                prop_assert_eq!(
                    s.w.h.token_balance(&ata(&pk(DESTINATION_OWNER), &s.k.mint)),
                    1
                );
            }
            PnftExit::SettleByStranger => {
                let sale = s.sale_by_stranger(60 * USDC);
                s.settle(&sale).unwrap();
                total_fees += pnft_fee;
                prop_assert_eq!(
                    s.w.h.token_balance(&ata(&pk(DESTINATION_OWNER), &s.k.mint)),
                    1
                );
                let claim_bal = s.w.h.token_balance(&claim_token_address(&s.player.pubkey()));
                prop_assert_eq!(claim_bal, 60 * USDC - (pnft_principal + pnft_fee));
            }
            PnftExit::ForfeitAndRepay => {
                let open = s.opening();
                s.w.h.set_time(open);
                s.forfeit(&stranger, pnft_loan.loan_number).unwrap();
                prop_assert_eq!(config(&s.w).forfeited_unpaid, pnft_principal);
                prop_assert_eq!(
                    s.w.h.token_balance(&ata(&s.w.treasury.pubkey(), &s.k.mint)),
                    1
                );
                let ix = repay_forfeited_now_ix(&s.w, pnft_principal);
                s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
                prop_assert_eq!(config(&s.w).forfeited_unpaid, 0);
            }
        }

        // Final invariants: zero open principal, zero forfeited unpaid, zero custody token left, exact pool balance.
        let final_cfg = config(&s.w);
        prop_assert_eq!(final_cfg.outstanding_principal, 0);
        prop_assert_eq!(final_cfg.forfeited_unpaid, 0);
        prop_assert!(s.loan().is_none());
        prop_assert_eq!(s.w.h.token_balance_or_zero(&s.k.custody_token), 0);
        prop_assert_eq!(s.w.h.token_balance(&pool_token()), 300 * USDC + total_fees);
    }
}
