mod common;

use anchor_lang::AccountSerialize;
use card_margin::state::LoanState;
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

const FLOOR: u64 = 50 * USDC;
const H: i64 = 172_800;
const WEEK: i64 = 604_800;
/// The first second at which the sale price equals the debt for this fixture, worked out by hand.
const FIRST_DEBT_SECOND: i64 = 481_767;

struct Market {
    s: Setup,
    buyer: Keypair,
    buyer_token: Pubkey,
}

fn market() -> Market {
    market_from(drawn())
}

fn market_from(mut s: Setup) -> Market {
    let buyer = Keypair::new();
    s.w.h.fund(&buyer.pubkey(), 1_000_000_000);
    let buyer_token = Pubkey::new_unique();
    set_token_account(
        &mut s.w.h.svm,
        &buyer_token,
        &pk(USDC_MINT),
        &buyer.pubkey(),
        1_000 * USDC,
    );
    Market {
        s,
        buyer,
        buyer_token,
    }
}

fn sale_start(s: &Setup) -> i64 {
    let l = loan(&s.w, &s.card).unwrap();
    l.window_end.max(l.drawn_at + 259_200) + WEEK
}

fn buy(m: &mut Market, loan_number: u64, max_price: u64) -> Result<Vec<String>, String> {
    let ix = buy_defaulted_ix(
        &m.buyer.pubkey(),
        &m.s.player.pubkey(),
        &m.s.card,
        &m.s.collection,
        &m.buyer_token,
        loan_number,
        max_price,
    );
    let buyer = Keypair::from_bytes(&m.buyer.to_bytes()).unwrap();
    m.s.w.h.send_logs(&buyer, &[], &[ix])
}

fn claim_balance(s: &Setup) -> u64 {
    s.w.h
        .token_balance_or_zero(&claim_token_address(&s.player.pubkey()))
}

fn snapshot(m: &Market) -> (Vec<u8>, u64, u64, u64, Pubkey, bool, u64) {
    (
        config_bytes(&m.s.w),
        m.s.w.h.token_balance(&pool_token()),
        claim_balance(&m.s),
        m.s.w.h.token_balance(&m.buyer_token),
        m.s.w.h.card_owner_of(&m.s.card),
        loan(&m.s.w, &m.s.card).is_some_and(|l| l.state == LoanState::Drawn),
        m.s.w
            .h
            .token_balance_or_zero(&custody_token_address(&m.s.card)),
    )
}

fn refused(m: &mut Market, loan_number: u64, max_price: u64, reason: &str) {
    let before = snapshot(m);
    let error = buy(m, loan_number, max_price).expect_err(reason);
    assert!(error.contains(reason), "expected {reason}, got\n{error}");
    assert_eq!(snapshot(m), before, "{reason}: nothing changed");
}

fn u64_at(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}

fn open_at(m: &mut Market, offset: i64) {
    let start = sale_start(&m.s);
    m.s.w.h.set_time(start + offset);
}

#[test]
fn nobody_can_buy_before_the_sale_starts_and_anyone_can_from_the_second_it_does() {
    let mut m = market();
    open_at(&mut m, -1);
    refused(&mut m, 1, u64::MAX, "SaleNotOpen");
    open_at(&mut m, 0);
    buy(&mut m, 1, u64::MAX).unwrap();
    assert!(loan(&m.s.w, &m.s.card).is_none());
}

#[test]
fn the_sale_starts_ten_days_after_the_draw_when_the_window_end_is_early() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.window_end = NOW + 6 * HOUR_SECS;
    run(&mut s, &a).unwrap();
    let l = loan(&s.w, &s.card).unwrap();
    assert_eq!(l.window_end, NOW + 6 * HOUR_SECS);
    assert_eq!(sale_start(&s), l.drawn_at + 10 * 86_400);
}

#[test]
fn the_sale_starts_seven_days_after_a_later_window_end() {
    let mut s = setup();
    let ix = update_config_ix(
        &s.w.admin.pubkey(),
        s.w.attestor,
        card_margin::state::Limits {
            max_window_secs: 31 * 86_400,
            ..default_limits()
        },
    );
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let mut a = Attempt::valid(&s);
    a.window_end = NOW + 100 * HOUR_SECS;
    run(&mut s, &a).unwrap();
    let l = loan(&s.w, &s.card).unwrap();
    assert_eq!(sale_start(&s), NOW + 100 * HOUR_SECS + WEEK);
    let mut m = Market {
        s,
        buyer: Keypair::new(),
        buyer_token: Pubkey::new_unique(),
    };
    m.s.w.h.fund(&m.buyer.pubkey(), 1_000_000_000);
    set_token_account(
        &mut m.s.w.h.svm,
        &m.buyer_token,
        &pk(USDC_MINT),
        &m.buyer.pubkey(),
        1_000 * USDC,
    );
    open_at(&mut m, -1);
    refused(&mut m, 1, u64::MAX, "SaleNotOpen");
    assert_eq!(l.window_end + WEEK, sale_start(&m.s));
    open_at(&mut m, 0);
    buy(&mut m, 1, u64::MAX).unwrap();
}

