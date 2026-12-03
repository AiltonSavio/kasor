mod common;

use common::*;
use kasor::state::LoanState;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

const WEEK: i64 = 604_800;
const HOUR_SECS: i64 = 3_600;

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

fn u64_at(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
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

// ---------------------------------------------------------------- what it does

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

// ---------------------------------------------------------------- the exits, in both orders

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

// ---------------------------------------------------------------- the receipt account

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

// ---------------------------------------------------------------- further cases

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
