//! `reclaim_legacy` (ticket 116): the Player takes the Card back through Token Metadata, repaying first when the Loan
//! is drawn; the Custody's emptied token account closes to the payer.
mod common;

use common::*;
use solana_sdk::{pubkey::Pubkey, signature::Signer};

#[test]
fn an_undrawn_loan_gives_the_card_back_and_closes_everything() {
    let mut s = legacy_deposited();
    let payer = s.funded(1_000_000_000);
    let custody_token_rent = s.lamports(&s.k.custody_token);
    let payer_before = s.lamports(&payer.pubkey());
    let logs = s.reclaim(&payer, 1).expect("the Reclaim");
    assert_eq!(
        s.card_balance(&s.k.player),
        1,
        "the Player holds the Card again"
    );
    assert!(
        !exists(&s.w.h, &s.k.custody_token),
        "the Custody's token account is closed"
    );
    assert!(s.loan().is_none(), "the Loan is closed");
    assert_eq!(
        s.lamports(&payer.pubkey()),
        payer_before + custody_token_rent - 2 * SIGNATURE_FEE,
        "the payer gets the emptied account's rent and pays the two signatures"
    );
    println!(
        "reclaim_legacy (undrawn): {} compute units",
        program_cu(&logs)
    );
}

#[test]
fn a_drawn_loan_repays_the_pool_before_the_card_leaves() {
    let mut s = legacy_drawn();
    let (mint, usdc) = (pk(USDC_MINT), s.player_usdc);
    let player = s.player.pubkey();
    set_token_account(&mut s.w.h.svm, &usdc, &mint, &player, 40 * USDC);
    let pool_before = s.w.h.token_balance(&pool_token());
    let payer = s.player_key();
    let logs = s.reclaim(&payer, 1).expect("the paid Reclaim");
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool_before + 30_300_000,
        "principal and fee"
    );
    assert_eq!(s.w.h.token_balance(&s.player_usdc), 40 * USDC - 30_300_000);
    assert_eq!(s.card_balance(&s.k.player), 1);
    assert_eq!(config(&s.w).outstanding_principal, 0);
    println!(
        "reclaim_legacy (drawn): {} compute units",
        program_cu(&logs)
    );
}

