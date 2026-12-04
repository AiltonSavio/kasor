mod common;

use common::split::*;
use common::*;
use kasor::state::SplitState;
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

fn delivered(terms: kasor::state::SplitTerms) -> (Splits, Vec<Keypair>, TokenCard) {
    let (mut s, players) = paid_split(terms);
    let card = deliver_legacy(&mut s.w, &split_address(0));
    (s, players, card)
}

fn as_server(s: &mut Splits, ixs: &[Instruction]) -> Result<(), String> {
    let mut all = vec![compute_budget_ix(400_000)];
    all.extend_from_slice(ixs);
    s.w.h.send(&s.server, &[], &all)
}

fn confirm(s: &mut Splits, card: &TokenCard, winner: &Pubkey, answer: u8) -> Result<(), String> {
    let ix = confirm_delivery_legacy_ix(&s.server.pubkey(), 0, card, winner, answer, None, 0);
    as_server(s, &[ix])
}

fn split_token(card: &TokenCard) -> Pubkey {
    ata(&split_address(0), &card.mint)
}

fn assert_still_paid(s: &Splits, card: &TokenCard) {
    assert_eq!(pack_split(&s.w, 0).state, SplitState::Paid);
    assert_eq!(
        s.w.h.token_balance(&split_token(card)),
        1,
        "the Card stays with the split"
    );
    assert_eq!(split_config(&s.w).in_flight, 25 * USDC);
}

fn patch_metadata(s: &mut Splits, card: &TokenCard, f: impl FnOnce(&mut Vec<u8>, MetadataOffsets)) {
    s.w.h.patch(&card.metadata, |d| {
        let o = metadata_offsets(d);
        f(d, o)
    });
}

#[test]
fn a_legacy_pull_goes_to_the_holder_of_the_true_answer_and_the_split_then_closes() {
    let (mut s, players, card) = delivered(attested_terms());
    let ben = players[1].pubkey();
    let server = s.server.pubkey();
    let returned = lamports_of(&s.w.h, &split_token(&card));
    let before = lamports_of(&s.w.h, &server);

    confirm(&mut s, &card, &ben, 1).unwrap();

    let ben_token = ata(&ben, &card.mint);
    assert_eq!(s.w.h.token_balance(&ben_token), 1, "the Card is Ben's");
    assert!(
        !exists(&s.w.h, &split_token(&card)),
        "the split's token account is closed"
    );
    assert_eq!(
        lamports_of(&s.w.h, &server),
        before - SIGNATURE_FEE - lamports_of(&s.w.h, &ben_token) + returned,
        "the server paid for Ben's token account and took back the split's"
    );
    assert_eq!(s.w.h.token_balance(&reimburse_pool()), 500 * USDC);
    assert_eq!(split_config(&s.w).in_flight, 0);
    let split = pack_split(&s.w, 0);
    assert_eq!(split.state, SplitState::Done);
    assert_eq!(split.card, card.mint);
    assert_eq!(split.true_answer, 1);

    let ana = players[0].pubkey();
    s.w.h
        .send(&s.server, &[], &[close_split_ix(&server, 0, &ana)])
        .unwrap();
    assert!(closed(&s.w, &split_address(0)), "the split is closed");
}

#[test]
fn a_value_answer_on_a_legacy_card_must_agree_with_collector_crypts_quote_for_that_card() {
    let (mut s, players, card) = delivered(tier_terms());
    let (ben, carla) = (players[1].pubkey(), players[2].pubkey());
    let server = s.server.pubkey();
    let (quote, ed) = split_quote_for(&s.w, 0, &card.mint, 35_700_000);
    let with_quote = |winner: &Pubkey, answer: u8, quote| {
        confirm_delivery_legacy_ix(&server, 0, &card, winner, answer, Some(quote), 1)
    };
    refused(
        as_server(&mut s, &[ed.clone(), with_quote(&carla, 2, quote.clone())]),
        "AnswerOutOfRange",
        "Rare named for an Uncommon Card",
    );
    let (other, other_ed) = split_quote_for(&s.w, 0, &pk(CARD), 35_700_000);
    refused(
        as_server(&mut s, &[other_ed, with_quote(&ben, 1, other)]),
        "QuoteMessageMismatch",
        "a Quote for another Card",
    );
    assert_still_paid(&s, &card);
    as_server(&mut s, &[ed, with_quote(&ben, 1, quote)]).unwrap();
    assert_eq!(s.w.h.token_balance(&ata(&ben, &card.mint)), 1);
}