const HOUR_SECS: i64 = 3_600;

#[test]
fn the_price_charged_follows_the_curve() {
    let debt = DEBT;
    let cases: Vec<(i64, u64)> = vec![
        (0, 4 * FLOOR),
        (1, 4 * FLOOR - 100 * USDC / (H as u64)),
        (H / 2, 150 * USDC),
        (H, 100 * USDC),
        (H + H / 2, 75 * USDC),
        (2 * H, FLOOR),
        (2 * H + H / 2, FLOOR - 25 * USDC / 2),
        (3 * H, debt),
        (50 * H, debt),
    ];
    for (offset, expected) in cases {
        let mut m = market();
        open_at(&mut m, offset);
        let logs = buy(&mut m, 1, u64::MAX).unwrap_or_else(|e| panic!("at {offset}: {e}"));
        let e = event_data(&logs, "DefaultSold").expect("a DefaultSold event");
        assert_eq!(u64_at(&e, 104), expected, "price at {offset}");
    }
}

#[test]
fn a_price_above_max_price_is_refused_and_one_at_it_is_not() {
    let mut m = market();
    open_at(&mut m, 0);
    refused(&mut m, 1, 4 * FLOOR - 1, "PriceAboveMax");
    buy(&mut m, 1, 4 * FLOOR).unwrap();
}

#[test]
fn after_a_sale_everything_adds_up_and_the_exits_are_gone() {
    let mut m = market();
    open_at(&mut m, H);
    let price = 2 * FLOOR;
    let (pool, claim, buyer) = (
        m.s.w.h.token_balance(&pool_token()),
        claim_balance(&m.s),
        m.s.w.h.token_balance(&m.buyer_token),
    );
    let player_lamports =
        m.s.w
            .h
            .svm
            .get_account(&m.s.player.pubkey())
            .unwrap()
            .lamports;
    let rent =
        m.s.w
            .h
            .svm
            .get_account(&loan_address(&m.s.card))
            .unwrap()
            .lamports;
    let logs = buy(&mut m, 1, u64::MAX).unwrap();

    assert_eq!(
        m.s.w.h.card_owner(),
        m.buyer.pubkey(),
        "the buyer holds the Card"
    );
    assert_eq!(
        m.s.w.h.token_balance(&pool_token()),
        pool + DEBT,
        "the Pool received exactly the debt"
    );
    assert_eq!(
        claim_balance(&m.s),
        claim + price - DEBT,
        "the Claim account received exactly the rest"
    );
    assert_eq!(m.s.w.h.token_balance(&m.buyer_token), buyer - price);
    assert!(loan(&m.s.w, &m.s.card).is_none(), "the Loan is closed");
    assert_eq!(
        config(&m.s.w).outstanding_principal,
        0,
        "the cap fell by the principal"
    );
    assert_eq!(
        m.s.w
            .h
            .svm
            .get_account(&m.s.player.pubkey())
            .unwrap()
            .lamports,
        player_lamports + rent,
        "the Loan's rent goes to the Player"
    );
    let e = event_data(&logs, "DefaultSold").unwrap();
    assert_eq!(u64_at(&e, 0), 1);
    assert_eq!(&e[8..40], m.s.card.as_ref());
    assert_eq!(&e[40..72], m.s.player.pubkey().as_ref());
    assert_eq!(&e[72..104], m.buyer.pubkey().as_ref());
    assert_eq!(u64_at(&e, 104), price);
    assert_eq!(u64_at(&e, 112), DEBT);
    assert_eq!(u64_at(&e, 120), price - DEBT);
    assert_eq!(u64_at(&e, 128), 0);

    let player = Keypair::from_bytes(&m.s.player.to_bytes()).unwrap();
    let ix = reclaim_paid_ix(
        &player.pubkey(),
        &m.s.card,
        &m.s.collection,
        1,
        &m.s.player_token,
    );
    let error =
        m.s.w
            .h
            .send(&player, &[], &[ix])
            .expect_err("Reclaim after the sale");
    assert!(
        error.contains("AccountNotInitialized"),
        "the Loan is gone: {error}"
    );
    assert_eq!(m.s.w.h.card_owner(), m.buyer.pubkey());
}

#[test]
fn reclaim_succeeds_one_second_before_the_sale_and_during_it_while_nobody_has_bought() {
    for offset in [-1, 0, H, 5 * H] {
        let mut m = market();
        open_at(&mut m, offset);
        let player = Keypair::from_bytes(&m.s.player.to_bytes()).unwrap();
        m.s.w.h.set_token_amount(&m.s.player_token, DEBT);
        let ix = reclaim_paid_ix(
            &player.pubkey(),
            &m.s.card,
            &m.s.collection,
            1,
            &m.s.player_token,
        );
        m.s.w
            .h
            .send(&player, &[], &[ix])
            .unwrap_or_else(|e| panic!("at {offset}: {e}"));
        assert_eq!(m.s.w.h.card_owner(), player.pubkey());
    }
}

