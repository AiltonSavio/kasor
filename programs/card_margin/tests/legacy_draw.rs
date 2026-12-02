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
fn another_signer_as_attestor_is_refused() {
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

#[test]
fn an_edition_at_another_address_is_refused_even_when_the_mint_names_it() {
    let mut s = legacy_deposited();
    s.use_a_copy_of_the_edition();
    refused_draw(
        &mut s,
        &LegacyDraw::valid(),
        "WrongLegacyAccount",
        "a copy of the edition",
    );
}

#[test]
fn an_edition_not_owned_by_token_metadata_is_refused() {
    let mut s = legacy_deposited();
    let edition = s.k.edition;
    s.set_owner(&edition, pk(CORE_PROGRAM));
    refused_draw(
        &mut s,
        &LegacyDraw::valid(),
        "WrongLegacyAccount",
        "an edition of another owner",
    );
}

#[test]
fn a_mint_whose_data_is_longer_than_82_bytes_is_refused() {
    let mut s = legacy_deposited();
    let mint = s.k.mint;
    // PATCHED: zero bytes appended; every field of the mint is still the real one.
    s.w.h.patch(&mint, |d| d.resize(83, 0));
    refused_draw(
        &mut s,
        &LegacyDraw::valid(),
        "WrongLegacyAccount",
        "an 83-byte mint",
    );
}

#[test]
fn a_metadata_that_names_another_mint_is_refused() {
    let mut s = legacy_deposited();
    // PATCHED: the Metadata's `mint` field (bytes 33..65).
    s.patch_metadata(|d, _| d[33..65].copy_from_slice(Pubkey::new_unique().as_ref()));
    refused_draw(
        &mut s,
        &LegacyDraw::valid(),
        "WrongLegacyAccount",
        "a Metadata of another mint",
    );
}

#[test]
fn a_signer_other_than_the_loans_player_cannot_draw_even_with_its_own_accounts() {
    let mut s = legacy_deposited();
    let impostor = s.funded(5_000_000_000);
    let usdc = ata(&impostor.pubkey(), &pk(USDC_MINT));
    set_token_account(&mut s.w.h.svm, &usdc, &pk(USDC_MINT), &impostor.pubkey(), 0);
    let d = LegacyDraw::valid();
    let mut ixs = s.draw_ixs(&d);
    // Everything the Draw derives from the Player is the impostor's: its USDC account, its Claim account and its signature.
    let mut as_impostor = s.k.clone();
    as_impostor.player = impostor.pubkey();
    ixs[2] = draw_legacy_ix(
        &as_impostor,
        &s.w.attestor,
        &usdc,
        1,
        d.principal,
        &d.quote(),
        d.window_end,
        1,
    );
    let attestor =
        solana_sdk::signature::Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap();
    let pool_before = s.w.h.token_balance(&pool_token());
    assert_refused(
        s.w.h.send_logs(&impostor, &[&attestor], &ixs),
        "NotLoanPlayer",
        "another signer as the Loan's Player",
    );
    assert_eq!(s.w.h.token_balance(&usdc), 0, "the impostor got no USDC");
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before);
    assert_eq!(
        s.loan().unwrap().state,
        card_margin::state::LoanState::Deposited
    );
}
