mod common;

use card_margin::state::LoanState;
use common::*;
use solana_sdk::signature::{Keypair, Signer};

fn player_key(s: &Setup) -> Keypair {
    Keypair::from_bytes(&s.player.to_bytes()).unwrap()
}

fn reclaim(s: &mut Setup) -> Result<Vec<String>, String> {
    let player = player_key(s);
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
    s.w.h.send_logs(&player, &[], &[ix])
}

fn expect_refused(s: &mut Setup, result: Result<Vec<String>, String>, reason: &str) {
    let error = result.expect_err(reason);
    assert!(error.contains(reason), "expected {reason}, got\n{error}");
    assert_eq!(loan(&s.w, &s.card).unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.card_owner(), s.custody);
    assert_eq!(config(&s.w).outstanding_principal, 30 * USDC);
}

#[test]
fn paying_the_debt_returns_the_same_card_and_closes_the_loan() {
    let mut s = drawn();
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let pool_before = s.w.h.token_balance(&pool_token());
    let rent =
        s.w.h
            .svm
            .get_account(&loan_address(&s.card))
            .unwrap()
            .lamports;
    let lamports_before = s.w.h.svm.get_account(&s.player.pubkey()).unwrap().lamports;
    let logs = reclaim(&mut s).unwrap();

    assert_eq!(s.w.h.card_owner(), s.player.pubkey());
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool_before + DEBT,
        "principal plus fee"
    );
    assert_eq!(s.w.h.token_balance(&s.player_token), 0);
    assert_eq!(
        config(&s.w).outstanding_principal,
        0,
        "fallen by the principal"
    );
    assert!(loan(&s.w, &s.card).is_none(), "the Loan is closed");
    let lamports_after = s.w.h.svm.get_account(&s.player.pubkey()).unwrap().lamports;
    assert_eq!(lamports_after, lamports_before + rent - 5_000);

    let event = event_data(&logs, "Reclaimed").expect("a Reclaimed event");
    assert_eq!(
        u64::from_le_bytes(event[0..8].try_into().unwrap()),
        1,
        "loan number"
    );
    assert_eq!(&event[8..40], s.card.as_ref());
    assert_eq!(&event[40..72], s.player.pubkey().as_ref());
    assert_eq!(
        u64::from_le_bytes(event[72..80].try_into().unwrap()),
        DEBT,
        "paid"
    );
}

#[test]
fn a_payment_short_of_the_debt_is_refused_and_nothing_changes() {
    let mut s = drawn();
    s.w.h.set_token_amount(&s.player_token, DEBT - 1);
    let result = reclaim(&mut s);
    expect_refused(&mut s, result, "insufficient funds");
    assert_eq!(s.w.h.token_balance(&s.player_token), DEBT - 1);
}

#[test]
fn only_the_loans_player_can_reclaim() {
    let mut s = drawn();
    let stranger = Keypair::new();
    s.w.h.fund(&stranger.pubkey(), 1_000_000_000);
    let token = player_token_for(&mut s.w, &stranger.pubkey());
    s.w.h.set_token_amount(&token, DEBT);
    let ix = reclaim_paid_ix(&stranger.pubkey(), &s.card, &s.collection, 1, &token);
    let result = s.w.h.send_logs(&stranger, &[], &[ix]);
    expect_refused(&mut s, result, "NotLoanPlayer");
}

#[test]
fn a_reclaim_works_after_the_deadline_and_after_the_buyback_window_ended() {
    let mut s = drawn();
    let l = loan(&s.w, &s.card).unwrap();
    s.w.h.set_token_amount(&s.player_token, DEBT);
    s.w.h.set_time(l.window_end + 1);
    assert!(l.deadline < l.window_end);
    reclaim(&mut s).unwrap();
    assert_eq!(s.w.h.card_owner(), s.player.pubkey());
}

#[test]
fn a_reclaim_is_not_blocked_by_a_pause() {
    let mut s = drawn();
    let ix = set_paused_ix(&s.w.admin.pubkey(), true);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    s.w.h.set_token_amount(&s.player_token, DEBT);
    reclaim(&mut s).unwrap();
    assert_eq!(s.w.h.card_owner(), s.player.pubkey());
}

#[test]
fn a_payment_to_another_pool_account_or_from_another_players_account_is_refused() {
    let mut s = drawn();
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let player = player_key(&s);

    let mut ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
    let elsewhere = anchor_lang::prelude::Pubkey::new_unique();
    set_token_account(
        &mut s.w.h.svm,
        &elsewhere,
        &pk(USDC_MINT),
        &player.pubkey(),
        0,
    );
    ix.accounts[8].pubkey = elsewhere;
    let result = s.w.h.send_logs(&player, &[], &[ix]);
    expect_refused(&mut s, result, "WrongPoolToken");

    let other = Keypair::new();
    let their_token = player_token_for(&mut s.w, &other.pubkey());
    s.w.h.set_token_amount(&their_token, DEBT);
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &their_token);
    let result = s.w.h.send_logs(&player, &[], &[ix]);
    expect_refused(&mut s, result, "WrongPlayerToken");
}