#[test]
fn a_loan_that_was_never_drawn_a_version_1_loan_and_an_unknown_version_cannot_be_bought() {
    let mut s = setup();
    s.w.h.set_time(NOW + 100 * 86_400);
    let buyer = Keypair::new();
    s.w.h.fund(&buyer.pubkey(), 1_000_000_000);
    let token = Pubkey::new_unique();
    set_token_account(
        &mut s.w.h.svm,
        &token,
        &pk(USDC_MINT),
        &buyer.pubkey(),
        1_000 * USDC,
    );
    let mut m = Market {
        s,
        buyer,
        buyer_token: token,
    };
    refused(&mut m, 1, u64::MAX, "LoanNotDrawn");

    for (version, reason) in [
        (1u8, "DefaultSaleNeedsVersion2"),
        (0, "UnknownLoanVersion"),
        (3, "UnknownLoanVersion"),
    ] {
        let mut m = market();
        open_at(&mut m, 0);
        m.s.w.h.patch(&loan_address(&m.s.card), |d| d[8] = version);
        refused(&mut m, 1, u64::MAX, reason);
    }
}

#[test]
fn a_wrong_loan_number_and_a_payment_account_the_buyer_does_not_own_are_refused() {
    let mut m = market();
    open_at(&mut m, 0);
    refused(&mut m, 2, u64::MAX, "LoanNumberMismatch");

    let not_theirs = Pubkey::new_unique();
    set_token_account(
        &mut m.s.w.h.svm,
        &not_theirs,
        &pk(USDC_MINT),
        &Pubkey::new_unique(),
        1_000 * USDC,
    );
    let real = m.buyer_token;
    m.buyer_token = not_theirs;
    refused(&mut m, 1, u64::MAX, "WrongBuyerToken");

    let other_mint = Pubkey::new_unique();
    set_token_account(
        &mut m.s.w.h.svm,
        &other_mint,
        &Pubkey::new_unique(),
        &m.buyer.pubkey(),
        1_000 * USDC,
    );
    m.buyer_token = other_mint;
    refused(&mut m, 1, u64::MAX, "WrongBuyerToken");
    m.buyer_token = real;
    buy(&mut m, 1, u64::MAX).unwrap();
}

#[test]
fn a_buyer_who_cannot_pay_the_price_is_refused_and_nothing_changes() {
    let mut m = market();
    open_at(&mut m, 0);
    m.s.w.h.set_token_amount(&m.buyer_token, 4 * FLOOR - 1);
    let before = snapshot(&m);
    let error = buy(&mut m, 1, u64::MAX).expect_err("too little USDC");
    assert!(error.contains("insufficient funds"), "{error}");
    assert_eq!(snapshot(&m), before);
}

#[test]
fn a_frozen_card_fails_the_sale_and_leaves_the_loan_and_the_players_rights_alone() {
    let mut m = market();
    open_at(&mut m, 0);
    let freeze_at = 179 + 1;
    m.s.w.h.patch(&m.s.card, |d| d[freeze_at] = 1);
    let before = snapshot(&m);
    let error = buy(&mut m, 1, u64::MAX).expect_err("frozen Card");
    assert!(
        error.contains(CORE_PROGRAM) && error.contains("failed"),
        "{error}"
    );
    assert_eq!(snapshot(&m), before);
    assert_eq!(loan(&m.s.w, &m.s.card).unwrap().state, LoanState::Drawn);

    m.s.w.h.patch(&m.s.card, |d| d[freeze_at] = 0);
    let player = Keypair::from_bytes(&m.s.player.to_bytes()).unwrap();
    m.s.w.h.set_token_amount(&m.s.player_token, DEBT);
    let ix = reclaim_paid_ix(
        &player.pubkey(),
        &m.s.card,
        &m.s.collection,
        1,
        &m.s.player_token,
    );
    m.s.w
        .h
        .send(&player, &[], &[ix])
        .expect("the Player can still Reclaim");
}

fn receipt(m: &mut Market, amount: u64) -> Pubkey {
    let token = custody_token_address(&m.s.card);
    set_token_account(
        &mut m.s.w.h.svm,
        &token,
        &pk(USDC_MINT),
        &custody_address(&m.s.card),
        amount,
    );
    token
}

#[test]
fn an_absent_receipt_account_is_not_created() {
    let mut m = market();
    open_at(&mut m, 0);
    let token = custody_token_address(&m.s.card);
    assert!(m.s.w.h.svm.get_account(&token).is_none());
    buy(&mut m, 1, u64::MAX).unwrap();
    assert!(
        m.s.w
            .h
            .svm
            .get_account(&token)
            .is_none_or(|a| a.data.is_empty() && a.lamports == 0),
        "the sale did not create it"
    );
}

