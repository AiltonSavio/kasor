//! `settle_legacy` (ticket 116): the Custody sells the Card through mainnet's real `cc_buyback`. Token Metadata moves
//! it to the Quote's destination, the emptied token account closes to the policy's rent destination, `cc_buyback` pays
//! the Custody, and the Pool is repaid first.
mod common;

use common::*;
use solana_sdk::{instruction::Instruction, pubkey::Pubkey, signature::Signer};

#[test]
fn the_players_settle_sells_the_card_and_repays_the_pool_first() {
    let mut s = legacy_drawn();
    let pool_before = s.w.h.token_balance(&pool_token());
    let rent_before = s.lamports(&s.rent_destination);
    let custody_token_rent = s.lamports(&s.k.custody_token);
    let sale = s.sale_by_player(50 * USDC);
    let logs = s.settle(&sale).expect("the Player's Settle");
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool_before + 30_300_000,
        "principal and fee first"
    );
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc),
        30 * USDC + 50 * USDC - 30_300_000,
        "the rest to the Player"
    );
    assert_eq!(
        s.card_balance(&pk(MAINNET_DESTINATION)),
        1,
        "the Card is at the Quote's destination"
    );
    assert!(
        !exists(&s.w.h, &s.k.custody_token),
        "the Custody's token account is closed"
    );
    assert_eq!(
        s.lamports(&s.rent_destination),
        rent_before + custody_token_rent,
        "its rent went to the policy's rent destination"
    );
    assert!(s.loan().is_none());
    assert_eq!(config(&s.w).outstanding_principal, 0);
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
fn a_stranger_settles_after_the_deadline_and_the_players_share_goes_to_the_claim_account() {
    let mut s = legacy_drawn();
    let pool_before = s.w.h.token_balance(&pool_token());
    let sale = s.sale_by_stranger(50 * USDC);
    s.settle(&sale).expect("the stranger's Settle");
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before + 30_300_000);
    assert_eq!(
        s.w.h
            .token_balance(&claim_token_address(&s.player.pubkey())),
        50 * USDC - 30_300_000
    );
    assert_eq!(s.card_balance(&pk(MAINNET_DESTINATION)), 1);
}

#[test]
fn a_stranger_cannot_settle_before_the_deadline() {
    let mut s = legacy_drawn();
    let stranger = s.funded(5_000_000_000);
    let again = solana_sdk::signature::Keypair::from_bytes(&stranger.to_bytes()).unwrap();
    let sale = PnftSale::new(stranger, again, 50 * USDC);
    assert_refused(
        s.settle(&sale),
        "OnlyPlayerBeforeDeadline",
        "before the Deadline",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
}

#[test]
fn a_price_below_the_debt_is_refused() {
    let mut s = legacy_drawn();
    let sale = s.sale_by_player(30 * USDC);
    assert_refused(
        s.settle(&sale),
        "PriceBelowDebt",
        "30 USDC against 30.3 owed",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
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
    let quote = {
        let mut q = sale.quote();
        q.destination_owner = pk(MAINNET_DESTINATION);
        q
    };
    let settle = &ixs[2];
    let a = SettleKeys {
        caller: s.player.pubkey(),
        payer: s.player.pubkey(),
        player: s.player.pubkey(),
        destination_owner: pk(MAINNET_DESTINATION),
        rent_destination: s.rent_destination,
        quote_marker: settle.accounts[19].pubkey,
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
    sale: &PnftSale,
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
    let sale = PnftSale::new(stranger, other, 50 * USDC);
    let ixs = s.settle_ixs(&sale);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "PayerNotCaller",
        "a payer that is not the stranger",
    );
}

#[test]
fn a_policy_account_at_another_address_is_refused() {
    let mut s = legacy_drawn();
    let copy = s.copy_account(&pk(POLICY));
    let sale = s.sale_by_player(50 * USDC);
    let mut ixs = s.settle_ixs(&sale);
    replace_account(&mut ixs[2], &pk(POLICY), copy);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "PolicyAddressMismatch",
        "a copy of the policy",
    );
}

#[test]
fn a_receipt_account_that_is_not_the_custodys_associated_one_is_refused() {
    let mut s = legacy_drawn();
    let (other, custody) = (Pubkey::new_unique(), s.k.custody);
    // PATCHED: an empty USDC account of the Custody's at another address.
    set_token_account(&mut s.w.h.svm, &other, &pk(USDC_MINT), &custody, 0);
    let sale = s.sale_by_player(50 * USDC);
    let mut ixs = s.settle_ixs(&sale);
    replace_account(&mut ixs[2], &custody_token_address(&s.k.mint), other);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongCustodyToken",
        "a receipt at another address",
    );
}