#[test]
fn a_drawn_loan_without_the_repayment_or_the_usdc_keeps_the_card() {
    let mut s = legacy_drawn();
    let ix = reclaim_legacy_ix(&s.k, &s.player.pubkey(), 1, None);
    let player = s.player_key();
    assert_refused(
        s.w.h.send_logs(&player, &[], &[budget(), ix]),
        "RepaymentAccountsMissing",
        "no repayment accounts",
    );
    let payer = s.player_key();
    // SPL Token's `InsufficientFunds`: the Player's USDC account holds the 30 USDC drawn, not the 30.3 owed.
    assert_refused(
        s.reclaim(&payer, 1),
        "Error: insufficient funds",
        "too little USDC to repay",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn only_the_loans_player_reclaims() {
    let mut s = legacy_deposited();
    let mut k = s.k.clone();
    let thief = s.funded(1_000_000_000);
    k.player = thief.pubkey();
    k.player_token = ata(&thief.pubkey(), &k.mint);
    let ix = reclaim_legacy_ix(&k, &thief.pubkey(), 1, None);
    assert_refused(
        s.w.h.send_logs(&thief, &[], &[budget(), ix]),
        "NotLoanPlayer",
        "a stranger",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_frozen_custody_account_a_frozen_destination_and_a_wrong_loan_number_are_refused() {
    let mut s = legacy_deposited();
    let t = s.k.custody_token;
    // PATCHED: frozen.
    s.w.h.freeze_token(&t);
    let payer = s.player_key();
    assert_refused(
        s.reclaim(&payer, 1),
        "LegacyCardFrozen",
        "a frozen Custody account",
    );

    let mut s = legacy_deposited();
    let (t, mint, player) = (s.k.player_token, s.k.mint, s.player.pubkey());
    // PATCHED: the Player's emptied account is frozen.
    set_token_account(&mut s.w.h.svm, &t, &mint, &player, 0);
    s.w.h.freeze_token(&t);
    let payer = s.player_key();
    assert_refused(
        s.reclaim(&payer, 1),
        "WrongDestinationToken",
        "a frozen destination",
    );

    let mut s = legacy_deposited();
    let payer = s.player_key();
    assert_refused(
        s.reclaim(&payer, 2),
        "LoanNumberMismatch",
        "another Loan's number",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_destination_with_a_delegate_still_receives_the_card() {
    let mut s = legacy_deposited();
    let (t, mint, player) = (s.k.player_token, s.k.mint, s.player.pubkey());
    // PATCHED: the Player's emptied account carries a delegate the Player set; it is the Player's own business.
    set_token_account(&mut s.w.h.svm, &t, &mint, &player, 0);
    s.w.h.patch(&t, |d| {
        d[72..76].copy_from_slice(&1u32.to_le_bytes());
        d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    let payer = s.player_key();
    s.reclaim(&payer, 1).expect("the Reclaim");
    assert_eq!(s.card_balance(&s.k.player), 1);
}

#[test]
fn a_payer_that_is_not_a_plain_wallet_is_refused() {
    let mut s = legacy_deposited();
    let payer = s.funded(1_000_000_000);
    let mut account = s.w.h.svm.get_account(&payer.pubkey()).unwrap();
    // PATCHED: the payer is owned by another program.
    account.owner = pk(CORE_PROGRAM);
    s.w.h.svm.set_account(payer.pubkey(), account).unwrap();
    let fee_payer = s.player_key();
    let ix = reclaim_legacy_ix(&s.k, &payer.pubkey(), 1, None);
    assert_refused(
        s.w.h.send_logs(&fee_payer, &[&payer], &[budget(), ix]),
        "PayerNotPlainWallet",
        "a payer owned by a program",
    );
}

#[test]
fn a_copy_of_the_metadata_at_another_address_is_refused() {
    let mut s = legacy_deposited();
    s.use_a_copy_of_the_metadata();
    let payer = s.player_key();
    assert_refused(
        s.reclaim(&payer, 1),
        "WrongLegacyAccount",
        "a copy of the Metadata",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_metadata_not_owned_by_token_metadata_is_refused() {
    let mut s = legacy_deposited();
    let metadata = s.k.metadata;
    s.set_owner(&metadata, pk(CORE_PROGRAM));
    let payer = s.player_key();
    assert_refused(
        s.reclaim(&payer, 1),
        "WrongLegacyAccount",
        "a Metadata of another owner",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn another_program_in_token_metadatas_place_is_refused() {
    let mut s = legacy_deposited();
    let mut ix = reclaim_legacy_ix(&s.k, &s.player.pubkey(), 1, None);
    let at = ix.accounts.iter().position(|m| m.pubkey == tm()).unwrap();
    ix.accounts[at].pubkey = pk(CORE_PROGRAM);
    let player = s.player_key();
    assert_refused(
        s.w.h.send_logs(&player, &[], &[budget(), ix]),
        "WrongTokenMetadataProgram",
        "another program in Token Metadata's place",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_destination_that_is_not_the_players_associated_account_is_refused() {
    let mut s = legacy_deposited();
    let (elsewhere, mint, player) = (Pubkey::new_unique(), s.k.mint, s.player.pubkey());
    // PATCHED: a clean, empty token account of the Player's at another address.
    set_token_account(&mut s.w.h.svm, &elsewhere, &mint, &player, 0);
    s.k.player_token = elsewhere;
    let payer = s.player_key();
    assert_refused(
        s.reclaim(&payer, 1),
        "WrongDestinationToken",
        "a destination at another address",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
    assert_eq!(s.w.h.token_balance(&elsewhere), 0);
}