#[test]
fn a_receipt_balance_goes_to_the_players_claim_account_and_the_account_closes_to_the_player() {
    let mut m = market();
    open_at(&mut m, H);
    let token = receipt(&mut m, 7);
    let (claim, lamports) = (
        claim_balance(&m.s),
        m.s.w
            .h
            .svm
            .get_account(&m.s.player.pubkey())
            .unwrap()
            .lamports,
    );
    let loan_rent =
        m.s.w
            .h
            .svm
            .get_account(&loan_address(&m.s.card))
            .unwrap()
            .lamports;
    let receipt_rent = m.s.w.h.svm.get_account(&token).unwrap().lamports;
    let logs = buy(&mut m, 1, u64::MAX).unwrap();
    let price = 2 * FLOOR;
    assert_eq!(claim_balance(&m.s), claim + price - DEBT + 7);
    assert!(
        m.s.w
            .h
            .svm
            .get_account(&token)
            .is_none_or(|a| a.data.is_empty()),
        "closed"
    );
    assert_eq!(
        m.s.w
            .h
            .svm
            .get_account(&m.s.player.pubkey())
            .unwrap()
            .lamports,
        lamports + loan_rent + receipt_rent,
        "both rents go to the Player"
    );
    let e = event_data(&logs, "DefaultSold").unwrap();
    assert_eq!(u64_at(&e, 120), price - DEBT + 7);
    assert_eq!(u64_at(&e, 128), 7, "prior balance");
    assert_eq!(
        u64_at(&e, 112) + u64_at(&e, 120),
        price + u64_at(&e, 128),
        "to_pool + to_player = price + prior"
    );
}

#[test]
fn a_frozen_receipt_account_does_not_stop_the_sale_and_is_left_alone() {
    let mut m = market();
    open_at(&mut m, 0);
    let token = receipt(&mut m, 7);
    m.s.w.h.freeze_token(&token);
    let claim = claim_balance(&m.s);
    let logs = buy(&mut m, 1, u64::MAX).unwrap();
    assert_eq!(m.s.w.h.token_balance(&token), 7, "untouched");
    assert_eq!(claim_balance(&m.s), claim + 4 * FLOOR - DEBT);
    let e = event_data(&logs, "DefaultSold").unwrap();
    assert_eq!(u64_at(&e, 128), 0, "nothing was swept");
    assert!(loan(&m.s.w, &m.s.card).is_none());
}

/// Each substitute has the right mint and the right token authority for its role, so its address is the only thing wrong.
#[test]
fn the_pool_claim_and_receipt_accounts_must_be_the_canonical_ones() {
    let stranger = Pubkey::new_unique();
    for (index, reason) in [
        (8usize, "WrongPoolToken"),
        (9, "WrongClaimToken"),
        (10, "WrongCustodyToken"),
    ] {
        let mut m = market();
        open_at(&mut m, 0);
        let authority = match index {
            8 => pool_authority(),
            9 => claim_authority_address(&m.s.player.pubkey()),
            _ => custody_address(&m.s.card),
        };
        set_token_account(&mut m.s.w.h.svm, &stranger, &pk(USDC_MINT), &authority, 0);
        let mut ix = buy_defaulted_ix(
            &m.buyer.pubkey(),
            &m.s.player.pubkey(),
            &m.s.card,
            &m.s.collection,
            &m.buyer_token,
            1,
            u64::MAX,
        );
        ix.accounts[index].pubkey = stranger;
        let buyer = Keypair::from_bytes(&m.buyer.to_bytes()).unwrap();
        let before = snapshot(&m);
        let error = m.s.w.h.send(&buyer, &[], &[ix]).expect_err(reason);
        assert!(error.contains(reason), "{reason}: {error}");
        assert_eq!(snapshot(&m), before);
    }
}

#[test]
fn a_sale_is_not_blocked_by_a_pause() {
    let mut m = market();
    let ix = set_paused_ix(&m.s.w.admin.pubkey(), true);
    m.s.w.h.send(&m.s.w.admin, &[], &[ix]).unwrap();
    open_at(&mut m, 0);
    buy(&mut m, 1, u64::MAX).unwrap();
}

#[test]
fn an_unknown_loan_version_has_no_exits() {
    let mut s = drawn();
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 3);
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
    let error = s.w.h.send(&player, &[], &[ix]).expect_err("version 3");
    assert!(error.contains("UnknownLoanVersion"), "{error}");
    assert_eq!(s.w.h.card_owner(), s.custody);
}

