//! `draw_legacy` (ticket 116): the Attestor co-signs, the Quote names the Custody and the Card, the Card is read again
//! (mint, MasterEdition, Metadata, the Custody's token account) before the Pool lends.
mod common;

use common::*;
use solana_sdk::{pubkey::Pubkey, signature::Signer};

#[test]
fn a_deposited_legacy_card_is_borrowed_against() {
    let mut s = legacy_deposited();
    let pool_before = s.w.h.token_balance(&pool_token());
    let logs = s.draw(&LegacyDraw::valid()).expect("the Draw");
    assert_eq!(s.w.h.token_balance(&s.player_usdc), 30 * USDC);
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before - 30 * USDC);
    let loan = s.loan().unwrap();
    assert_eq!(loan.state, card_margin::state::LoanState::Drawn);
    assert_eq!(loan.principal, 30 * USDC);
    assert_eq!(loan.fee, 300_000);
    assert_eq!(config(&s.w).outstanding_principal, 30 * USDC);
    assert_eq!(s.card_balance(&s.k.custody), 1);
    println!("draw_legacy: {} compute units", program_cu(&logs));
}

fn refused_draw(s: &mut LegacySetup, d: &LegacyDraw, reason: &str, what: &str) {
    assert_refused(s.draw(d), reason, what);
    assert_eq!(
        s.loan().unwrap().state,
        card_margin::state::LoanState::Deposited,
        "{what}: nothing lent"
    );
    assert_eq!(s.w.h.token_balance(&s.player_usdc), 0, "{what}: no USDC");
}

#[test]
fn a_frozen_custody_account_is_refused() {
    let mut s = legacy_deposited();
    let t = s.k.custody_token;
    // PATCHED: frozen, which is how a migration to a pNFT would show.
    s.w.h.freeze_token(&t);
    refused_draw(&mut s, &LegacyDraw::valid(), "LegacyCardFrozen", "frozen");
}

#[test]
fn a_metadata_that_stopped_being_a_legacy_nft_or_left_the_collection_is_refused() {
    let mut s = legacy_deposited();
    // PATCHED: token standard 4 after the Deposit.
    s.patch_metadata(|d, o| d[o.token_standard + 1] = 4);
    refused_draw(&mut s, &LegacyDraw::valid(), "NotALegacyNft", "now a pNFT");

    let mut s = legacy_deposited();
    // PATCHED: unverified after the Deposit.
    s.patch_metadata(|d, o| d[o.collection + 1] = 0);
    refused_draw(
        &mut s,
        &LegacyDraw::valid(),
        "LegacyCollectionMismatch",
        "unverified",
    );
}

#[test]
fn a_custody_that_no_longer_holds_the_card_is_refused() {
    let mut s = legacy_deposited();
    let t = s.k.custody_token;
    // PATCHED: amount 0.
    s.w.h.set_token_amount(&t, 0);
    refused_draw(&mut s, &LegacyDraw::valid(), "LegacyNotInCustody", "empty");
}

#[test]
fn the_quote_must_be_for_this_card_and_its_memo_at_most_100_bytes() {
    let mut s = legacy_deposited();
    let mut d = LegacyDraw::valid();
    d.signed_asset = Some(Pubkey::new_unique());
    refused_draw(
        &mut s,
        &d,
        "QuoteMessageMismatch",
        "a Quote for another asset",
    );

    let mut s = legacy_deposited();
    let mut d = LegacyDraw::valid();
    d.memo_len = Some(101);
    refused_draw(&mut s, &d, "MemoTooLong", "a 101-byte memo");
    let mut d = LegacyDraw::valid();
    d.memo_len = Some(100);
    s.draw(&d).expect("a 100-byte memo");
}

#[test]
fn a_loan_of_another_standard_is_refused() {
    let mut p = pnft_deposited();
    let k = LegacyKeys::new(p.k.mint, p.k.metadata, p.k.edition, &p.player.pubkey());
    let d = LegacyDraw::valid();
    let quote = d.quote();
    let ix = draw_legacy_ix(
        &k,
        &p.w.attestor,
        &p.player_usdc,
        1,
        d.principal,
        &quote,
        d.window_end,
        1,
    );
    let mut ixs = p.draw_ixs(&PnftDraw::valid());
    ixs[2] = ix;
    let (player, attestor) = (
        p.player_key(),
        solana_sdk::signature::Keypair::from_bytes(&p.w.attestor_key.to_bytes()).unwrap(),
    );
    assert_refused(
        p.w.h.send_logs(&player, &[&attestor], &ixs),
        "WrongCardStandard",
        "a pNFT Loan through draw_legacy",
    );

    let mut s = legacy_deposited();
    let mut keys = Keys::new(s.k.mint, s.k.metadata, s.k.edition, &s.player.pubkey());
    keys.rule_set = None;
    let quote = PnftDraw::valid().quote();
    let ix = draw_pnft_ix(
        &keys,
        &s.w.attestor,
        &s.player_usdc,
        1,
        card_margin::state::LOAN_VERSION,
        u64::MAX,
        i64::MIN,
        30 * USDC,
        &quote,
        NOW + 72 * HOUR,
        1,
    );
    let mut ixs = s.draw_ixs(&LegacyDraw::valid());
    ixs[2] = ix;
    let (player, attestor) = (
        s.player_key(),
        solana_sdk::signature::Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap(),
    );
    assert_refused(
        s.w.h.send_logs(&player, &[&attestor], &ixs),
        "WrongCardStandard",
        "a legacy Loan through draw_pnft",
    );
}

#[test]
fn only_the_attestor_and_the_loans_player_can_draw() {
    let mut s = legacy_deposited();
    let ixs = s.draw_ixs(&LegacyDraw::valid());
    let player = s.player_key();
    let impostor = s.funded(1_000_000_000);
    let mut forged = ixs.clone();
    let at = forged[2]
        .accounts
        .iter()
        .position(|m| m.pubkey == s.w.attestor)
        .unwrap();
    forged[2].accounts[at].pubkey = impostor.pubkey();
    assert_refused(
        s.w.h.send_logs(&player, &[&impostor], &forged),
        "NotAttestor",
        "another signer as Attestor",
    );
    assert_eq!(s.w.h.token_balance(&s.player_usdc), 0);
}
