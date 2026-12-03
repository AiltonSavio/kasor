//! `settle_legacy` (ticket 116): the Custody sells the Card through mainnet's real `cc_buyback`. Token Metadata moves
//! it to the Quote's destination, the emptied token account closes to the policy's rent destination, `cc_buyback` pays
//! the Custody, and the Pool is repaid first.
mod common;

use common::*;
use solana_sdk::{instruction::Instruction, pubkey::Pubkey, signature::Signer};

#[test]
fn the_players_settle_closes_the_custody_token_account_to_the_policys_rent_destination() {
    let mut s = legacy_drawn();
    let rent_before = s.lamports(&s.rent_destination);
    let custody_token_rent = s.lamports(&s.k.custody_token);
    let sale = s.sale_by_player(50 * USDC);
    let logs = s.settle(&sale).expect("the Player's Settle");
    assert!(
        !exists(&s.w.h, &s.k.custody_token),
        "the Custody's token account is closed"
    );
    assert_eq!(
        s.lamports(&s.rent_destination),
        rent_before + custody_token_rent,
        "its rent went to the policy's rent destination"
    );
    let size = bincode::serialize(&solana_sdk::transaction::Transaction::new_with_payer(
        &s.settle_ixs(&s.sale_by_player(50 * USDC)),
        Some(&s.player.pubkey()),
    ))
    .unwrap()
    .len();
    println!(
        "settle_legacy: {} compute units; legacy transaction without a lookup table: {size} bytes",
        program_cu(&logs)
    );
}

#[test]
fn the_rent_destination_must_be_the_policys_and_the_memo_at_most_100_bytes() {
    let mut s = legacy_drawn();
    let mut sale = s.sale_by_player(50 * USDC);
    sale.rent_destination = Some(Pubkey::new_unique());
    assert_refused(
        s.settle(&sale),
        "WrongRentDestination",
        "another rent destination",
    );

    let mut sale = s.sale_by_player(50 * USDC);
    sale.memo_len = Some(101);
    assert_refused(s.settle(&sale), "MemoTooLong", "a 101-byte memo");
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_frozen_custody_account_is_refused_by_name() {
    let mut s = legacy_drawn();
    let t = s.k.custody_token;
    // PATCHED: frozen.
    s.w.h.freeze_token(&t);
    let sale = s.sale_by_player(50 * USDC);
    assert_refused(s.settle(&sale), "LegacyCardFrozen", "frozen");
}

#[test]
fn cc_buyback_refuses_a_quote_signed_for_another_price_and_nothing_moves() {
    let mut s = legacy_drawn();
    let pool_before = s.w.h.token_balance(&pool_token());
    let mut sale = s.sale_by_player(50 * USDC);
    sale.signed_price = Some(60 * USDC);
    // `cc_buyback`\'s own refusal: the transfer and the close inside the instruction roll back.
    assert_refused(
        s.settle(&sale),
        "Ed25519MessageMismatch",
        "cc_buyback refuses",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1, "the Card stays");
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before);
    assert!(s.loan().is_some());
}

#[test]
fn a_legacy_loan_cannot_leave_through_the_pnft_settle() {
    let mut s = legacy_drawn();
    let mut keys = Keys::new(s.k.mint, s.k.metadata, s.k.edition, &s.player.pubkey());
    keys.rule_set = None;
    let sale = s.sale_by_player(50 * USDC);
    let mut ixs = s.settle_ixs(&sale);
    let quote = s.sale_quote(&sale);
    let a = SettleKeys {
        caller: s.player.pubkey(),
        payer: s.player.pubkey(),
        player: s.player.pubkey(),
        destination_owner: pk(MAINNET_DESTINATION),
        rent_destination: s.rent_destination,
        quote_marker: s.quote_marker(&sale),
        player_destination: Some(s.player_usdc),
    };
    ixs[2] = settle_pnft_ix(&keys, &a, 1, &quote);
    let player = s.player_key();
    assert_refused(
        s.w.h.send_logs(&player, &[], &ixs),
        "WrongCardStandard",
        "settle_pnft",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_frozen_destination_account_is_refused() {
    let mut s = legacy_drawn();
    let (mint, destination) = (s.k.mint, pk(MAINNET_DESTINATION));
    let token = ata(&destination, &mint);
    // PATCHED: the Quote destination's account of this mint exists, empty and frozen.
    set_token_account(&mut s.w.h.svm, &token, &mint, &destination, 0);
    s.w.h.freeze_token(&token);
    let sale = s.sale_by_player(50 * USDC);
    assert_refused(
        s.settle(&sale),
        "WrongDestinationToken",
        "a frozen destination",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

fn refused_settle(
    s: &mut LegacySetup,
    sale: &CardSale,
    ixs: &[Instruction],
    reason: &str,
    what: &str,
) {
    assert_refused(s.send_settle(sale, ixs), reason, what);
    assert_eq!(s.card_balance(&s.k.custody), 1, "{what}: the Card stays");
    assert!(s.loan().is_some(), "{what}: the Loan stays");
}

#[test]
fn a_copy_of_the_metadata_at_another_address_is_refused() {
    let mut s = legacy_drawn();
    s.use_a_copy_of_the_metadata();
    let sale = s.sale_by_player(50 * USDC);
    let ixs = s.settle_ixs(&sale);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongLegacyAccount",
        "a copy of the Metadata",
    );
}

#[test]
fn a_metadata_not_owned_by_token_metadata_is_refused() {
    let mut s = legacy_drawn();
    let metadata = s.k.metadata;
    s.set_owner(&metadata, pk(CORE_PROGRAM));
    let sale = s.sale_by_player(50 * USDC);
    let ixs = s.settle_ixs(&sale);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongLegacyAccount",
        "a Metadata of another owner",
    );
}

#[test]
fn another_program_in_token_metadatas_place_is_refused() {
    let mut s = legacy_drawn();
    let sale = s.sale_by_player(50 * USDC);
    let mut ixs = s.settle_ixs(&sale);
    replace_account(&mut ixs[2], &tm(), pk(CORE_PROGRAM));
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongTokenMetadataProgram",
        "another program in Token Metadata's place",
    );
}

#[test]
fn a_destination_that_is_not_the_quote_destinations_associated_account_is_refused() {
    let mut s = legacy_drawn();
    let (elsewhere, mint, destination) = (Pubkey::new_unique(), s.k.mint, pk(MAINNET_DESTINATION));
    // PATCHED: a clean, empty token account of the Quote's destination at another address.
    set_token_account(&mut s.w.h.svm, &elsewhere, &mint, &destination, 0);
    let sale = s.sale_by_player(50 * USDC);
    let mut ixs = s.settle_ixs(&sale);
    replace_account(&mut ixs[2], &ata(&destination, &mint), elsewhere);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongDestinationToken",
        "a destination at another address",
    );
    assert_eq!(s.w.h.token_balance(&elsewhere), 0);
}

#[test]
fn a_strangers_settle_must_be_paid_for_by_the_stranger() {
    let mut s = legacy_drawn();
    let (stranger, other) = (s.funded(5_000_000_000), s.funded(5_000_000_000));
    let at = s.loan().unwrap().deadline;
    s.w.h.set_time(at);
    let sale = CardSale::new(stranger, other, 50 * USDC);
    let ixs = s.settle_ixs(&sale);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "PayerNotCaller",
        "a payer that is not the stranger",
    );
}