/// The Card goes to a buyer, who gives it to a second Player. Nothing of the first Player's reaches the second.
#[test]
fn two_players_in_turn_with_the_same_card_never_share_money() {
    let mut m = market();
    open_at(&mut m, 0);
    receipt(&mut m, 7);
    let first_claim = claim_token_address(&m.s.player.pubkey());
    buy(&mut m, 1, u64::MAX).unwrap();
    let first_claim_balance = m.s.w.h.token_balance(&first_claim);
    assert_eq!(first_claim_balance, 4 * FLOOR - DEBT + 7);

    let second = Keypair::new();
    m.s.w.h.fund(&second.pubkey(), 2_000_000_000);
    let buyer = Keypair::from_bytes(&m.buyer.to_bytes()).unwrap();
    let ix = core_transfer(
        &m.s.card,
        &buyer.pubkey(),
        &buyer.pubkey(),
        &second.pubkey(),
    );
    m.s.w.h.send(&buyer, &[], &[ix]).unwrap();
    m.s.player_token = player_token_for(&mut m.s.w, &second.pubkey());
    m.s.player = second;
    let player = Keypair::from_bytes(&m.s.player.to_bytes()).unwrap();
    let ix = deposit_card_ix(&player.pubkey(), &m.s.card, &m.s.collection);
    m.s.w.h.send(&player, &[], &[ix]).unwrap();
    let now =
        m.s.w
            .h
            .svm
            .get_sysvar::<solana_sdk::clock::Clock>()
            .unix_timestamp;
    let mut attempt = Attempt::valid(&m.s);
    attempt.window_end = now + 72 * HOUR_SECS;
    attempt.quote.expires_at = now + 600;
    attempt.signed.quote.expires_at = now + 600;
    attempt.quote.quote_id = 77;
    attempt.signed.quote.quote_id = 77;
    run(&mut m.s, &attempt).unwrap();
    assert_eq!(loan(&m.s.w, &m.s.card).unwrap().loan_number, 2);

    let second_claim = claim_token_address(&m.s.player.pubkey());
    assert_ne!(first_claim, second_claim);
    assert_eq!(m.s.w.h.token_balance_or_zero(&second_claim), 0);
    open_at(&mut m, 0);
    buy(&mut m, 2, u64::MAX).unwrap();
    assert_eq!(
        m.s.w.h.token_balance(&second_claim),
        4 * FLOOR - DEBT,
        "only its own surplus"
    );
    assert_eq!(
        m.s.w.h.token_balance(&first_claim),
        first_claim_balance,
        "the first Claim account is untouched"
    );
}

/// A purchase signed for Loan 1 must not buy Loan 2 of the same Card: the signed bytes are sent after Loan 2 opens.
#[test]
fn a_purchase_signed_for_one_loan_is_refused_after_the_card_is_reclaimed_and_deposited_again() {
    let mut m = market();
    open_at(&mut m, 0);
    let buyer = Keypair::from_bytes(&m.buyer.to_bytes()).unwrap();
    let ix = buy_defaulted_ix(
        &m.buyer.pubkey(),
        &m.s.player.pubkey(),
        &m.s.card,
        &m.s.collection,
        &m.buyer_token,
        1,
        u64::MAX,
    );
    let stale = m.s.w.h.sign_for_later(&buyer, &[], &[ix]);
    let player = Keypair::from_bytes(&m.s.player.to_bytes()).unwrap();
    m.s.w.h.set_token_amount(&m.s.player_token, DEBT);
    let ix = reclaim_paid_ix(
        &player.pubkey(),
        &m.s.card,
        &m.s.collection,
        1,
        &m.s.player_token,
    );
    m.s.w.h.send(&player, &[], &[ix]).unwrap();
    let ix = deposit_card_ix(&player.pubkey(), &m.s.card, &m.s.collection);
    m.s.w.h.send(&player, &[], &[ix]).unwrap();
    let now =
        m.s.w
            .h
            .svm
            .get_sysvar::<solana_sdk::clock::Clock>()
            .unix_timestamp;
    let mut attempt = Attempt::valid(&m.s);
    attempt.window_end = now + 72 * HOUR_SECS;
    attempt.quote.expires_at = now + 600;
    attempt.signed.quote.expires_at = now + 600;
    attempt.quote.quote_id = 91;
    attempt.signed.quote.quote_id = 91;
    run(&mut m.s, &attempt).unwrap();
    assert_eq!(loan(&m.s.w, &m.s.card).unwrap().loan_number, 2);
    open_at(&mut m, 0);

    let before = snapshot(&m);
    let error = m.s.w.h.send_signed(stale).expect_err("the stale purchase");
    assert!(error.contains("LoanNumberMismatch"), "{error}");
    assert_eq!(snapshot(&m), before);
    assert_eq!(loan(&m.s.w, &m.s.card).unwrap().loan_number, 2);
}

/// `now - start` saturates: a clock at the top of the range sells at the debt. A real clock cannot reach the overflow,
/// so this pins the behaviour but cannot fail on the change itself.
#[test]
fn a_clock_at_the_largest_value_sells_at_the_debt() {
    let mut m = market();
    m.s.w.h.set_time(i64::MAX);
    let logs = buy(&mut m, 1, u64::MAX).unwrap();
    let e = event_data(&logs, "DefaultSold").unwrap();
    assert_eq!(u64_at(&e, 104), DEBT);
}