#[test]
fn a_pool_account_that_is_not_the_pools_associated_one_is_refused() {
    let mut s = legacy_drawn();
    let other = Pubkey::new_unique();
    // PATCHED: an empty USDC account owned by the Pool's authority at another address.
    set_token_account(&mut s.w.h.svm, &other, &pk(USDC_MINT), &pool_authority(), 0);
    let sale = s.sale_by_player(50 * USDC);
    let mut ixs = s.settle_ixs(&sale);
    replace_account(&mut ixs[2], &pool_token(), other);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongPoolToken",
        "a pool account at another address",
    );
    assert_eq!(s.w.h.token_balance(&other), 0);
}

#[test]
fn a_pool_account_at_the_right_address_but_owned_by_someone_else_is_refused() {
    let mut s = legacy_drawn();
    let thief = Pubkey::new_unique();
    // PATCHED: the Pool's account names another owner.
    s.w.h
        .patch(&pool_token(), |d| d[32..64].copy_from_slice(thief.as_ref()));
    let sale = s.sale_by_player(50 * USDC);
    let ixs = s.settle_ixs(&sale);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongPoolToken",
        "a pool account of another owner",
    );
}

#[test]
fn a_usdc_account_of_another_owner_is_refused_as_the_players_destination() {
    let mut s = legacy_drawn();
    let (other, thief) = (Pubkey::new_unique(), Pubkey::new_unique());
    // PATCHED: an empty USDC account of someone else's.
    set_token_account(&mut s.w.h.svm, &other, &pk(USDC_MINT), &thief, 0);
    let mut sale = s.sale_by_player(50 * USDC);
    sale.player_destination = Some(Some(other));
    let ixs = s.settle_ixs(&sale);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongPlayerDestination",
        "another owner's USDC account",
    );
    assert_eq!(s.w.h.token_balance(&other), 0);
}

#[test]
fn another_program_in_cc_buybacks_place_is_refused() {
    let mut s = legacy_drawn();
    let sale = s.sale_by_player(50 * USDC);
    let mut ixs = s.settle_ixs(&sale);
    replace_account(&mut ixs[2], &pk(CC_PROGRAM), pk(CORE_PROGRAM));
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongCcProgram",
        "another program as cc_buyback",
    );
}

#[test]
fn a_stranger_cannot_send_the_players_share_to_an_account_that_is_not_the_claim_account() {
    let mut s = legacy_drawn();
    let sale = s.sale_by_stranger(50 * USDC);
    let (own, stranger) = (Pubkey::new_unique(), sale.caller.pubkey());
    // PATCHED: an empty USDC account of the stranger's, offered in the Claim account's place.
    set_token_account(&mut s.w.h.svm, &own, &pk(USDC_MINT), &stranger, 0);
    let mut ixs = s.settle_ixs(&sale);
    replace_account(&mut ixs[2], &claim_token_address(&s.player.pubkey()), own);
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongClaimToken",
        "the stranger's own account as the Claim account",
    );
    assert_eq!(s.w.h.token_balance(&own), 0);
}

#[test]
fn a_usdc_account_of_the_claim_authority_at_another_address_is_refused() {
    let mut s = legacy_drawn();
    let sale = s.sale_by_stranger(50 * USDC);
    let elsewhere = Pubkey::new_unique();
    // PATCHED: a USDC account the Player's claim authority owns, but not the associated one `claim` pays out of.
    set_token_account(
        &mut s.w.h.svm,
        &elsewhere,
        &pk(USDC_MINT),
        &claim_authority_address(&s.player.pubkey()),
        0,
    );
    let mut ixs = s.settle_ixs(&sale);
    replace_account(
        &mut ixs[2],
        &claim_token_address(&s.player.pubkey()),
        elsewhere,
    );
    refused_settle(
        &mut s,
        &sale,
        &ixs,
        "WrongClaimToken",
        "a claim authority's account at a non-associated address",
    );
    assert_eq!(s.w.h.token_balance(&elsewhere), 0);
}