#[test]
fn a_legacy_confirmation_is_refused_for_another_holder_or_another_destination() {
    let (mut s, players, card) = delivered(attested_terms());
    let (ana, ben) = (players[0].pubkey(), players[1].pubkey());
    refused(
        confirm(&mut s, &card, &ana, 1),
        "NotTheHolder",
        "Ben's answer sent to Ana",
    );
    let mut ix = confirm_delivery_legacy_ix(&s.server.pubkey(), 0, &card, &ben, 1, None, 0);
    replace_account(&mut ix, &ata(&ben, &card.mint), ata(&ana, &card.mint));
    refused(
        as_server(&mut s, &[ix]),
        "WrongDestinationToken",
        "Ben named, Ana's token account given",
    );
    assert_still_paid(&s, &card);
}

#[test]
fn a_legacy_card_the_split_does_not_hold_or_that_is_frozen_is_refused() {
    let (mut s, players) = paid_split(attested_terms());
    let ben = players[1].pubkey();
    let card = deliver_legacy(&mut s.w, &ben);
    refused(
        confirm(&mut s, &card, &ben, 1),
        "CardNotHeldBySplit",
        "a Card Ben already holds",
    );

    let (mut s, players, card) = delivered(attested_terms());
    s.w.h.freeze_token(&split_token(&card));
    refused(
        confirm(&mut s, &card, &players[1].pubkey(), 1),
        "LegacyCardFrozen",
        "a frozen Card",
    );
}

#[test]
fn a_legacy_card_outside_collector_crypts_verified_collection_is_refused() {
    let (mut s, players, card) = delivered(attested_terms());
    patch_metadata(&mut s, &card, |d, o| {
        d[o.collection + 2..o.collection + 34].copy_from_slice(Pubkey::new_unique().as_ref())
    });
    refused(
        confirm(&mut s, &card, &players[1].pubkey(), 1),
        "LegacyCollectionMismatch",
        "another collection",
    );
    let (mut s, players, card) = delivered(attested_terms());
    patch_metadata(&mut s, &card, |d, o| d[o.collection + 1] = 0);
    refused(
        confirm(&mut s, &card, &players[1].pubkey(), 1),
        "LegacyCollectionMismatch",
        "an unverified collection",
    );
    assert_still_paid(&s, &card);
}

#[test]
fn a_core_asset_or_a_pnft_named_to_the_legacy_confirmation_is_refused() {
    let (mut s, players, legacy) = delivered(attested_terms());
    let ben = players[1].pubkey();
    s.w.h.place_card(&split_address(0));
    let core = TokenCard {
        mint: pk(CARD),
        ..legacy
    };
    refused(
        confirm(&mut s, &core, &ben, 1),
        "WrongLegacyAccount",
        "the Core Card as the Legacy NFT's mint",
    );
    assert_still_paid(&s, &legacy);

    let (mut s, players) = paid_split(attested_terms());
    let pnft = deliver_pnft(&mut s.w, &split_address(0));
    refused(
        confirm(&mut s, &pnft, &players[1].pubkey(), 1),
        "NotALegacyNft",
        "a pNFT as a Legacy NFT",
    );
}

#[test]
fn a_legacy_card_that_arrives_after_the_reimbursement_goes_to_the_treasury_and_nowhere_else() {
    let (mut s, players) = paid_split(attested_terms());
    let card = deliver_legacy(&mut s.w, &split_address(0));
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    let release = |to: &Pubkey| release_late_legacy_ix(&caller.pubkey(), 0, &card, to);
    refused(
        s.w.h.send(&caller, &[], &[release(&treasury)]),
        "NoLateCard",
        "while the split can still be decided",
    );
    reimburse_all(&mut s, &players);
    refused(
        s.w.h.send(&caller, &[], &[release(&players[1].pubkey())]),
        "WrongTreasury",
        "to a holder",
    );
    s.w.h.send(&caller, &[], &[release(&treasury)]).unwrap();
    assert_eq!(
        s.w.h.token_balance(&ata(&treasury, &card.mint)),
        1,
        "the late Card is Kasor's"
    );
    assert!(!exists(&s.w.h, &split_token(&card)));
}