/// Window end six hours after the draw: the sale opens ten days after the draw. Times are written out, not derived from
/// the Loan.
#[test]
fn a_purchase_is_refused_one_second_before_the_early_window_sale_start_and_accepted_at_it() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.window_end = NOW + 6 * HOUR_SECS;
    run(&mut s, &a).unwrap();
    let mut m = market_from(s);
    m.s.w.h.set_time(NOW + 10 * 86_400 - 1);
    refused(&mut m, 1, u64::MAX, "SaleNotOpen");
    m.s.w.h.set_time(NOW + 10 * 86_400);
    buy(&mut m, 1, u64::MAX).unwrap();
    assert!(loan(&m.s.w, &m.s.card).is_none());
}

/// With this fixture (Floor 50 USDC, debt 30.3 USDC) the price first equals the debt at 485,873 seconds? The number is
/// fixed here by hand from the rule, so a change to the curve cannot move it silently.
#[test]
fn the_first_second_at_the_debt_price_is_the_number_the_rule_gives() {
    const FIRST: i64 = FIRST_DEBT_SECOND;
    let mut m = market();
    open_at(&mut m, FIRST - 1);
    let logs = buy(&mut m, 1, u64::MAX).unwrap();
    let e = event_data(&logs, "DefaultSold").unwrap();
    assert!(
        u64_at(&e, 104) > DEBT,
        "one second earlier is above the debt"
    );
    let mut m = market();
    open_at(&mut m, FIRST);
    let logs = buy(&mut m, 1, u64::MAX).unwrap();
    let e = event_data(&logs, "DefaultSold").unwrap();
    assert_eq!(u64_at(&e, 104), DEBT);
}

/// A sale start so negative that `now - start` does not fit in an `i64`: the elapsed time saturates and the price is the
/// debt. Plain subtraction would wrap to a negative elapsed time and charge four times the Floor.
#[test]
fn a_sale_start_far_in_the_past_sells_at_the_debt() {
    let mut m = market();
    let mut l = loan(&m.s.w, &m.s.card).unwrap();
    l.window_end = i64::MIN;
    l.drawn_at = i64::MIN;
    m.s.w.h.patch(&loan_address(&m.s.card), |d| {
        l.try_serialize(&mut &mut d[..]).unwrap()
    });
    let logs = buy(&mut m, 1, u64::MAX).unwrap();
    let e = event_data(&logs, "DefaultSold").unwrap();
    assert_eq!(u64_at(&e, 104), DEBT);
}

