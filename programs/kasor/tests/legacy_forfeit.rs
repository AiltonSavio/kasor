//! `forfeit_legacy` (ticket 116): after the Grace Period anyone sends the Card to the Treasury, never elsewhere; the
//! principal counts as forfeited until the admin repays it.
mod common;

use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

#[test]
fn a_forfeiture_closes_the_custody_token_account() {
    let mut s = legacy_drawn();
    let at = s.opening();
    s.w.h.set_time(at);
    let caller = s.funded(1_000_000_000);
    let logs = s.forfeit(&caller, 1).expect("the Forfeit");
    assert!(!exists(&s.w.h, &s.k.custody_token));
    println!("forfeit_legacy: {} compute units", program_cu(&logs));
}

#[test]
fn a_frozen_custody_account_is_refused_by_name() {
    let mut s = legacy_drawn();
    let at = s.opening();
    s.w.h.set_time(at);
    let t = s.k.custody_token;
    // PATCHED: frozen.
    s.w.h.freeze_token(&t);
    let caller = s.funded(1_000_000_000);
    assert_refused(s.forfeit(&caller, 1), "LegacyCardFrozen", "frozen");
}

#[test]
fn a_frozen_treasury_account_is_refused() {
    let mut s = legacy_drawn();
    let at = s.opening();
    s.w.h.set_time(at);
    let (mint, treasury) = (s.k.mint, s.w.treasury.pubkey());
    let token = ata(&treasury, &mint);
    // PATCHED: the Treasury's account of this mint exists, empty and frozen.
    set_token_account(&mut s.w.h.svm, &token, &mint, &treasury, 0);
    s.w.h.freeze_token(&token);
    let caller = s.funded(1_000_000_000);
    assert_refused(
        s.forfeit(&caller, 1),
        "WrongTreasuryToken",
        "a frozen Treasury account",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

fn at_opening(s: &mut LegacySetup) -> Keypair {
    let at = s.opening();
    s.w.h.set_time(at);
    s.funded(1_000_000_000)
}

#[test]
fn a_copy_of_the_metadata_at_another_address_is_refused() {
    let mut s = legacy_drawn();
    let caller = at_opening(&mut s);
    s.use_a_copy_of_the_metadata();
    assert_refused(
        s.forfeit(&caller, 1),
        "WrongLegacyAccount",
        "a copy of the Metadata",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_metadata_not_owned_by_token_metadata_is_refused() {
    let mut s = legacy_drawn();
    let caller = at_opening(&mut s);
    let metadata = s.k.metadata;
    s.set_owner(&metadata, pk(CORE_PROGRAM));
    assert_refused(
        s.forfeit(&caller, 1),
        "WrongLegacyAccount",
        "a Metadata of another owner",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn another_program_in_token_metadatas_place_is_refused() {
    let mut s = legacy_drawn();
    let caller = at_opening(&mut s);
    let mut ix = forfeit_legacy_ix(&s.k, &caller.pubkey(), &s.w.treasury.pubkey(), 1);
    replace_account(&mut ix, &tm(), pk(CORE_PROGRAM));
    assert_refused(
        s.w.h.send_logs(&caller, &[], &[budget(), ix]),
        "WrongTokenMetadataProgram",
        "another program in Token Metadata's place",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_treasury_account_that_is_not_the_treasurys_associated_one_is_refused() {
    let mut s = legacy_drawn();
    let caller = at_opening(&mut s);
    let (elsewhere, mint, treasury) = (Pubkey::new_unique(), s.k.mint, s.w.treasury.pubkey());
    // PATCHED: a clean, empty token account of the Treasury's at another address.
    set_token_account(&mut s.w.h.svm, &elsewhere, &mint, &treasury, 0);
    let mut ix = forfeit_legacy_ix(&s.k, &caller.pubkey(), &treasury, 1);
    replace_account(&mut ix, &ata(&treasury, &mint), elsewhere);
    assert_refused(
        s.w.h.send_logs(&caller, &[], &[budget(), ix]),
        "WrongTreasuryToken",
        "a Treasury account at another address",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
    assert_eq!(s.w.h.token_balance(&elsewhere), 0);
}
