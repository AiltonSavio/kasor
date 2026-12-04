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
    let card = deliver_pnft(&mut s.w, &split_address(0));
    (s, players, card)
}

fn as_server(s: &mut Splits, ixs: &[Instruction]) -> Result<(), String> {
    let mut all = vec![budget()];
    all.extend_from_slice(ixs);
    s.w.h.send(&s.server, &[], &all)
}

fn confirm(s: &mut Splits, card: &TokenCard, winner: &Pubkey, answer: u8) -> Result<(), String> {
    let ix = confirm_delivery_pnft_ix(&s.server.pubkey(), 0, card, winner, answer, None, 0);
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
        "the pNFT stays with the split"
    );
    assert_eq!(split_config(&s.w).in_flight, 25 * USDC);
}

#[test]
fn a_pnft_pull_goes_to_the_holder_of_the_true_answer_and_the_split_then_closes() {
    let (mut s, players, card) = delivered(attested_terms());
    let ben = players[1].pubkey();
    let server = s.server.pubkey();
    let source = split_token(&card);
    let source_record = token_record(&card.mint, &source);
    let returned = lamports_of(&s.w.h, &source) + lamports_of(&s.w.h, &source_record);
    let before = lamports_of(&s.w.h, &server);

    confirm(&mut s, &card, &ben, 1).unwrap();

    let ben_token = ata(&ben, &card.mint);
    assert_eq!(s.w.h.token_balance(&ben_token), 1, "the pNFT is Ben's");
    assert!(
        !exists(&s.w.h, &source) && !exists(&s.w.h, &source_record),
        "the split's token account and TokenRecord are closed"
    );
    let created = lamports_of(&s.w.h, &ben_token)
        + lamports_of(&s.w.h, &token_record(&card.mint, &ben_token));
    assert_eq!(
        lamports_of(&s.w.h, &server),
        before - SIGNATURE_FEE - created + returned,
        "the server paid for Ben's accounts and took back the split's"
    );
    assert_eq!(
        s.w.h.token_balance(&reimburse_pool()),
        500 * USDC,
        "the backing went back to Kasor's pool"
    );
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
fn a_value_answer_on_a_pnft_must_agree_with_collector_crypts_quote_for_that_pnft() {
    let (mut s, players, card) = delivered(tier_terms());
    let (ben, carla) = (players[1].pubkey(), players[2].pubkey());
    let server = s.server.pubkey();
    let (quote, ed) = split_quote_for(&s.w, 0, &card.mint, 35_700_000);
    let with_quote = |winner: &Pubkey, answer: u8, quote| {
        confirm_delivery_pnft_ix(&server, 0, &card, winner, answer, Some(quote), 1)
    };
    refused(
        as_server(&mut s, &[ed.clone(), with_quote(&carla, 2, quote.clone())]),
        "AnswerOutOfRange",
        "Rare named for an Uncommon Card",
    );
    refused(
        confirm(&mut s, &card, &ben, 1),
        "QuoteRequired",
        "a value answer with no Quote",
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
fn a_pnft_confirmation_is_refused_for_another_holder_or_another_destination() {
    let (mut s, players, card) = delivered(attested_terms());
    let (ana, ben) = (players[0].pubkey(), players[1].pubkey());
    refused(
        confirm(&mut s, &card, &ana, 1),
        "NotTheHolder",
        "Ben's answer sent to Ana",
    );
    let mut ix = confirm_delivery_pnft_ix(&s.server.pubkey(), 0, &card, &ben, 1, None, 0);
    replace_account(&mut ix, &ata(&ben, &card.mint), ata(&ana, &card.mint));
    refused(
        as_server(&mut s, &[ix]),
        "WrongDestinationToken",
        "Ben named, Ana's token account given",
    );
    assert_still_paid(&s, &card);
}

#[test]
fn a_pnft_the_split_does_not_hold_or_that_carries_a_delegate_is_refused() {
    let (mut s, players) = paid_split(attested_terms());
    let ben = players[1].pubkey();
    let card = deliver_pnft(&mut s.w, &ben);
    refused(
        confirm(&mut s, &card, &ben, 1),
        "CardNotHeldBySplit",
        "a pNFT Ben already holds",
    );

    let (mut s, players, card) = delivered(attested_terms());
    let ben = players[1].pubkey();
    s.w.h.patch(&split_token(&card), |d| {
        d[72..76].copy_from_slice(&1u32.to_le_bytes());
        d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused(
        confirm(&mut s, &card, &ben, 1),
        "PnftEncumbered",
        "a delegate on the split's token account",
    );
}

#[test]
fn a_pnft_outside_collector_crypts_verified_collection_is_refused() {
    for (what, change) in [
        (
            "another collection",
            (|d: &mut Vec<u8>| {
                let at = metadata_offsets(d).collection;
                d[at + 2..at + 34].copy_from_slice(Pubkey::new_unique().as_ref());
            }) as fn(&mut Vec<u8>),
        ),
        ("an unverified collection", |d: &mut Vec<u8>| {
            let at = metadata_offsets(d).collection;
            d[at + 1] = 0;
        }),
    ] {
        let (mut s, players, card) = delivered(attested_terms());
        s.w.h.patch(&card.metadata, change);
        refused(
            confirm(&mut s, &card, &players[1].pubkey(), 1),
            "PnftCollectionMismatch",
            what,
        );
        assert_still_paid(&s, &card);
    }
}

#[test]
fn a_core_asset_or_a_legacy_nft_named_to_the_pnft_confirmation_is_refused() {
    let (mut s, players, pnft) = delivered(attested_terms());
    let ben = players[1].pubkey();
    s.w.h.place_card(&split_address(0));
    let core = TokenCard {
        mint: pk(CARD),
        ..pnft
    };
    refused(
        confirm(&mut s, &core, &ben, 1),
        "WrongPnftAccount",
        "the Core Card as the pNFT's mint",
    );
    let mut ix = confirm_delivery_ix(&s.server.pubkey(), 0, &ben, 1, None, 0);
    replace_account(&mut ix, &pk(CARD), pnft.mint);
    refused(
        as_server(&mut s, &[ix]),
        "NotACoreAsset",
        "the pNFT's mint as the Core Card",
    );
    assert_still_paid(&s, &pnft);

    let (mut s, players) = paid_split(attested_terms());
    let legacy = deliver_legacy(&mut s.w, &split_address(0));
    refused(
        confirm(&mut s, &legacy, &players[1].pubkey(), 1),
        "NotAProgrammableNft",
        "a Legacy NFT as a pNFT",
    );
}

#[test]
fn a_pnft_confirmation_is_refused_after_the_decide_window() {
    let (mut s, players, card) = delivered(attested_terms());
    s.w.h.set_time(NOW + 86_401);
    refused(
        confirm(&mut s, &card, &players[1].pubkey(), 1),
        "DecideClosed",
        "after the deadline",
    );
}

#[test]
fn a_pnft_that_arrives_after_the_reimbursement_goes_to_the_treasury_and_nowhere_else() {
    let (mut s, players) = paid_split(attested_terms());
    let card = deliver_pnft(&mut s.w, &split_address(0));
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    let release = |to: &Pubkey| release_late_pnft_ix(&caller.pubkey(), 0, &card, to);
    refused(
        s.w.h.send(&caller, &[], &[budget(), release(&treasury)]),
        "NoLateCard",
        "while the split can still be decided",
    );
    reimburse_all(&mut s, &players);
    refused(
        s.w.h
            .send(&caller, &[], &[budget(), release(&players[1].pubkey())]),
        "WrongTreasury",
        "to a holder",
    );
    s.w.h
        .send(&caller, &[], &[budget(), release(&treasury)])
        .unwrap();
    assert_eq!(
        s.w.h.token_balance(&ata(&treasury, &card.mint)),
        1,
        "the late pNFT is Kasor's"
    );
    assert!(!exists(&s.w.h, &split_token(&card)));
}