/// An empty receipt account holds nothing to move, so a Claim account that cannot receive is no reason to keep it open:
/// its rent goes to the Player whatever state the Claim account is in.
#[test]
fn an_empty_receipt_account_closes_to_the_player_even_when_the_claim_account_cannot_receive() {
    type Damage = (&'static str, fn(&mut Market, &Pubkey));
    let damages: [Damage; 3] = [
        ("frozen", |m, claim| m.s.w.h.freeze_token(claim)),
        ("closed", |m, claim| m.s.w.h.close_token(claim)),
        ("another owner", |m, claim| {
            m.s.w.h.set_token_owner(claim, &Pubkey::new_unique())
        }),
    ];
    for (name, damage) in damages {
        let mut m = market();
        open_at(&mut m, 50 * H);
        let token = receipt(&mut m, 0);
        let claim = claim_token_address(&m.s.player.pubkey());
        damage(&mut m, &claim);
        let lamports_of = |m: &Market, key: &Pubkey| m.s.w.h.svm.get_account(key).unwrap().lamports;
        let (player, loan_rent, receipt_rent) = (
            lamports_of(&m, &m.s.player.pubkey()),
            lamports_of(&m, &loan_address(&m.s.card)),
            lamports_of(&m, &token),
        );
        buy(&mut m, 1, u64::MAX).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(
            m.s.w
                .h
                .svm
                .get_account(&token)
                .is_none_or(|a| a.data.is_empty() && a.lamports == 0),
            "{name}: the empty receipt account is closed"
        );
        assert_eq!(
            lamports_of(&m, &m.s.player.pubkey()),
            player + loan_rent + receipt_rent,
            "{name}: the Player gets exactly the Loan's rent and the receipt account's rent"
        );
    }
}

fn freeze_claim(m: &mut Market) -> Pubkey {
    let claim = claim_token_address(&m.s.player.pubkey());
    m.s.w.h.freeze_token(&claim);
    claim
}

/// A Claim account the sale cannot pay into must not let a deposit in the receipt account stop a sale that owes the Player
/// nothing: the receipt account is left exactly as it is and the sale completes at the debt.
#[test]
fn a_sale_at_the_debt_completes_when_the_claim_account_cannot_receive_and_leaves_the_receipt_alone()
{
    type Damage = (&'static str, fn(&mut Market, &Pubkey));
    let damages: [Damage; 3] = [
        ("frozen", |m, claim| m.s.w.h.freeze_token(claim)),
        ("closed", |m, claim| m.s.w.h.close_token(claim)),
        ("another owner", |m, claim| {
            m.s.w.h.set_token_owner(claim, &Pubkey::new_unique())
        }),
    ];
    for (what, damage) in damages {
        let mut m = market();
        open_at(&mut m, 50 * H);
        let token = receipt(&mut m, 7);
        let claim = claim_token_address(&m.s.player.pubkey());
        damage(&mut m, &claim);
        let (pool, buyer_balance) = (
            m.s.w.h.token_balance(&pool_token()),
            m.s.w.h.token_balance(&m.buyer_token),
        );
        let logs = buy(&mut m, 1, u64::MAX).unwrap_or_else(|e| panic!("{what}: {e}"));
        assert_eq!(
            m.s.w.h.card_owner(),
            m.buyer.pubkey(),
            "{what}: the buyer has the Card"
        );
        assert_eq!(
            m.s.w.h.token_balance(&pool_token()),
            pool + DEBT,
            "{what}: the Pool got the debt"
        );
        assert_eq!(
            m.s.w.h.token_balance(&m.buyer_token),
            buyer_balance - DEBT,
            "{what}: the buyer paid the debt"
        );
        assert_eq!(
            m.s.w.h.token_balance(&token),
            7,
            "{what}: the receipt balance is untouched"
        );
        assert!(
            m.s.w
                .h
                .svm
                .get_account(&token)
                .is_some_and(|a| a.data.len() == 165),
            "{what}: and the account is not closed"
        );
        assert!(loan(&m.s.w, &m.s.card).is_none(), "{what}");
        let e = event_data(&logs, "DefaultSold").unwrap();
        assert_eq!(u64_at(&e, 104), DEBT, "{what}: price");
        assert_eq!(u64_at(&e, 120), 0, "{what}: nothing credited to the Player");
        assert_eq!(u64_at(&e, 128), 0, "{what}: prior balance is 0");
    }
}

#[test]
fn a_sale_above_the_debt_still_fails_while_the_claim_account_is_frozen() {
    let mut m = market();
    open_at(&mut m, 0);
    receipt(&mut m, 7);
    freeze_claim(&mut m);
    let before = snapshot(&m);
    let error = buy(&mut m, 1, u64::MAX).expect_err("the surplus cannot be delivered");
    assert!(error.to_lowercase().contains("frozen"), "{error}");
    assert_eq!(snapshot(&m), before);
}

#[test]
fn a_sale_above_the_debt_fails_when_the_claim_account_is_missing_or_has_another_owner() {
    for (what, reason) in [
        ("closed", "WrongClaimToken"),
        ("another owner", "WrongClaimToken"),
    ] {
        let mut m = market();
        open_at(&mut m, 0);
        let claim = claim_token_address(&m.s.player.pubkey());
        if what == "closed" {
            m.s.w.h.close_token(&claim);
        } else {
            m.s.w.h.set_token_owner(&claim, &Pubkey::new_unique());
        }
        refused(&mut m, 1, u64::MAX, reason);
    }
}

/// Audit recheck (Opus): every combination of Claim account state, receipt account state and price, with who gets what.
#[test]
fn every_claim_receipt_and_price_combination_pays_the_right_parties_or_fails_whole() {
    let claims = ["healthy", "frozen", "closed", "another owner", "wrong mint"];
    let receipts = ["absent", "empty", "balance", "frozen"];
    let prices: [(&str, i64, u64); 2] = [("at the debt", 50 * H, DEBT), ("above", 0, 4 * FLOOR)];
    for claim_state in claims {
        for receipt_state in receipts {
            for (price_name, offset, price) in prices {
                let label =
                    format!("Claim {claim_state}, receipt {receipt_state}, price {price_name}");
                let mut m = market();
                open_at(&mut m, offset);
                let token = custody_token_address(&m.s.card);
                match receipt_state {
                    "empty" => {
                        receipt(&mut m, 0);
                    }
                    "balance" => {
                        receipt(&mut m, 7);
                    }
                    "frozen" => {
                        receipt(&mut m, 7);
                        m.s.w.h.freeze_token(&token);
                    }
                    _ => {}
                }
                let claim = claim_token_address(&m.s.player.pubkey());
                match claim_state {
                    "frozen" => m.s.w.h.freeze_token(&claim),
                    "closed" => m.s.w.h.close_token(&claim),
                    "another owner" => m.s.w.h.set_token_owner(&claim, &Pubkey::new_unique()),
                    "wrong mint" => set_token_account(
                        &mut m.s.w.h.svm,
                        &claim,
                        &Pubkey::new_unique(),
                        &claim_authority_address(&m.s.player.pubkey()),
                        0,
                    ),
                    _ => {}
                }
                let receipt_before = m.s.w.h.svm.get_account(&token);
                let (pool, buyer, claim_before) = (
                    m.s.w.h.token_balance(&pool_token()),
                    m.s.w.h.token_balance(&m.buyer_token),
                    m.s.w.h.token_balance_or_zero(&claim),
                );
                let snap = snapshot(&m);
                let result = buy(&mut m, 1, u64::MAX);
                let healthy = claim_state == "healthy";
                if !healthy && price > DEBT {
                    let error = result.expect_err(&label);
                    let reason = if claim_state == "frozen" {
                        "frozen"
                    } else {
                        "WrongClaimToken"
                    };
                    assert!(
                        error.to_lowercase().contains(&reason.to_lowercase()),
                        "{label}: {error}"
                    );
                    assert_eq!(snapshot(&m), snap, "{label}: nothing changed");
                    continue;
                }
                let logs = result.unwrap_or_else(|e| panic!("{label}: {e}"));
                let swept = if healthy && receipt_state == "balance" {
                    7
                } else {
                    0
                };
                assert_eq!(m.s.w.h.card_owner(), m.buyer.pubkey(), "{label}: Card");
                assert_eq!(
                    m.s.w.h.token_balance(&pool_token()),
                    pool + DEBT,
                    "{label}: Pool"
                );
                assert_eq!(
                    m.s.w.h.token_balance(&m.buyer_token),
                    buyer - price,
                    "{label}: buyer"
                );
                assert!(loan(&m.s.w, &m.s.card).is_none(), "{label}: Loan closed");
                assert_eq!(config(&m.s.w).outstanding_principal, 0, "{label}: cap");
                if healthy {
                    assert_eq!(
                        m.s.w.h.token_balance(&claim),
                        claim_before + price - DEBT + swept,
                        "{label}: Claim"
                    );
                }
                let receipt_after = m.s.w.h.svm.get_account(&token);
                let receipt_closed = receipt_after.as_ref().is_none_or(|a| a.data.is_empty());
                match (healthy, receipt_state) {
                    (_, "absent") => assert!(receipt_closed, "{label}: not created"),
                    (true, "empty") | (true, "balance") => {
                        assert!(receipt_closed, "{label}: swept and closed")
                    }
                    (false, "empty") => assert!(receipt_closed, "{label}: empty, closed"),
                    _ => assert_eq!(
                        receipt_after.map(|a| a.data),
                        receipt_before.map(|a| a.data),
                        "{label}: receipt untouched"
                    ),
                }
                let e = event_data(&logs, "DefaultSold").unwrap();
                assert_eq!(u64_at(&e, 104), price, "{label}: event price");
                assert_eq!(
                    u64_at(&e, 120),
                    price - DEBT + swept,
                    "{label}: event to_player"
                );
                assert_eq!(u64_at(&e, 128), swept, "{label}: event prior");
            }
        }
    }
}

/// Audit recheck (Opus): pins the documented rule that USDC left in a receipt account goes to the Player of whichever
/// Loan next sweeps it. Here it is left by a sale at the debt while the first Player's Claim account is frozen.
#[test]
fn a_receipt_balance_left_by_one_loan_goes_to_the_player_of_the_next_loan_that_sweeps_it() {
    let mut m = market();
    open_at(&mut m, 50 * H);
    receipt(&mut m, 7);
    let first_claim = freeze_claim(&mut m);
    buy(&mut m, 1, u64::MAX).unwrap();
    let first_claim_balance = m.s.w.h.token_balance(&first_claim);

    let second = Keypair::new();
    m.s.w.h.fund(&second.pubkey(), 2_000_000_000);
    let buyer = Keypair::from_bytes(&m.buyer.to_bytes()).unwrap();
    let ix = core_transfer(
        &m.s.card,
        &buyer.pubkey(),
        &buyer.pubkey(),
        &second.pubkey(),
    );
    m.s.w.h.send(&buyer, &[], &[ix]).unwrap();
    m.s.player_token = player_token_for(&mut m.s.w, &second.pubkey());
    m.s.player = second;
    let player = Keypair::from_bytes(&m.s.player.to_bytes()).unwrap();
    let ix = deposit_card_ix(&player.pubkey(), &m.s.card, &m.s.collection);
    m.s.w.h.send(&player, &[], &[ix]).unwrap();
    let now =
        m.s.w
            .h
            .svm
            .get_sysvar::<solana_sdk::clock::Clock>()
            .unix_timestamp;
    let mut attempt = Attempt::valid(&m.s);
    attempt.window_end = now + 72 * HOUR_SECS;
    attempt.quote.expires_at = now + 600;
    attempt.signed.quote.expires_at = now + 600;
    attempt.quote.quote_id = 93;
    attempt.signed.quote.quote_id = 93;
    run(&mut m.s, &attempt).unwrap();

    let second_claim = claim_token_address(&m.s.player.pubkey());
    open_at(&mut m, 0);
    buy(&mut m, 2, u64::MAX).unwrap();
    assert_eq!(
        m.s.w.h.token_balance(&second_claim),
        4 * FLOOR - DEBT + 7,
        "the second Player receives the 7 left in the receipt account"
    );
    assert_eq!(m.s.w.h.token_balance(&first_claim), first_claim_balance);
}
