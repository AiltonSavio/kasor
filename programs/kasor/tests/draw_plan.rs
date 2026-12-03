//! `engine::plan_draw_at` against the shared cases the SDK's `planDraw` also runs (ADR 0008). No VM.
mod cases;

use anchor_lang::prelude::Pubkey;
use kasor::engine::{plan_draw_at, DrawRequest};
use kasor::quote::QuoteArgs;
use kasor::state::{Config, Limits};
use serde_json::Value;

fn config(g: &Value) -> Config {
    Config {
        version: 3,
        bump: 0,
        pool_bump: 0,
        paused: false,
        admin: Pubkey::default(),
        attestor: Pubkey::default(),
        usdc_mint: Pubkey::default(),
        cc_program: Pubkey::default(),
        cc_policy: Pubkey::default(),
        limits: Limits {
            max_draw_bps: cases::int(g, "limits.maxDrawBps"),
            fee_bps: cases::int(g, "limits.feeBps"),
            min_draw: cases::int(g, "limits.minDraw"),
            max_loan: cases::int(g, "limits.maxLoan"),
            max_outstanding: cases::int(g, "limits.maxOutstanding"),
            window_buffer_secs: cases::int(g, "limits.windowBufferSecs"),
            min_time_left_secs: cases::int(g, "limits.minTimeLeftSecs"),
            max_window_secs: cases::int(g, "limits.maxWindowSecs"),
            longest_loan_secs: cases::opt_int(g, "limits.longestLoanSecs"),
        },
        outstanding_principal: cases::int(g, "totals.outstandingPrincipal"),
        funded: 0,
        next_loan_number: 0,
        treasury: Pubkey::default(),
        forfeited_unpaid: cases::int(g, "totals.forfeitedUnpaid"),
    }
}

fn request(g: &Value) -> DrawRequest {
    DrawRequest {
        expected_loan_number: 0,
        terms_version: 0,
        max_fee: cases::int(g, "request.maxFee"),
        min_deadline: cases::int(g, "request.minDeadline"),
        principal: cases::int(g, "request.principal"),
        window_end: cases::int(g, "request.windowEnd"),
    }
}

fn quote(g: &Value) -> QuoteArgs {
    QuoteArgs {
        price: cases::int(g, "quote.price"),
        expires_at: cases::int(g, "quote.expiresAt"),
        quote_id: 0,
        destination_owner: Pubkey::default(),
        memo: String::new(),
    }
}

#[test]
fn plan_draw_at_gives_every_shared_case_its_expected_fee_and_deadline_or_error() {
    let all = cases::read("draw_plan");
    assert!(!all.is_empty());
    for case in all {
        let g = &case.given;
        let got = plan_draw_at(&config(g), &request(g), &quote(g), cases::int(g, "now"));
        match case.expect["error"].as_str() {
            Some(expected) => {
                let error = got
                    .err()
                    .unwrap_or_else(|| panic!("{}: planned", case.name));
                assert_eq!(cases::error_name(&error), expected, "{}", case.name);
            }
            None => {
                let plan = got.unwrap_or_else(|e| panic!("{}: {e}", case.name));
                assert_eq!(
                    (plan.fee, plan.deadline),
                    (
                        cases::int(&case.expect, "fee"),
                        cases::int(&case.expect, "deadline")
                    ),
                    "{}",
                    case.name
                );
            }
        }
    }
}
