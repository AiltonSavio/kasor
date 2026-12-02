//! Ticket 116: each entry point serves one standard of Card. Every legacy instruction refuses a Core or pNFT Loan, and the
//! Core and pNFT instructions refuse a legacy Loan, by name (`WrongCardStandard`) and before any Card or USDC moves. The
//! legacy Draw of a pNFT Loan is in `legacy_draw.rs` (`a_loan_of_another_standard_is_refused`) and the pNFT Settle of a
//! legacy Loan in `legacy_settle.rs`.
mod common;

use common::*;
use solana_sdk::signature::{Keypair, Signer};

fn legacy_keys_for(
    mint: solana_sdk::pubkey::Pubkey,
    player: &solana_sdk::pubkey::Pubkey,
) -> LegacyKeys {
    let metadata = card_margin::pnft_asset::metadata_address(&mint);
    let edition = card_margin::pnft_asset::edition_address(&mint);
    LegacyKeys::new(mint, metadata, edition, player)
}

#[test]
fn the_legacy_exits_refuse_a_pnft_loan() {
    let mut p = pnft_drawn();
    let k = LegacyKeys::new(p.k.mint, p.k.metadata, p.k.edition, &p.player.pubkey());
    let player = p.player_key();
    let reclaim = reclaim_legacy_ix(&k, &player.pubkey(), 1, Some(&p.player_usdc));
    assert_refused(
        p.w.h.send_logs(&player, &[], &[budget(), reclaim]),
        "WrongCardStandard",
        "reclaim_legacy of a pNFT Loan",
    );

    let sale = p.sale_by_player(50 * USDC);
    let mut ixs = p.settle_ixs(&sale);
    let quote = sale.quote();
    let keys = SettleKeys {
        caller: player.pubkey(),
        payer: player.pubkey(),
        player: player.pubkey(),
        destination_owner: quote.destination_owner,
        rent_destination: p.rent_destination,
        quote_marker: ixs[2].accounts[23].pubkey,
        player_destination: Some(p.player_usdc),
    };
    ixs[2] = settle_legacy_ix(&k, &keys, 1, &quote);
    assert_refused(
        p.w.h.send_logs(&player, &[], &ixs),
        "WrongCardStandard",
        "settle_legacy of a pNFT Loan",
    );

    let at = p.opening();
    p.w.h.set_time(at);
    let caller = p.funded(1_000_000_000);
    let forfeit = forfeit_legacy_ix(&k, &caller.pubkey(), &p.w.treasury.pubkey(), 1);
    assert_refused(
        p.w.h.send_logs(&caller, &[], &[budget(), forfeit]),
        "WrongCardStandard",
        "forfeit_legacy of a pNFT Loan",
    );
    assert!(p.loan().is_some(), "the pNFT Loan is still open");
}

#[test]
fn the_pnft_exits_refuse_a_legacy_loan() {
    let mut s = legacy_drawn();
    let mut keys = Keys::new(s.k.mint, s.k.metadata, s.k.edition, &s.player.pubkey());
    keys.rule_set = None;
    let player = s.player_key();
    let reclaim = reclaim_pnft_ix(&keys, &player.pubkey(), 1, Some(&s.player_usdc));
    assert_refused(
        s.w.h.send_logs(&player, &[], &[budget(), reclaim]),
        "WrongCardStandard",
        "reclaim_pnft of a legacy Loan",
    );

    let at = s.opening();
    s.w.h.set_time(at);
    let caller = s.funded(1_000_000_000);
    let forfeit = forfeit_pnft_ix(&keys, &caller.pubkey(), &s.w.treasury.pubkey(), 1);
    assert_refused(
        s.w.h.send_logs(&caller, &[], &[budget(), forfeit]),
        "WrongCardStandard",
        "forfeit_pnft of a legacy Loan",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1, "the Card stays in Custody");
}

#[test]
fn the_core_reclaim_refuses_a_legacy_loan_and_the_legacy_reclaim_a_core_loan() {
    let mut s = legacy_deposited();
    let player = s.player_key();
    let ix = reclaim_ix(&player.pubkey(), &s.k.mint, &pk(COLLECTION), 1);
    assert_refused(
        s.w.h.send_logs(&player, &[], &[budget(), ix]),
        "WrongCardStandard",
        "the Core reclaim of a legacy Loan",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);

    let mut core = setup();
    let core_player = Keypair::from_bytes(&core.player.to_bytes()).unwrap();
    let k = legacy_keys_for(core.card, &core_player.pubkey());
    let ix = reclaim_legacy_ix(&k, &core_player.pubkey(), 1, None);
    assert_refused(
        core.w.h.send_logs(&core_player, &[], &[budget(), ix]),
        "WrongCardStandard",
        "reclaim_legacy of a Core Loan",
    );
    assert!(
        loan(&core.w, &core.card).is_some(),
        "the Core Loan is still open"
    );
}

