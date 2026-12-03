mod common;

use common::*;
use kasor::state::LoanState;
use solana_sdk::signature::{Keypair, Signer};

fn refused(s: &mut Setup, a: &Attempt, reason: &str, what: &str) {
    let config_before = config_bytes(&s.w);
    let error = run(s, a).expect_err(what);
    assert!(
        error.contains(reason),
        "{what}: expected {reason}, got\n{error}"
    );
    assert_eq!(
        config_bytes(&s.w),
        config_before,
        "{what}: Config unchanged"
    );
    assert_eq!(
        s.w.h.token_balance(&s.player_token),
        0,
        "{what}: nothing paid"
    );
    assert_eq!(
        loan(&s.w, &s.card).unwrap().state,
        LoanState::Deposited,
        "{what}"
    );
}

fn refused_valid(s: &mut Setup, reason: &str, what: &str) {
    let a = Attempt::valid(s);
    refused(s, &a, reason, what);
}

#[test]
fn a_memo_over_256_bytes_is_refused() {
    for (len, ok) in [(256, true), (257, false)] {
        let mut s = setup();
        let mut a = Attempt::valid(&s);
        a.quote.memo = "m".repeat(len);
        a.signed.quote.memo = "m".repeat(len);
        if ok {
            run(&mut s, &a).unwrap();
        } else {
            refused(&mut s, &a, "MemoTooLong", "long memo");
        }
    }
}

#[test]
fn the_card_is_checked_again_at_the_draw() {
    let mut s = setup();
    let freeze_at = 179 + 1;
    s.w.h.patch(&s.card, |d| d[freeze_at] = 1);
    refused_valid(&mut s, "CardFrozen", "frozen after the deposit");

    let mut s = setup();
    let mut listed = read_account("card_listed").data;
    listed[1..33].copy_from_slice(&s.custody.to_bytes());
    s.w.h.patch(&s.card, |d| *d = listed);
    refused_valid(
        &mut s,
        "CardHasForeignPlugin",
        "plugin added after the deposit",
    );

    let mut s = setup();
    let player = s.player.pubkey();
    s.w.h
        .patch(&s.card, |d| d[1..33].copy_from_slice(&player.to_bytes()));
    refused_valid(&mut s, "CardNotInCustody", "Card left the Custody");
}

/// Baseline for the refactor of ticket 34: the compute units of a Draw, printed (run with `--nocapture`).
#[test]
fn compute_units_of_a_draw() {
    let mut s = setup_with_player(fixed_player());
    let a = Attempt::valid(&s);
    let ixs = build(&s, &a);
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    let attestor = Keypair::from_bytes(&a.attestor.to_bytes()).unwrap();
    let logs = s.w.h.send_logs(&player, &[&attestor], &ixs).unwrap();
    println!("CU draw: {}", program_cu(&logs));
}
