mod common;

use anchor_lang::AccountSerialize;
use card_margin::state::LoanState;
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

const WEEK: i64 = 604_800;
const HOUR_SECS: i64 = 3_600;
const DAY: i64 = 86_400;
/// The fee the harness charges the caller for one signature.
const FEE: u64 = 5_000;

/// A drawn Loan, a stranger who can call `forfeit`, and the Treasury the Config names.
struct Fx {
    s: Setup,
    caller: Keypair,
    treasury: Keypair,
}

fn fx() -> Fx {
    fx_from(drawn())
}

fn fx_from(mut s: Setup) -> Fx {
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = Keypair::from_bytes(&s.w.treasury.to_bytes()).unwrap();
    Fx {
        s,
        caller,
        treasury,
    }
}

fn opening(s: &Setup) -> i64 {
    let l = loan(&s.w, &s.card).unwrap();
    l.window_end.max(l.drawn_at + 259_200) + WEEK
}

fn open_at(f: &mut Fx, offset: i64) {
    let at = opening(&f.s) + offset;
    f.s.w.h.set_time(at);
}

fn forfeit_as(f: &mut Fx, caller: &Keypair, loan_number: u64) -> Result<Vec<String>, String> {
    let ix = forfeit_ix(
        &caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &f.treasury.pubkey(),
        loan_number,
    );
    let caller = Keypair::from_bytes(&caller.to_bytes()).unwrap();
    f.s.w.h.send_logs(&caller, &[], &[ix])
}

fn forfeit(f: &mut Fx, loan_number: u64) -> Result<Vec<String>, String> {
    let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
    forfeit_as(f, &caller, loan_number)
}

fn claim_balance(s: &Setup) -> u64 {
    s.w.h
        .token_balance_or_zero(&claim_token_address(&s.player.pubkey()))
}

type Snapshot = (Vec<u8>, u64, u64, Pubkey, bool, u64);

fn snapshot(f: &Fx) -> Snapshot {
    (
        config_bytes(&f.s.w),
        f.s.w.h.token_balance(&pool_token()),
        claim_balance(&f.s),
        f.s.w.h.card_owner_of(&f.s.card),
        loan(&f.s.w, &f.s.card).is_some_and(|l| l.state == LoanState::Drawn),
        f.s.w
            .h
            .token_balance_or_zero(&custody_token_address(&f.s.card)),
    )
}

fn refused(f: &mut Fx, loan_number: u64, reason: &str) {
    let before = snapshot(f);
    let error = forfeit(f, loan_number).expect_err(reason);
    assert!(error.contains(reason), "expected {reason}, got\n{error}");
    assert_eq!(snapshot(f), before, "{reason}: nothing changed");
}

fn u64_at(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}

fn lamports(s: &Setup, key: &Pubkey) -> u64 {
    s.w.h.svm.get_account(key).map_or(0, |a| a.lamports)
}

fn receipt(f: &mut Fx, amount: u64) -> Pubkey {
    let token = custody_token_address(&f.s.card);
    set_token_account(
        &mut f.s.w.h.svm,
        &token,
        &pk(USDC_MINT),
        &custody_address(&f.s.card),
        amount,
    );
    token
}

fn is_closed(s: &Setup, key: &Pubkey) -> bool {
    s.w.h
        .svm
        .get_account(key)
        .is_none_or(|a| a.data.is_empty() && a.lamports == 0)
}

// ---------------------------------------------------------------- when it opens

/// Times are written out, not derived from the Loan: a Loan drawn at `NOW`.
#[test]
fn forfeit_is_refused_one_second_before_the_opening_time_and_allowed_at_it() {
    for (window_end, opening_at) in [
        (NOW + 72 * HOUR_SECS, NOW + 10 * DAY),
        (NOW + 6 * HOUR_SECS, NOW + 10 * DAY),
        (NOW + 100 * HOUR_SECS, NOW + 100 * HOUR_SECS + WEEK),
    ] {
        let mut s = setup();
        let ix = update_config_ix(
            &s.w.admin.pubkey(),
            s.w.attestor,
            card_margin::state::Limits {
                max_window_secs: 31 * DAY,
                ..default_limits()
            },
        );
        s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
        let mut a = Attempt::valid(&s);
        a.window_end = window_end;
        run(&mut s, &a).unwrap();
        let mut f = fx_from(s);
        f.s.w.h.set_time(opening_at - 1);
        refused(&mut f, 1, "ForfeitNotOpen");
        f.s.w.h.set_time(opening_at);
        forfeit(&mut f, 1).unwrap_or_else(|e| panic!("window end {window_end}: {e}"));
        assert!(loan(&f.s.w, &f.s.card).is_none());
    }
}

#[test]
fn an_opening_time_that_does_not_fit_a_clock_is_never_reached() {
    let mut f = fx();
    let mut l = loan(&f.s.w, &f.s.card).unwrap();
    l.window_end = i64::MAX;
    f.s.w.h.patch(&loan_address(&f.s.card), |d| {
        l.try_serialize(&mut &mut d[..]).unwrap()
    });
    f.s.w.h.set_time(i64::MAX);
    refused(&mut f, 1, "ForfeitNotOpen");
}