#[test]
fn a_drawn_loan_needs_the_repayment_accounts() {
    let mut s = drawn();
    let player = player_key(&s);
    let ix = reclaim_ix(&player.pubkey(), &s.card, &s.collection, 1);
    let result = s.w.h.send_logs(&player, &[], &[ix]);
    expect_refused(&mut s, result, "RepaymentAccountsMissing");
}

#[test]
fn a_loan_with_no_debt_is_still_reclaimed_without_a_usdc_account() {
    let mut s = setup();
    let player = player_key(&s);
    let ix = reclaim_ix(&player.pubkey(), &s.card, &s.collection, 1);
    s.w.h.send(&player, &[], &[ix]).unwrap();
    assert_eq!(s.w.h.card_owner(), s.player.pubkey());
}

#[test]
fn a_reclaim_for_another_loan_number_is_refused_before_any_payment() {
    let mut s = drawn();
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let player = player_key(&s);
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 2, &s.player_token);
    let result = s.w.h.send_logs(&player, &[], &[ix]);
    expect_refused(&mut s, result, "LoanNumberMismatch");
    assert_eq!(s.w.h.token_balance(&s.player_token), DEBT);
}

/// Audit finding 3: Ana signs a Reclaim for Loan 1; another transaction closes that Loan; she deposits the Card again and
/// draws Loan 2. The first Reclaim, still valid, used to repay Loan 2.
#[test]
fn a_reclaim_signed_for_one_loan_cannot_repay_a_later_loan_on_the_same_card() {
    let mut s = drawn();
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let player = player_key(&s);
    let signed_for_loan_1 =
        reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
    reclaim(&mut s).unwrap();
    assert!(loan(&s.w, &s.card).is_none());

    let ix = deposit_card_ix(&player.pubkey(), &s.card, &s.collection);
    s.w.h.send(&player, &[], &[ix]).unwrap();
    let attempt = Attempt::valid(&s);
    let mut attempt = attempt.priced(80 * USDC);
    attempt.principal = 40 * USDC;
    attempt.quote.quote_id = 50;
    attempt.signed.quote.quote_id = 50;
    run(&mut s, &attempt).unwrap();
    assert_eq!(loan(&s.w, &s.card).unwrap().loan_number, 2);

    s.w.h.set_token_amount(&s.player_token, 100 * USDC);
    let error =
        s.w.h
            .send(&player, &[], &[signed_for_loan_1])
            .expect_err("the stale Reclaim");
    assert!(error.contains("LoanNumberMismatch"), "{error}");
    assert_eq!(loan(&s.w, &s.card).unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.card_owner(), s.custody);
    assert_eq!(s.w.h.token_balance(&s.player_token), 100 * USDC);
}

/// Baseline for the refactor of ticket 34: the compute units of both Reclaims, printed (run with `--nocapture`).
#[test]
fn compute_units_of_a_reclaim() {
    let mut s = setup_with_player(fixed_player());
    let player = player_key(&s);
    let ix = reclaim_ix(&player.pubkey(), &s.card, &s.collection, 1);
    let logs = s.w.h.send_logs(&player, &[], &[ix]).unwrap();
    println!("CU reclaim of a Loan never drawn: {}", program_cu(&logs));

    let mut s = drawn_with_player(fixed_player());
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let logs = reclaim(&mut s).unwrap();
    println!("CU reclaim of a drawn Loan: {}", program_cu(&logs));
}

/// Characterisation (ticket 34, step 0): which error comes back when a request has two faults at once. These pin today's
/// order of checks so a refactor can be shown to keep it. `first` must appear and `second` must not.
fn only_the_first_error(error: &str, first: &str, second: &str) {
    assert!(error.contains(first), "expected {first}, got\n{error}");
    assert!(
        !error.contains(second),
        "{second} must come after {first}, got\n{error}"
    );
}

#[test]
fn order_reclaim_checks_the_loans_version_before_the_loan_number() {
    let mut s = drawn();
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 9);
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let player = player_key(&s);
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 2, &s.player_token);
    let error = s.w.h.send(&player, &[], &[ix]).expect_err("two faults");
    only_the_first_error(&error, "UnknownLoanVersion", "LoanNumberMismatch");
}

#[test]
fn order_reclaim_checks_the_loan_number_before_the_repayment_accounts() {
    let mut s = drawn();
    let player = player_key(&s);
    let ix = reclaim_ix(&player.pubkey(), &s.card, &s.collection, 2);
    let error = s.w.h.send(&player, &[], &[ix]).expect_err("two faults");
    only_the_first_error(&error, "LoanNumberMismatch", "RepaymentAccountsMissing");
}

/// Core Reclaim refuses a Loan of another standard, drawn here, and leaves the Card, the Loan and the totals alone.
#[test]
fn a_loan_of_another_standard_is_not_reclaimed_by_the_core_instruction() {
    for standard in [1u8, 2, 255] {
        let mut s = drawn();
        s.w.h.set_token_amount(&s.player_token, DEBT);
        s.w.h.patch(&loan_address(&s.card), |d| d[12] = standard);
        let result = reclaim(&mut s);
        expect_refused(&mut s, result, "WrongCardStandard");
        assert_eq!(s.w.h.token_balance(&s.player_token), DEBT);
        s.w.h.patch(&loan_address(&s.card), |d| d[12] = 0);
        reclaim(&mut s).expect("a Core Loan is reclaimed");
    }
}