#[test]
fn the_core_settle_refuses_a_legacy_loan() {
    let mut s = legacy_drawn();
    let player = s.player_key();
    let accounts = SettleAccounts {
        caller: player.pubkey(),
        player: player.pubkey(),
        card: s.k.mint,
        collection: pk(COLLECTION),
        destination: pk(MAINNET_DESTINATION),
        quote_marker: solana_sdk::pubkey::Pubkey::new_unique(),
        player_destination: Some(s.player_usdc),
    };
    let ix = settle_ix(&accounts, 1, quote_args(50 * USDC));
    assert_refused(
        s.w.h.send_logs(&player, &[], &[budget(), ix]),
        "WrongCardStandard",
        "the Core settle of a legacy Loan",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
    assert!(s.loan().is_some(), "the legacy Loan is still open");
}

#[test]
fn the_core_forfeit_refuses_a_legacy_loan() {
    let mut s = legacy_drawn();
    let at = s.opening();
    s.w.h.set_time(at);
    let caller = s.funded(1_000_000_000);
    let ix = forfeit_ix(
        &caller.pubkey(),
        &s.player.pubkey(),
        &s.k.mint,
        &pk(COLLECTION),
        &s.w.treasury.pubkey(),
        1,
    );
    assert_refused(
        s.w.h.send_logs(&caller, &[], &[budget(), ix]),
        "WrongCardStandard",
        "the Core forfeit of a legacy Loan",
    );
    assert_eq!(s.card_balance(&s.k.custody), 1);
    assert!(s.loan().is_some(), "the legacy Loan is still open");
}

#[test]
fn the_core_draw_refuses_a_legacy_loan() {
    let mut s = legacy_deposited();
    let player = s.player_key();
    let attestor = Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap();
    let ix = draw_ix(
        &player.pubkey(),
        &s.w.attestor,
        &s.k.mint,
        &pk(COLLECTION),
        &s.player_usdc,
        card_margin::instruction::Draw {
            expected_loan_number: 1,
            terms_version: card_margin::state::LOAN_VERSION,
            max_fee: u64::MAX,
            min_deadline: i64::MIN,
            principal: 30 * USDC,
            quote: quote_args(50 * USDC),
            window_end: NOW + 72 * HOUR,
            ed25519_ix_index: 0,
        },
    );
    assert_refused(
        s.w.h.send_logs(&player, &[&attestor], &[budget(), ix]),
        "WrongCardStandard",
        "the Core draw of a legacy Loan",
    );
    assert_eq!(s.w.h.token_balance(&s.player_usdc), 0, "nothing lent");
    assert_eq!(
        s.loan().unwrap().state,
        card_margin::state::LoanState::Deposited
    );
}

fn a_core_loan_and_the_legacy_keys_of_its_card() -> (Setup, Keypair, LegacyKeys) {
    let core = drawn();
    let player = Keypair::from_bytes(&core.player.to_bytes()).unwrap();
    let k = legacy_keys_for(core.card, &player.pubkey());
    (core, player, k)
}

fn assert_core_loan_open(core: &Setup) {
    assert!(
        loan(&core.w, &core.card).is_some(),
        "the Core Loan is still open"
    );
}

#[test]
fn the_legacy_settle_refuses_a_core_loan() {
    let (mut core, player, k) = a_core_loan_and_the_legacy_keys_of_its_card();
    let quote = quote_args(50 * USDC);
    let keys = SettleKeys {
        caller: player.pubkey(),
        payer: player.pubkey(),
        player: player.pubkey(),
        destination_owner: quote.destination_owner,
        rent_destination: solana_sdk::pubkey::Pubkey::new_unique(),
        quote_marker: solana_sdk::pubkey::Pubkey::new_unique(),
        player_destination: Some(core.player_token),
    };
    let settle = settle_legacy_ix(&k, &keys, 1, &quote);
    assert_refused(
        core.w.h.send_logs(&player, &[], &[budget(), settle]),
        "WrongCardStandard",
        "settle_legacy of a Core Loan",
    );
    assert_core_loan_open(&core);
}

#[test]
fn the_legacy_forfeit_refuses_a_core_loan() {
    let (mut core, player, k) = a_core_loan_and_the_legacy_keys_of_its_card();
    let forfeit = forfeit_legacy_ix(&k, &player.pubkey(), &core.w.treasury.pubkey(), 1);
    assert_refused(
        core.w.h.send_logs(&player, &[], &[budget(), forfeit]),
        "WrongCardStandard",
        "forfeit_legacy of a Core Loan",
    );
    assert_core_loan_open(&core);
}

#[test]
fn the_legacy_draw_refuses_a_core_loan() {
    let (mut core, player, k) = a_core_loan_and_the_legacy_keys_of_its_card();
    let attestor = Keypair::from_bytes(&core.w.attestor_key.to_bytes()).unwrap();
    let draw = draw_legacy_ix(
        &k,
        &core.w.attestor,
        &core.player_token,
        1,
        30 * USDC,
        &quote_args(50 * USDC),
        NOW + 72 * HOUR,
        0,
    );
    assert_refused(
        core.w.h.send_logs(&player, &[&attestor], &[budget(), draw]),
        "WrongCardStandard",
        "draw_legacy of a Core Loan",
    );
    assert_core_loan_open(&core);
}