#[test]
fn a_loan_never_drawn_a_version_1_loan_and_an_unknown_version_cannot_be_forfeited() {
    let mut f = fx_from(setup());
    f.s.w.h.set_time(NOW + 100 * DAY);
    refused(&mut f, 1, "LoanNotDrawn");

    for (version, reason) in [
        (1u8, "ForfeitNeedsVersion3"),
        (0, "UnknownLoanVersion"),
        (2, "UnknownLoanVersion"),
        (4, "UnknownLoanVersion"),
    ] {
        let mut f = fx();
        open_at(&mut f, 0);
        f.s.w.h.patch(&loan_address(&f.s.card), |d| d[8] = version);
        refused(&mut f, 1, reason);
    }
}

#[test]
fn a_wrong_loan_number_is_refused() {
    let mut f = fx();
    open_at(&mut f, 0);
    refused(&mut f, 2, "LoanNumberMismatch");
    refused(&mut f, 0, "LoanNumberMismatch");
    forfeit(&mut f, 1).unwrap();
}

// ---------------------------------------------------------------- what it does

/// A Drawn version 3 Loan next to a Config with no Treasury (written straight into the account, since `draw` would
/// refuse): `forfeit` must not send the Card to the all-zero address.
#[test]
fn a_forfeiture_is_refused_while_the_treasury_is_unset() {
    let mut f = fx();
    set_config(&mut f.s.w, |c| c.treasury = Pubkey::default());
    open_at(&mut f, 0);
    let ix = forfeit_ix(
        &f.caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &Pubkey::default(),
        1,
    );
    let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
    let before = snapshot(&f);
    let error = f.s.w.h.send(&caller, &[], &[ix]).expect_err("no Treasury");
    assert!(error.contains("TreasuryNotSet"), "{error}");
    assert_eq!(snapshot(&f), before);
    assert_eq!(f.s.w.h.card_owner_of(&f.s.card), f.s.custody);
}

#[test]
fn a_forfeiture_gives_the_card_to_the_treasury_moves_the_totals_and_closes_the_loan() {
    let mut f = fx();
    open_at(&mut f, 3 * DAY);
    let l = loan(&f.s.w, &f.s.card).unwrap();
    let (pool, claim) = (f.s.w.h.token_balance(&pool_token()), claim_balance(&f.s));
    let config_before = config(&f.s.w);
    assert_eq!(config_before.outstanding_principal, l.principal);
    assert_eq!(config_before.forfeited_unpaid, 0);
    let player_lamports = lamports(&f.s, &f.s.player.pubkey());
    let rent = lamports(&f.s, &loan_address(&f.s.card));
    let logs = forfeit(&mut f, 1).unwrap();
    for line in logs
        .iter()
        .filter(|l| l.contains("DApmD") && l.contains("consumed"))
    {
        println!("CU forfeit: {line}");
    }

    assert_eq!(
        f.s.w.h.card_owner(),
        f.treasury.pubkey(),
        "the Treasury holds the Card"
    );
    assert_eq!(
        f.s.w.h.token_balance(&pool_token()),
        pool,
        "no USDC moved to the Pool"
    );
    assert_eq!(
        claim_balance(&f.s),
        claim,
        "nothing went to the Claim account"
    );
    assert!(loan(&f.s.w, &f.s.card).is_none(), "the Loan is closed");
    let after = config(&f.s.w);
    assert_eq!(
        after.outstanding_principal, 0,
        "the open total fell by the principal"
    );
    assert_eq!(
        after.forfeited_unpaid, l.principal,
        "the forfeited total rose by it"
    );
    assert_eq!(after.funded, config_before.funded, "funded is unchanged");
    assert_eq!(
        lamports(&f.s, &f.s.player.pubkey()),
        player_lamports + rent,
        "the Loan's rent goes to the Player"
    );
    let e = event_data(&logs, "Forfeited").expect("a Forfeited event");
    assert_eq!(u64_at(&e, 0), 1);
    assert_eq!(&e[8..40], f.s.card.as_ref());
    assert_eq!(&e[40..72], f.s.player.pubkey().as_ref());
    assert_eq!(&e[72..104], f.caller.pubkey().as_ref());
    assert_eq!(&e[104..136], f.treasury.pubkey().as_ref());
    assert_eq!(u64_at(&e, 136), l.principal);
    assert_eq!(u64_at(&e, 144), l.fee);
    assert_eq!(u64_at(&e, 152), 0, "no receipt balance");
    assert_eq!(u64_at(&e, 160), 0, "nothing swept");
}

