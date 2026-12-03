//! `draw_legacy` (ticket 116): the Attestor co-signs, the Quote names the Custody and the Card, the Card is read again
//! (mint, MasterEdition, Metadata, the Custody's token account) before the Pool lends.
mod common;

use common::*;
use solana_sdk::{pubkey::Pubkey, signature::Signer};

fn refused_draw(s: &mut LegacySetup, d: &CardDraw, reason: &str, what: &str) {
    assert_refused(s.draw(d), reason, what);
    assert_eq!(
        s.loan().unwrap().state,
        kasor::state::LoanState::Deposited,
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
    refused_draw(&mut s, &CardDraw::valid(), "LegacyCardFrozen", "frozen");
}

#[test]
fn a_metadata_that_stopped_being_a_legacy_nft_or_left_the_collection_is_refused() {
    let mut s = legacy_deposited();
    // PATCHED: token standard 4 after the Deposit.
    s.patch_metadata(|d, o| d[o.token_standard + 1] = 4);
    refused_draw(&mut s, &CardDraw::valid(), "NotALegacyNft", "now a pNFT");

    let mut s = legacy_deposited();
    // PATCHED: unverified after the Deposit.
    s.patch_metadata(|d, o| d[o.collection + 1] = 0);
    refused_draw(
        &mut s,
        &CardDraw::valid(),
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
    refused_draw(&mut s, &CardDraw::valid(), "LegacyNotInCustody", "empty");
}

#[test]
fn a_quote_memo_over_100_bytes_is_refused() {
    let mut s = legacy_deposited();
    let mut d = CardDraw::valid();
    d.memo_len = Some(101);
    refused_draw(&mut s, &d, "MemoTooLong", "a 101-byte memo");
    let mut d = CardDraw::valid();
    d.memo_len = Some(100);
    s.draw(&d).expect("a 100-byte memo");
}

#[test]
fn a_loan_of_another_standard_is_refused() {
    let mut p = pnft_deposited();
    let k = LegacyKeys::new(p.k.mint, p.k.metadata, p.k.edition, &p.player.pubkey());
    let d = CardDraw::valid();
    let mut quote = d.quote();
    quote.destination_owner = pk(MAINNET_DESTINATION);
    let ix = draw_legacy_ix(
        &k,
        &p.w.attestor,
        &p.player_usdc,
        1,
        DrawTerms::default(),
        d.principal,
        &quote,
        d.window_end,
        1,
    );
    let mut ixs = p.draw_ixs(&CardDraw::valid());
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
    let quote = s.draw_quote(&CardDraw::valid());
    let ix = draw_pnft_ix(
        &keys,
        &s.w.attestor,
        &s.player_usdc,
        1,
        DrawTerms::default(),
        30 * USDC,
        &quote,
        NOW + 72 * HOUR,
        1,
    );
    let mut ixs = s.draw_ixs(&CardDraw::valid());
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
fn an_edition_at_another_address_is_refused_even_when_the_mint_names_it() {
    let mut s = legacy_deposited();
    s.use_a_copy_of_the_edition();
    refused_draw(
        &mut s,
        &CardDraw::valid(),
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
        &CardDraw::valid(),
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
        &CardDraw::valid(),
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
        &CardDraw::valid(),
        "WrongLegacyAccount",
        "a Metadata of another mint",
    );
}