#[test]
fn the_card_arrives_at_the_treasury_whoever_calls() {
    type Pick = (&'static str, fn(&Fx) -> Keypair);
    let callers: [Pick; 3] = [
        ("a stranger", |f| {
            Keypair::from_bytes(&f.caller.to_bytes()).unwrap()
        }),
        ("the Player", |f| {
            Keypair::from_bytes(&f.s.player.to_bytes()).unwrap()
        }),
        ("the Treasury", |f| {
            Keypair::from_bytes(&f.treasury.to_bytes()).unwrap()
        }),
    ];
    for (who, pick) in callers {
        let mut f = fx();
        open_at(&mut f, 0);
        let caller = pick(&f);
        forfeit_as(&mut f, &caller, 1).unwrap_or_else(|e| panic!("{who}: {e}"));
        assert_eq!(f.s.w.h.card_owner(), f.treasury.pubkey(), "{who} called");
    }
}

#[test]
fn only_the_treasury_named_in_the_config_can_receive_the_card() {
    let mut f = fx();
    open_at(&mut f, 0);
    let other = Pubkey::new_unique();
    let mut ix = forfeit_ix(
        &f.caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &other,
        1,
    );
    assert_eq!(ix.accounts[7].pubkey, other);
    ix.accounts[7].pubkey = other;
    let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
    let before = snapshot(&f);
    let error =
        f.s.w
            .h
            .send(&caller, &[], &[ix])
            .expect_err("another recipient");
    assert!(error.contains("WrongTreasury"), "{error}");
    assert_eq!(snapshot(&f), before);

    let mut ix = forfeit_ix(
        &f.caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &caller.pubkey(),
        1,
    );
    ix.accounts[7].pubkey = caller.pubkey();
    let error =
        f.s.w
            .h
            .send(&caller, &[], &[ix])
            .expect_err("the caller as recipient");
    assert!(error.contains("WrongTreasury"), "{error}");
    assert_eq!(f.s.w.h.card_owner_of(&f.s.card), f.s.custody);
}

#[test]
fn the_claim_and_receipt_accounts_must_be_the_canonical_ones() {
    let stranger = Pubkey::new_unique();
    for (index, reason) in [(8usize, "WrongClaimToken"), (9, "WrongCustodyToken")] {
        let mut f = fx();
        open_at(&mut f, 0);
        let authority = match index {
            8 => claim_authority_address(&f.s.player.pubkey()),
            _ => custody_address(&f.s.card),
        };
        set_token_account(&mut f.s.w.h.svm, &stranger, &pk(USDC_MINT), &authority, 0);
        let mut ix = forfeit_ix(
            &f.caller.pubkey(),
            &f.s.player.pubkey(),
            &f.s.card,
            &f.s.collection,
            &f.treasury.pubkey(),
            1,
        );
        ix.accounts[index].pubkey = stranger;
        let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
        let before = snapshot(&f);
        let error = f.s.w.h.send(&caller, &[], &[ix]).expect_err(reason);
        assert!(error.contains(reason), "{reason}: {error}");
        assert_eq!(snapshot(&f), before);
    }
}

#[test]
fn a_forfeiture_is_not_blocked_by_a_pause() {
    let mut f = fx();
    let ix = set_paused_ix(&f.s.w.admin.pubkey(), true);
    f.s.w.h.send(&f.s.w.admin, &[], &[ix]).unwrap();
    open_at(&mut f, 0);
    forfeit(&mut f, 1).unwrap();
}

#[test]
fn a_frozen_card_fails_the_forfeiture_and_leaves_the_loan_and_the_players_rights_alone() {
    let mut f = fx();
    open_at(&mut f, 0);
    let freeze_at = 179 + 1;
    f.s.w.h.patch(&f.s.card, |d| d[freeze_at] = 1);
    let before = snapshot(&f);
    let error = forfeit(&mut f, 1).expect_err("frozen Card");
    assert!(
        error.contains(CORE_PROGRAM) && error.contains("failed"),
        "{error}"
    );
    assert_eq!(snapshot(&f), before);
    assert_eq!(loan(&f.s.w, &f.s.card).unwrap().state, LoanState::Drawn);

    f.s.w.h.patch(&f.s.card, |d| d[freeze_at] = 0);
    let player = Keypair::from_bytes(&f.s.player.to_bytes()).unwrap();
    f.s.w.h.set_token_amount(&f.s.player_token, DEBT);
    let ix = reclaim_paid_ix(
        &player.pubkey(),
        &f.s.card,
        &f.s.collection,
        1,
        &f.s.player_token,
    );
    f.s.w
        .h
        .send(&player, &[], &[ix])
        .expect("the Player can still Reclaim");
}

/// A Loan of a version that is not on the list has no Reclaim either: version 2 was the Default Sale's and is retired.
#[test]
fn a_loan_of_a_retired_or_unknown_version_cannot_be_reclaimed_or_forfeited() {
    for version in [0u8, 2, 4, 255] {
        let mut f = fx();
        open_at(&mut f, 0);
        f.s.w.h.patch(&loan_address(&f.s.card), |d| d[8] = version);
        f.s.w.h.set_token_amount(&f.s.player_token, DEBT);
        let player = Keypair::from_bytes(&f.s.player.to_bytes()).unwrap();
        let ix = reclaim_paid_ix(
            &player.pubkey(),
            &f.s.card,
            &f.s.collection,
            1,
            &f.s.player_token,
        );
        let error = f.s.w.h.send(&player, &[], &[ix]).expect_err("Reclaim");
        assert!(
            error.contains("UnknownLoanVersion"),
            "version {version}: {error}"
        );
        refused(&mut f, 1, "UnknownLoanVersion");
    }
}

// ---------------------------------------------------------------- the exits, in both orders

#[test]
fn a_reclaim_that_lands_first_keeps_the_card_with_the_player_and_forfeit_then_finds_no_loan() {
    for offset in [-1, 0, 3 * DAY] {
        let mut f = fx();
        let later = opening(&f.s) + 3 * DAY;
        open_at(&mut f, offset);
        let player = Keypair::from_bytes(&f.s.player.to_bytes()).unwrap();
        f.s.w.h.set_token_amount(&f.s.player_token, DEBT);
        let ix = reclaim_paid_ix(
            &player.pubkey(),
            &f.s.card,
            &f.s.collection,
            1,
            &f.s.player_token,
        );
        f.s.w
            .h
            .send(&player, &[], &[ix])
            .unwrap_or_else(|e| panic!("at {offset}: {e}"));
        assert_eq!(f.s.w.h.card_owner(), player.pubkey());
        f.s.w.h.set_time(later);
        let error = forfeit(&mut f, 1).expect_err("forfeit after Reclaim");
        assert!(
            error.contains("AccountNotInitialized"),
            "at {offset}: {error}"
        );
        assert_eq!(f.s.w.h.card_owner(), player.pubkey());
        assert_eq!(config(&f.s.w).forfeited_unpaid, 0);
    }
}

#[test]
fn after_a_forfeiture_reclaim_finds_no_loan_and_the_card_stays_with_the_treasury() {
    let mut f = fx();
    open_at(&mut f, 0);
    forfeit(&mut f, 1).unwrap();
    let player = Keypair::from_bytes(&f.s.player.to_bytes()).unwrap();
    f.s.w.h.set_token_amount(&f.s.player_token, DEBT);
    let ix = reclaim_paid_ix(
        &player.pubkey(),
        &f.s.card,
        &f.s.collection,
        1,
        &f.s.player_token,
    );
    let error =
        f.s.w
            .h
            .send(&player, &[], &[ix])
            .expect_err("Reclaim after forfeit");
    assert!(error.contains("AccountNotInitialized"), "{error}");
    assert_eq!(f.s.w.h.card_owner(), f.treasury.pubkey());
}

/// The Card is forfeited, then the Treasury sends it to a second Player, who borrows against it again.
fn second_loan_on_the_forfeited_card(f: &mut Fx, quote_id: u64) {
    let second = Keypair::new();
    f.s.w.h.fund(&second.pubkey(), 2_000_000_000);
    let treasury = Keypair::from_bytes(&f.treasury.to_bytes()).unwrap();
    let ix = core_transfer(
        &f.s.card,
        &treasury.pubkey(),
        &treasury.pubkey(),
        &second.pubkey(),
    );
    f.s.w.h.send(&treasury, &[], &[ix]).unwrap();
    f.s.player_token = player_token_for(&mut f.s.w, &second.pubkey());
    f.s.player = second;
    let player = Keypair::from_bytes(&f.s.player.to_bytes()).unwrap();
    let ix = deposit_card_ix(&player.pubkey(), &f.s.card, &f.s.collection);
    f.s.w.h.send(&player, &[], &[ix]).unwrap();
    let now =
        f.s.w
            .h
            .svm
            .get_sysvar::<solana_sdk::clock::Clock>()
            .unix_timestamp;
    let mut attempt = Attempt::valid(&f.s);
    attempt.window_end = now + 72 * HOUR_SECS;
    attempt.quote.expires_at = now + 600;
    attempt.signed.quote.expires_at = now + 600;
    attempt.quote.quote_id = quote_id;
    attempt.signed.quote.quote_id = quote_id;
    run(&mut f.s, &attempt).unwrap();
}

#[test]
fn a_forfeited_card_the_treasury_lends_on_again_never_shares_money_with_the_first_player() {
    let mut f = fx();
    open_at(&mut f, 0);
    receipt(&mut f, 7);
    let first_claim = claim_token_address(&f.s.player.pubkey());
    forfeit(&mut f, 1).unwrap();
    let first_balance = f.s.w.h.token_balance(&first_claim);
    assert_eq!(
        first_balance, 7,
        "the receipt balance went to the first Player"
    );

    second_loan_on_the_forfeited_card(&mut f, 77);
    assert_eq!(loan(&f.s.w, &f.s.card).unwrap().loan_number, 2);
    let second_claim = claim_token_address(&f.s.player.pubkey());
    assert_ne!(first_claim, second_claim);
    assert_eq!(f.s.w.h.token_balance_or_zero(&second_claim), 0);
    open_at(&mut f, 0);
    forfeit(&mut f, 2).unwrap();
    assert_eq!(
        f.s.w.h.token_balance_or_zero(&second_claim),
        0,
        "nothing for the second Player"
    );
    assert_eq!(f.s.w.h.token_balance(&first_claim), first_balance);
    assert_eq!(config(&f.s.w).forfeited_unpaid, 2 * 30 * USDC);
    assert_eq!(f.s.w.h.card_owner(), f.treasury.pubkey());
}

/// A forfeit signed for Loan 1 must not forfeit Loan 2 of the same Card: the signed bytes are sent after Loan 2 opens.
#[test]
fn a_forfeit_signed_for_one_loan_is_refused_after_the_card_is_reclaimed_and_deposited_again() {
    let mut f = fx();
    open_at(&mut f, 0);
    let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
    let ix = forfeit_ix(
        &caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &f.treasury.pubkey(),
        1,
    );
    let stale = f.s.w.h.sign_for_later(&caller, &[], &[ix]);
    let player = Keypair::from_bytes(&f.s.player.to_bytes()).unwrap();
    f.s.w.h.set_token_amount(&f.s.player_token, DEBT);
    let ix = reclaim_paid_ix(
        &player.pubkey(),
        &f.s.card,
        &f.s.collection,
        1,
        &f.s.player_token,
    );
    f.s.w.h.send(&player, &[], &[ix]).unwrap();
    let ix = deposit_card_ix(&player.pubkey(), &f.s.card, &f.s.collection);
    f.s.w.h.send(&player, &[], &[ix]).unwrap();
    let now =
        f.s.w
            .h
            .svm
            .get_sysvar::<solana_sdk::clock::Clock>()
            .unix_timestamp;
    let mut attempt = Attempt::valid(&f.s);
    attempt.window_end = now + 72 * HOUR_SECS;
    attempt.quote.expires_at = now + 600;
    attempt.signed.quote.expires_at = now + 600;
    attempt.quote.quote_id = 91;
    attempt.signed.quote.quote_id = 91;
    run(&mut f.s, &attempt).unwrap();
    assert_eq!(loan(&f.s.w, &f.s.card).unwrap().loan_number, 2);
    open_at(&mut f, 0);

    let before = snapshot(&f);
    let error = f.s.w.h.send_signed(stale).expect_err("the stale forfeit");
    assert!(error.contains("LoanNumberMismatch"), "{error}");
    assert_eq!(snapshot(&f), before);
    assert_eq!(loan(&f.s.w, &f.s.card).unwrap().loan_number, 2);
}

// ---------------------------------------------------------------- the receipt account

#[test]
fn an_absent_receipt_account_is_not_created() {
    let mut f = fx();
    open_at(&mut f, 0);
    let token = custody_token_address(&f.s.card);
    assert!(f.s.w.h.svm.get_account(&token).is_none());
    forfeit(&mut f, 1).unwrap();
    assert!(is_closed(&f.s, &token));
}

#[test]
fn a_receipt_balance_goes_to_the_players_claim_account_and_the_account_closes_to_the_caller() {
    let mut f = fx();
    open_at(&mut f, 0);
    let token = receipt(&mut f, 7);
    let (claim, player) = (claim_balance(&f.s), lamports(&f.s, &f.s.player.pubkey()));
    let caller = lamports(&f.s, &f.caller.pubkey());
    let loan_rent = lamports(&f.s, &loan_address(&f.s.card));
    let receipt_rent = lamports(&f.s, &token);
    let logs = forfeit(&mut f, 1).unwrap();
    assert_eq!(claim_balance(&f.s), claim + 7);
    assert!(is_closed(&f.s, &token), "closed");
    assert_eq!(
        lamports(&f.s, &f.s.player.pubkey()),
        player + loan_rent,
        "the Loan's rent goes to the Player"
    );
    assert_eq!(
        lamports(&f.s, &f.caller.pubkey()),
        caller + receipt_rent - FEE,
        "the receipt account's rent goes to the caller, less the fee"
    );
    let e = event_data(&logs, "Forfeited").unwrap();
    assert_eq!(u64_at(&e, 152), 7, "receipt balance");
    assert_eq!(u64_at(&e, 160), 7, "swept");
}

#[test]
fn a_frozen_receipt_account_does_not_stop_the_forfeiture_and_is_left_alone() {
    let mut f = fx();
    open_at(&mut f, 0);
    let token = receipt(&mut f, 7);
    f.s.w.h.freeze_token(&token);
    let claim = claim_balance(&f.s);
    forfeit(&mut f, 1).unwrap();
    assert_eq!(f.s.w.h.token_balance(&token), 7, "untouched");
    assert_eq!(claim_balance(&f.s), claim);
    assert!(loan(&f.s.w, &f.s.card).is_none());
}

fn damage_claim(f: &mut Fx, how: &str) {
    let claim = claim_token_address(&f.s.player.pubkey());
    match how {
        "frozen" => f.s.w.h.freeze_token(&claim),
        "closed" => f.s.w.h.close_token(&claim),
        "another owner" => f.s.w.h.set_token_owner(&claim, &Pubkey::new_unique()),
        "wrong mint" => set_token_account(
            &mut f.s.w.h.svm,
            &claim,
            &Pubkey::new_unique(),
            &claim_authority_address(&f.s.player.pubkey()),
            0,
        ),
        _ => {}
    }
}

/// Every Claim state with every receipt state: the Card always reaches the Treasury and the Loan always closes; an empty
/// receipt always closes to the caller; a balance moves only into a Claim account that can receive it.
#[test]
fn every_claim_and_receipt_state_forfeits_whole_and_pays_the_right_party() {
    let claims = ["healthy", "frozen", "closed", "another owner", "wrong mint"];
    let receipts = ["absent", "empty", "balance", "frozen"];
    for claim_state in claims {
        for receipt_state in receipts {
            let label = format!("Claim {claim_state}, receipt {receipt_state}");
            let mut f = fx();
            open_at(&mut f, 0);
            let token = custody_token_address(&f.s.card);
            match receipt_state {
                "empty" => {
                    receipt(&mut f, 0);
                }
                "balance" => {
                    receipt(&mut f, 7);
                }
                "frozen" => {
                    receipt(&mut f, 7);
                    f.s.w.h.freeze_token(&token);
                }
                _ => {}
            }
            damage_claim(&mut f, claim_state);
            let claim = claim_token_address(&f.s.player.pubkey());
            let claim_before = f.s.w.h.token_balance_or_zero(&claim);
            let receipt_before = f.s.w.h.svm.get_account(&token);
            let logs = forfeit(&mut f, 1).unwrap_or_else(|e| panic!("{label}: {e}"));
            let healthy = claim_state == "healthy";
            let swept = if healthy && receipt_state == "balance" {
                7
            } else {
                0
            };
            assert_eq!(f.s.w.h.card_owner(), f.treasury.pubkey(), "{label}: Card");
            assert!(loan(&f.s.w, &f.s.card).is_none(), "{label}: Loan closed");
            assert_eq!(
                config(&f.s.w).outstanding_principal,
                0,
                "{label}: open total"
            );
            if healthy {
                assert_eq!(
                    f.s.w.h.token_balance(&claim),
                    claim_before + swept,
                    "{label}: Claim"
                );
            }
            let after = f.s.w.h.svm.get_account(&token);
            let closed = after.as_ref().is_none_or(|a| a.data.is_empty());
            match (healthy, receipt_state) {
                (_, "absent") => assert!(closed, "{label}: not created"),
                (_, "empty") => assert!(closed, "{label}: empty, closed"),
                (true, "balance") => assert!(closed, "{label}: swept and closed"),
                _ => assert_eq!(
                    after.map(|a| a.data),
                    receipt_before.map(|a| a.data),
                    "{label}: receipt untouched"
                ),
            }
            let e = event_data(&logs, "Forfeited").unwrap();
            let held = if matches!(receipt_state, "balance" | "frozen") {
                7
            } else {
                0
            };
            assert_eq!(u64_at(&e, 152), held, "{label}: event receipt balance");
            assert_eq!(u64_at(&e, 160), swept, "{label}: event receipt swept");
        }
    }
}

/// An empty receipt account closes to the caller even when the Claim account cannot receive; the Player's lamports rise
/// by exactly the Loan's rent and the caller's by the receipt account's rent (less the fee).
#[test]
fn an_empty_receipt_account_closes_to_the_caller_even_when_the_claim_account_cannot_receive() {
    for how in ["frozen", "closed", "another owner"] {
        let mut f = fx();
        open_at(&mut f, 0);
        let token = receipt(&mut f, 0);
        damage_claim(&mut f, how);
        let (player, caller) = (
            lamports(&f.s, &f.s.player.pubkey()),
            lamports(&f.s, &f.caller.pubkey()),
        );
        let (loan_rent, receipt_rent) = (
            lamports(&f.s, &loan_address(&f.s.card)),
            lamports(&f.s, &token),
        );
        forfeit(&mut f, 1).unwrap_or_else(|e| panic!("{how}: {e}"));
        assert!(
            is_closed(&f.s, &token),
            "{how}: the empty receipt account is closed"
        );
        assert_eq!(
            lamports(&f.s, &f.s.player.pubkey()),
            player + loan_rent,
            "{how}: the Player gets exactly the Loan's rent"
        );
        assert_eq!(
            lamports(&f.s, &f.caller.pubkey()),
            caller + receipt_rent - FEE,
            "{how}: the caller gets the receipt account's rent, less the fee"
        );
    }
}

/// Pins the documented rule that USDC left in a receipt account goes to the Player of whichever Loan next sweeps it.
/// Here it is left by a forfeiture while the first Player's Claim account is frozen.
#[test]
fn a_receipt_balance_left_by_one_loan_goes_to_the_player_of_the_next_loan_that_sweeps_it() {
    let mut f = fx();
    open_at(&mut f, 0);
    receipt(&mut f, 7);
    damage_claim(&mut f, "frozen");
    let first_claim = claim_token_address(&f.s.player.pubkey());
    forfeit(&mut f, 1).unwrap();
    let first_balance = f.s.w.h.token_balance(&first_claim);
    assert_eq!(
        f.s.w.h.token_balance(&custody_token_address(&f.s.card)),
        7,
        "left behind"
    );

    second_loan_on_the_forfeited_card(&mut f, 93);
    let second_claim = claim_token_address(&f.s.player.pubkey());
    open_at(&mut f, 0);
    forfeit(&mut f, 2).unwrap();
    assert_eq!(
        f.s.w.h.token_balance(&second_claim),
        7,
        "the second Player receives the 7 left in the receipt account"
    );
    assert_eq!(f.s.w.h.token_balance(&first_claim), first_balance);
}

// ---------------------------------------------------------------- an executable Player account

/// Marks the Player's wallet address as an executable account owned by the upgradeable loader, as if its keypair had
/// been used as a program id after the wallet was emptied.
fn make_player_executable(s: &mut Setup) {
    let key = s.player.pubkey();
    let mut account = s.w.h.svm.get_account(&key).unwrap();
    account.executable = true;
    account.owner = solana_sdk::bpf_loader_upgradeable::id();
    account.data = [vec![2, 0, 0, 0], program_data_address().to_bytes().to_vec()].concat();
    s.w.h.svm.set_account(key, account).unwrap();
}

/// An executable Player account does not stop a forfeiture: SIMD-0162 removed the runtime's executable-account lamport
/// checks (active on devnet since epoch 903 and on mainnet since epoch 811), and LiteSVM 0.6.1 agrees.
#[test]
fn a_forfeiture_still_works_when_the_players_account_has_become_executable() {
    let mut f = fx();
    make_player_executable(&mut f.s);
    let (player, rent) = (
        lamports(&f.s, &f.s.player.pubkey()),
        lamports(&f.s, &loan_address(&f.s.card)),
    );
    open_at(&mut f, 0);
    forfeit(&mut f, 1).unwrap();
    assert_eq!(f.s.w.h.card_owner(), f.treasury.pubkey());
    assert_eq!(lamports(&f.s, &f.s.player.pubkey()), player + rent);
}

// ---------------------------------------------------------------- further cases

/// Removing `has_one = player` would pass every other test: a stranger's account named as the Player is refused.
#[test]
fn another_account_named_as_the_player_is_refused() {
    let mut f = fx();
    open_at(&mut f, 0);
    let other = Pubkey::new_unique();
    let mut ix = forfeit_ix(
        &f.caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &f.treasury.pubkey(),
        1,
    );
    assert_eq!(ix.accounts[3].pubkey, f.s.player.pubkey());
    ix.accounts[3].pubkey = other; // only the Player account changes; the Claim account is still the real one's
    let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
    let before = snapshot(&f);
    let error =
        f.s.w
            .h
            .send(&caller, &[], &[ix])
            .expect_err("not the Loan's Player");
    assert!(error.contains("ConstraintHasOne"), "{error}");
    assert_eq!(snapshot(&f), before);
    assert_eq!(f.s.w.h.card_owner_of(&f.s.card), f.s.custody);
}

/// The compute units of the three receipt paths of `forfeit`, with a fixed Player key: the address searches cost by their
/// bump, so the figures are the same in every run (the README quotes them).
#[test]
fn a_forfeiture_stays_within_the_compute_budget_on_every_receipt_path() {
    for (path, receipt_amount, swept) in [
        ("no receipt account", None, 0),
        ("an empty receipt account", Some(0), 0),
        ("a funded receipt account swept", Some(7), 7),
    ] {
        let mut f = fx_from(drawn_with_player(
            solana_sdk::signer::keypair::keypair_from_seed(&[7u8; 32]).unwrap(),
        ));
        open_at(&mut f, 0);
        let token = receipt_amount.map(|amount| receipt(&mut f, amount));
        let logs = forfeit(&mut f, 1).unwrap();
        let e = event_data(&logs, "Forfeited").unwrap();
        assert_eq!(u64_at(&e, 160), swept, "{path}: swept");
        if let Some(token) = token {
            assert!(
                is_closed(&f.s, &token),
                "{path}: the receipt account is closed"
            );
        }
        let used: u64 = logs
            .iter()
            .filter(|l| l.contains("DApmD") && l.contains("consumed"))
            .filter_map(|l| l.split("consumed ").nth(1)?.split(' ').next()?.parse().ok())
            .next_back()
            .unwrap();
        println!("CU forfeit, {path}: {used}");
        assert!(used < 100_000, "{path}: {used}");
    }
}

/// A token account at the canonical receipt address that is not a USDC account of the Custody is refused, whichever way
/// it is wrong, and nothing changes.
#[test]
fn a_receipt_account_of_the_wrong_mint_or_the_wrong_authority_is_refused() {
    for (what, mint, owner) in [
        ("wrong mint", Pubkey::new_unique(), None),
        ("wrong authority", pk(USDC_MINT), Some(Pubkey::new_unique())),
    ] {
        let mut f = fx();
        open_at(&mut f, 0);
        let token = custody_token_address(&f.s.card);
        let owner = owner.unwrap_or_else(|| custody_address(&f.s.card));
        set_token_account(&mut f.s.w.h.svm, &token, &mint, &owner, 7);
        let before = snapshot(&f);
        let error = forfeit(&mut f, 1).expect_err(what);
        assert!(error.contains("WrongCustodyToken"), "{what}: {error}");
        assert_eq!(snapshot(&f), before, "{what}");
    }
}

/// The Card cannot be moved after the receipt was swept in the same instruction: everything rolls back, the funded
/// receipt account included.
#[test]
fn a_failed_card_transfer_after_a_funded_sweep_leaves_the_receipt_as_it_was() {
    let mut f = fx();
    open_at(&mut f, 0);
    let token = receipt(&mut f, 7);
    let freeze_at = 179 + 1;
    f.s.w.h.patch(&f.s.card, |d| d[freeze_at] = 1);
    let (account_before, claim) = (f.s.w.h.svm.get_account(&token), claim_balance(&f.s));
    let before = snapshot(&f);
    let error = forfeit(&mut f, 1).expect_err("frozen Card");
    let lines: Vec<&str> = error.lines().collect();
    let failed_at = lines
        .iter()
        .position(|l| l.starts_with(&format!("Program {CORE_PROGRAM} failed")))
        .expect("Metaplex Core's transfer failed");
    // p-token, mainnet's token program, logs no instruction names: the calls show what ran, in order.
    let calls = &f.s.w.h.refused_calls;
    let token_calls: Vec<(Option<u8>, Option<Pubkey>)> = calls
        .iter()
        .filter(|c| c.program == anchor_spl::token::ID)
        .map(|c| (c.data.first().copied(), c.accounts.first().copied()))
        .collect();
    assert_eq!(
        token_calls,
        [(Some(12), Some(token)), (Some(9), Some(token))],
        "the receipt's TransferChecked, then its CloseAccount: {calls:?}"
    );
    let closed_at = calls
        .iter()
        .position(|c| c.program == anchor_spl::token::ID && c.data.first() == Some(&9))
        .expect("the receipt account was closed");
    let core_at = calls
        .iter()
        .position(|c| c.program == pk(CORE_PROGRAM))
        .expect("the Card's transfer was called");
    assert!(
        core_at > closed_at,
        "the receipt was closed before the Card moved: {calls:?}"
    );
    assert_eq!(
        lines[failed_at],
        format!("Program {CORE_PROGRAM} failed: custom program error: 0x9"),
        "Core refused the transfer with the error it gives a frozen Card"
    );
    assert!(
        lines
            .iter()
            .any(|l| l.contains("permanent_freeze_delegate.rs") && l.ends_with("Reject")),
        "because the permanent freeze delegate rejected it: {error}"
    );
    assert_eq!(f.s.w.h.svm.get_account(&token), account_before);
    assert_eq!(
        claim_balance(&f.s),
        claim,
        "nothing reached the Claim account"
    );
    assert_eq!(snapshot(&f), before);
    assert_eq!(loan(&f.s.w, &f.s.card).unwrap().state, LoanState::Drawn);
}

/// an executable, loader-owned Player account together with a receipt account that can be closed.
/// The receipt account closes to the caller and only the Loan's rent reaches the Player, so nothing is ever credited to
/// the Player's wallet by a call into another program (the runtime does not copy an executable account's balance back
/// after such a call, which made the first version fail with `UnbalancedInstruction`).
fn executable_player_with_a_receipt(amount: u64) {
    let mut f = fx();
    make_player_executable(&mut f.s);
    let token = receipt(&mut f, amount);
    open_at(&mut f, 0);
    let account = f.s.w.h.svm.get_account(&f.s.player.pubkey()).unwrap();
    assert!(account.executable, "the Player's account is executable");
    assert_eq!(account.owner, solana_sdk::bpf_loader_upgradeable::id());
    let (player, loan_rent, receipt_rent) = (
        account.lamports,
        lamports(&f.s, &loan_address(&f.s.card)),
        lamports(&f.s, &token),
    );
    let claim = claim_balance(&f.s);
    let caller = lamports(&f.s, &f.caller.pubkey());
    forfeit(&mut f, 1).unwrap_or_else(|e| panic!("receipt holding {amount}: {e}"));
    assert!(is_closed(&f.s, &token), "the receipt account is closed");
    assert!(loan(&f.s.w, &f.s.card).is_none(), "the Loan is closed");
    assert_eq!(f.s.w.h.card_owner(), f.treasury.pubkey());
    assert_eq!(
        claim_balance(&f.s),
        claim + amount,
        "the balance reached the Claim account"
    );
    assert_eq!(
        lamports(&f.s, &f.s.player.pubkey()),
        player + loan_rent,
        "the Player is exactly the Loan's rent higher"
    );
    assert_eq!(
        lamports(&f.s, &f.caller.pubkey()),
        caller + receipt_rent - FEE,
        "the caller gets the receipt account's rent, less the fee"
    );
}

#[test]
fn an_executable_player_with_an_empty_receipt_account_is_credited_only_the_loans_rent() {
    executable_player_with_a_receipt(0);
}

#[test]
fn an_executable_player_with_a_funded_receipt_account_is_credited_only_the_loans_rent() {
    executable_player_with_a_receipt(7);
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
fn order_forfeit_checks_the_loan_number_before_the_state_and_the_version() {
    let mut f = fx_from(setup());
    f.s.w.h.patch(&loan_address(&f.s.card), |d| d[8] = 9);
    let error = forfeit(&mut f, 2).expect_err("three faults");
    only_the_first_error(&error, "LoanNumberMismatch", "LoanNotDrawn");
    assert!(!error.contains("UnknownLoanVersion"), "{error}");
}

#[test]
fn order_forfeit_checks_the_state_before_the_version() {
    let mut f = fx_from(setup());
    f.s.w.h.patch(&loan_address(&f.s.card), |d| d[8] = 9);
    let error = forfeit(&mut f, 1).expect_err("two faults");
    only_the_first_error(&error, "LoanNotDrawn", "UnknownLoanVersion");
}

#[test]
fn order_forfeit_checks_the_version_before_the_treasury_and_the_time() {
    let mut f = fx();
    f.s.w.h.patch(&loan_address(&f.s.card), |d| d[8] = 1);
    set_config(&mut f.s.w, |c| c.treasury = Pubkey::default());
    let ix = forfeit_ix(
        &f.caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &Pubkey::default(),
        1,
    );
    let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
    let error = f.s.w.h.send(&caller, &[], &[ix]).expect_err("three faults");
    only_the_first_error(&error, "ForfeitNeedsVersion3", "TreasuryNotSet");
    assert!(!error.contains("ForfeitNotOpen"), "{error}");
}

#[test]
fn order_forfeit_checks_the_treasury_before_the_time() {
    let mut f = fx();
    set_config(&mut f.s.w, |c| c.treasury = Pubkey::default());
    let ix = forfeit_ix(
        &f.caller.pubkey(),
        &f.s.player.pubkey(),
        &f.s.card,
        &f.s.collection,
        &Pubkey::default(),
        1,
    );
    let caller = Keypair::from_bytes(&f.caller.to_bytes()).unwrap();
    let error = f.s.w.h.send(&caller, &[], &[ix]).expect_err("two faults");
    only_the_first_error(&error, "TreasuryNotSet", "ForfeitNotOpen");
}

/// Core forfeiture refuses a Loan of another standard even past its opening time; the Card stays in the Custody.
#[test]
fn a_loan_of_another_standard_is_not_forfeited_by_the_core_instruction() {
    for standard in [1u8, 2, 255] {
        let mut f = fx();
        open_at(&mut f, 0);
        f.s.w
            .h
            .patch(&loan_address(&f.s.card), |d| d[12] = standard);
        refused(&mut f, 1, "WrongCardStandard");
        f.s.w.h.patch(&loan_address(&f.s.card), |d| d[12] = 0);
        forfeit(&mut f, 1).expect("a Core Loan is forfeited");
    }
}
