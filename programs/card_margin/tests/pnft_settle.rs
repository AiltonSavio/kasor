//! `settle_pnft`: the three direct children `TransferV1`, SPL `CloseAccount` of the emptied pNFT token account to the
//! policy's rent destination (bytes 1676..1708), and `cc_buyback::authorize_and_pay`, against the real `cc_buyback` and
//! the real Token Metadata and Auth Rules binaries. The test policy holds three different keys at 72, 104 and 1676, so a
//! wrong reader cannot pass.
mod common;

use card_margin::state::{Limits, LoanState};
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

const FLOOR: u64 = 50 * USDC;

fn player_copy(k: &Keypair) -> Keypair {
    Keypair::from_bytes(&k.to_bytes()).unwrap()
}

fn policy_key(s: &PnftSetup, at: usize) -> Pubkey {
    let data = s.w.h.svm.get_account(&pk(POLICY)).unwrap().data;
    Pubkey::new_from_array(data[at..at + 32].try_into().unwrap())
}

/// Everything that must not move when a Settle is refused: money, the Loan, the pNFT's place, the accounts it would close.
fn state_of(s: &PnftSetup) -> Vec<u64> {
    let mut v: Vec<u64> = watched(s).iter().map(|(_, k)| s.lamports(k)).collect();
    v.push(s.w.h.token_balance(&pool_token()));
    v.push(s.w.h.token_balance_or_zero(&s.player_usdc));
    v.push(
        s.w.h
            .token_balance_or_zero(&claim_token_address(&s.player.pubkey())),
    );
    v.push(s.w.h.token_balance_or_zero(&s.k.custody_token));
    v.push(
        s.w.h
            .token_balance_or_zero(&ata(&pk(DESTINATION_OWNER), &s.k.mint)),
    );
    v.push(s.loan().map_or(0, |l| l.principal));
    v.extend(config_bytes(&s.w).iter().map(|b| *b as u64));
    v
}

/// A refused Settle costs its signers the fee and nothing else: the transaction's fee payer pays one signature for each
/// signer and one for the Ed25519 verification, and the other signer's balance does not move at all.
fn assert_only_the_fee_was_paid(
    s: &PnftSetup,
    sale: &PnftSale,
    caller_before: u64,
    payer_before: u64,
    what: &str,
) {
    let (caller, payer) = (sale.caller.pubkey(), sale.payer.pubkey());
    let signers = if caller == payer { 1 } else { 2 };
    let fee = (signers + 1) * SIGNATURE_FEE;
    if caller == payer {
        assert_eq!(
            s.lamports(&caller),
            caller_before - fee,
            "{what}: the caller-payer paid only the fee"
        );
    } else if sale.payer_pays_fee {
        assert_eq!(
            s.lamports(&payer),
            payer_before - fee,
            "{what}: the payer paid only the fee"
        );
        assert_eq!(
            s.lamports(&caller),
            caller_before,
            "{what}: the caller paid nothing"
        );
    } else {
        assert_eq!(
            s.lamports(&caller),
            caller_before - fee,
            "{what}: the caller paid only the fee"
        );
        assert_eq!(
            s.lamports(&payer),
            payer_before,
            "{what}: the payer paid nothing"
        );
    }
}

fn refused(s: &mut PnftSetup, sale: &PnftSale, reason: &str, what: &str) {
    let before = state_of(s);
    let (caller_before, payer_before) = (
        s.lamports(&sale.caller.pubkey()),
        s.lamports(&sale.payer.pubkey()),
    );
    let result = s.settle(sale);
    assert_refused(result, reason, what);
    let after = state_of(s);
    assert_only_the_fee_was_paid(s, sale, caller_before, payer_before, what);
    assert_eq!(before.len(), after.len());
    let watched_names = watched(s);
    for (i, (b, a)) in before.iter().zip(after.iter()).enumerate() {
        let name: &str = watched_names.get(i).map_or("other state", |(n, _)| *n);
        if name == "player" && sale.caller.pubkey() == s.player.pubkey() {
            continue;
        }
        assert_eq!(b, a, "{what}: {name} is unchanged");
    }
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn, "{what}");
    assert_eq!(
        s.w.h.token_balance(&s.k.custody_token),
        1,
        "{what}: the pNFT stays in the Custody"
    );
}

#[test]
fn the_player_settles_and_every_lamport_is_accounted_for() {
    let mut s = pnft_drawn();
    let (player, k) = (s.player.pubkey(), s.k.clone());
    let destination = pk(DESTINATION_OWNER);
    let destination_token = ata(&destination, &k.mint);
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let before = s.lamports(&player);
    let rent_before = s.lamports(&s.rent_destination);
    let pool_before = s.w.h.token_balance(&pool_token());
    let usdc_before = s.w.h.token_balance(&s.player_usdc);

    let sale = s.sale_by_player(FLOOR);
    let logs = s.settle(&sale).expect("the Player's Settle");
    println!("CU settle_pnft by the Player: {}", program_cu(&logs));

    assert!(s.loan().is_none(), "the Loan is closed");
    assert_eq!(
        s.w.h.token_balance(&destination_token),
        1,
        "the pNFT reached Collector Crypt's account"
    );
    assert!(
        !exists(&s.w.h, &k.custody_token),
        "the Custody's emptied token account is closed"
    );
    assert!(
        !exists(&s.w.h, &k.custody_record),
        "the Custody's TokenRecord is closed"
    );
    assert!(
        !exists(&s.w.h, &custody_token_address(&k.mint)),
        "the receipt account is closed"
    );
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool_before + DEBT,
        "the Pool got exactly the debt"
    );
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc),
        usdc_before + FLOOR - DEBT,
        "the Player's side got the rest"
    );
    assert_eq!(config(&s.w).outstanding_principal, 0);
    assert_eq!(
        s.lamports(&s.rent_destination),
        rent_before + TOKEN_ACCOUNT_RENT,
        "the emptied token account's rent went to the key at bytes 1676..1708 of the policy"
    );
    // The Player is caller and payer: one transaction signature and the Ed25519 verification, which is charged like a
    // signature; the Loan's rent in; the Custody's record refunded; the destination's
    // token account and TokenRecord paid for. The receipt account was created and closed by the caller: nothing.
    assert_eq!(
        s.lamports(&player),
        before - 2 * SIGNATURE_FEE + loan_rent + NEW_RECORD_RENT
            - TOKEN_ACCOUNT_RENT
            - NEW_RECORD_RENT,
        "the Player's lamports, exactly"
    );
    assert_eq!(
        s.lamports(&token_record(&k.mint, &destination_token)),
        NEW_RECORD_RENT
    );
}

#[test]
fn a_pnft_drawn_at_the_95_percent_ceiling_settles_at_the_signed_price() {
    // USDC base units; the same amounts as the Core cases in settle.rs, through `draw_pnft` and `settle_pnft`.
    for (price, principal, fee_bps, fee, remainder) in [
        (50 * USDC, 47_500_000, 0, 0, 2_500_000),
        (50 * USDC, 47_500_000, 105, 498_750, 2_001_250),
        (21, 19, 100, 1, 1),
        (20, 19, 105, 1, 0),
    ] {
        let mut s = pnft_deposited();
        let limits = Limits {
            max_draw_bps: 9_500,
            fee_bps,
            min_draw: 1,
            ..default_limits()
        };
        let ix = update_config_ix(&s.w.admin.pubkey(), s.w.attestor, limits);
        s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
        let mut d = PnftDraw {
            principal: principal + 1,
            price,
            ..PnftDraw::valid()
        };
        assert_refused(
            s.draw(&d),
            "AboveShareLimit",
            "one base unit above the share",
        );
        d.principal = principal;
        s.draw(&d).expect("a Draw of the whole share");
        let l = s.loan().unwrap();
        assert_eq!((l.principal, l.fee), (principal, fee));
        let pool = s.w.h.token_balance(&pool_token());
        let usdc = s.w.h.token_balance(&s.player_usdc);
        let sale = s.sale_by_player(price);
        s.settle(&sale).expect("the Player's Settle");
        assert_eq!(s.w.h.token_balance(&pool_token()) - pool, principal + fee);
        assert_eq!(s.w.h.token_balance(&s.player_usdc) - usdc, remainder);
        assert!(s.loan().is_none());
        assert_eq!(config(&s.w).outstanding_principal, 0);
    }
}

/// Token Metadata's own reader, in the real binary, moves a Card whose Custody record is in the older 47-byte form.
#[test]
fn a_card_whose_custody_record_has_47_bytes_is_settled_through_token_metadata() {
    let mut s = pnft_drawn();
    let record = s.k.custody_record;
    s.w.h.patch(&record, |d| d.truncate(47));
    assert_eq!(s.w.h.svm.get_account(&record).unwrap().data.len(), 47);
    let sale = s.sale_by_player(FLOOR);
    s.settle(&sale).expect("a 47-byte Custody record settles");
    assert!(s.loan().is_none());
    assert_eq!(
        s.w.h.token_balance(&ata(&pk(DESTINATION_OWNER), &s.k.mint)),
        1
    );
}

#[test]
fn another_wallet_may_pay_for_the_players_own_settle() {
    let mut s = pnft_drawn();
    let (player, k) = (s.player.pubkey(), s.k.clone());
    let payer = s.funded(5_000_000_000);
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let (player_before, payer_before) = (s.lamports(&player), s.lamports(&payer.pubkey()));
    let mut sale = s.sale_by_player(FLOOR);
    sale.payer = Keypair::from_bytes(&payer.to_bytes()).unwrap();
    s.settle(&sale)
        .expect("the Player's Settle with another payer");
    // The caller (the Player) is the fee payer with two signatures and the Ed25519 verification; the other wallet receives the Custody's record and
    // pays for the destination's token account and record.
    assert_eq!(
        s.lamports(&player),
        player_before - 3 * SIGNATURE_FEE + loan_rent
    );
    assert_eq!(
        s.lamports(&payer.pubkey()),
        payer_before + NEW_RECORD_RENT - TOKEN_ACCOUNT_RENT - NEW_RECORD_RENT
    );
}

#[test]
fn a_stranger_settles_after_the_deadline_and_the_players_share_goes_to_the_claim_account() {
    let mut s = pnft_drawn();
    let (player, k) = (s.player.pubkey(), s.k.clone());
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let player_before = s.lamports(&player);
    let sale = s.sale_by_stranger(FLOOR);
    let stranger = sale.caller.pubkey();
    let stranger_before = s.lamports(&stranger);
    let logs = s
        .settle(&sale)
        .expect("a stranger's Settle after the Deadline");
    println!("CU settle_pnft by a stranger: {}", program_cu(&logs));
    assert_eq!(
        s.w.h.token_balance(&claim_token_address(&player)),
        FLOOR - DEBT
    );
    assert_eq!(
        s.lamports(&player),
        player_before + loan_rent,
        "the Player is credited the Loan's rent only"
    );
    assert_eq!(
        s.lamports(&stranger),
        stranger_before - 2 * SIGNATURE_FEE - TOKEN_ACCOUNT_RENT,
        "the stranger pays the fee and the destination's token account; the record refund and the new record cancel"
    );
}

#[test]
fn an_executable_player_is_credited_only_the_loans_rent_at_a_strangers_settle() {
    for receipt_exists in [false, true] {
        let mut s = pnft_drawn();
        let (player, k) = (s.player.pubkey(), s.k.clone());
        let loan_rent = s.lamports(&loan_address(&k.mint));
        let receipt = custody_token_address(&k.mint);
        if receipt_exists {
            set_token_account(&mut s.w.h.svm, &receipt, &pk(USDC_MINT), &k.custody, 0);
        }
        let sale = s.sale_by_stranger(FLOOR);
        let stranger = sale.caller.pubkey();
        s.make_executable(&player);
        let (before, stranger_before) = (s.lamports(&player), s.lamports(&stranger));
        s.settle(&sale)
            .expect("an executable Player does not stop a stranger's Settle");
        assert_eq!(
            s.lamports(&player),
            before + loan_rent,
            "the Player is credited the Loan's rent only (receipt exists: {receipt_exists})"
        );
        // The stranger pays the fee and the destination's token account; the record refund and the new record cancel, and
        // an existing receipt account's rent comes back to the stranger when it closes.
        let receipt_rent = if receipt_exists {
            TOKEN_ACCOUNT_RENT
        } else {
            0
        };
        assert_eq!(
            s.lamports(&stranger),
            stranger_before - 2 * SIGNATURE_FEE - TOKEN_ACCOUNT_RENT + receipt_rent,
            "the stranger's lamports, exactly (receipt exists: {receipt_exists})"
        );
        assert_eq!(
            s.w.h.token_balance(&claim_token_address(&player)),
            FLOOR - DEBT,
            "the Player's share is in the Claim account (receipt exists: {receipt_exists})"
        );
    }
}

/// A stranger's Settle is paid by the stranger: another wallet's signature cannot be put to work for the receipt account
/// and the destination's accounts of a Settle the Player never asked for.
#[test]
fn a_strangers_settle_must_be_paid_by_the_stranger() {
    let mut s = pnft_drawn();
    let mut sale = s.sale_by_stranger(FLOOR);
    let other = s.funded(5_000_000_000);
    sale.payer = Keypair::from_bytes(&other.to_bytes()).unwrap();
    refused(
        &mut s,
        &sale,
        "PayerNotCaller",
        "a stranger's Settle with another payer",
    );
    let mut sale = s.sale_by_stranger(FLOOR);
    sale.payer = Keypair::from_bytes(&sale.caller.to_bytes()).unwrap();
    s.settle(&sale).expect("the stranger pays for it");
}

#[test]
fn a_balance_already_in_the_receipt_account_goes_to_the_players_side() {
    let mut s = pnft_drawn();
    let k = s.k.clone();
    let receipt = custody_token_address(&k.mint);
    set_token_account(&mut s.w.h.svm, &receipt, &pk(USDC_MINT), &k.custody, 7);
    let usdc_before = s.w.h.token_balance(&s.player_usdc);
    let pool_before = s.w.h.token_balance(&pool_token());
    let sale = s.sale_by_player(FLOOR);
    s.settle(&sale)
        .expect("a Settle over a funded receipt account");
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before + DEBT);
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc),
        usdc_before + FLOOR - DEBT + 7
    );
}

#[test]
fn the_rent_destination_is_the_key_at_1676_and_is_read_at_every_sale() {
    let mut s = pnft_drawn();
    for (what, at) in [
        ("the quote signer's position", 72usize),
        ("the position at 104", POLICY_OTHER_KEY_AT),
    ] {
        let mut sale = s.sale_by_player(FLOOR);
        sale.rent_destination = Some(policy_key(&s, at));
        refused(&mut s, &sale, "WrongRentDestination", what);
    }
    let mut sale = s.sale_by_player(FLOOR);
    sale.rent_destination = Some(Pubkey::new_unique());
    refused(
        &mut s,
        &sale,
        "WrongRentDestination",
        "an unrelated account",
    );

    // The policy changes between two sales: the new key is the right one, the old key is refused.
    let new_key = Pubkey::new_unique();
    s.w.h.patch(&pk(POLICY), |d| {
        d[POLICY_RENT_DESTINATION_AT..POLICY_RENT_DESTINATION_AT + 32]
            .copy_from_slice(new_key.as_ref())
    });
    let old = s.rent_destination;
    let mut sale = s.sale_by_player(FLOOR);
    sale.rent_destination = Some(old);
    refused(
        &mut s,
        &sale,
        "WrongRentDestination",
        "the key the policy held before",
    );
    let mut sale = s.sale_by_player(FLOOR);
    sale.rent_destination = Some(new_key);
    s.settle(&sale).expect("the policy's current key");
    assert_eq!(s.lamports(&new_key), TOKEN_ACCOUNT_RENT);
}

#[test]
fn the_shared_settle_refusals_hold_for_a_pnft() {
    let mut s = pnft_drawn();
    let mut sale = s.sale_by_player(FLOOR);
    sale.loan_number = Some(2);
    refused(&mut s, &sale, "LoanNumberMismatch", "a wrong Loan number");

    let mut s = pnft_drawn();
    let sale = s.sale_by_player(DEBT - 1);
    refused(&mut s, &sale, "PriceBelowDebt", "a price below the debt");

    let mut s = pnft_drawn();
    let stranger = s.funded(1_000_000_000);
    let again = Keypair::from_bytes(&stranger.to_bytes()).unwrap();
    let sale = PnftSale::new(stranger, again, FLOOR);
    refused(
        &mut s,
        &sale,
        "OnlyPlayerBeforeDeadline",
        "a stranger before the Deadline",
    );

    let mut s = pnft_drawn();
    let mut sale = s.sale_by_stranger(FLOOR - 1);
    sale.price = FLOOR - 1;
    refused(
        &mut s,
        &sale,
        "PriceBelowFloor",
        "a stranger below the Floor",
    );

    // The destination the Quote names must be the account passed.
    let mut s = pnft_drawn();
    let sale = s.sale_by_player(FLOOR);
    let mut ixs = s.settle_ixs(&sale);
    ixs[2].accounts[11].pubkey = Pubkey::new_unique();
    let caller = s.player_key();
    let result = s.w.h.send_logs(&caller, &[], &ixs);
    assert_refused(result, "WrongDestination", "another destination account");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

#[test]
fn a_refused_buyback_rolls_the_whole_settle_back() {
    // The Ed25519 check passes for a price one unit higher; `authorize_and_pay` refuses after the transfer and the close
    // already ran inside this instruction.
    let mut s = pnft_drawn();
    let mut sale = s.sale_by_player(FLOOR);
    sale.signed_price = Some(FLOOR + 1);
    let before = state_of(&s);
    let (caller_before, payer_before) = (
        s.lamports(&sale.caller.pubkey()),
        s.lamports(&sale.payer.pubkey()),
    );
    let result = s.settle(&sale);
    let error = result.expect_err("a Quote signed for another price");
    assert_only_the_fee_was_paid(&s, &sale, caller_before, payer_before, "a refused buyback");
    assert!(
        error.contains("Custom(6017)"),
        "cc_buyback refuses it: {error}"
    );
    let after = state_of(&s);
    let names = watched(&s);
    for (i, (b, a)) in before.iter().zip(after.iter()).enumerate() {
        let name: &str = names.get(i).map_or("other state", |(n, _)| *n);
        if name == "player" {
            continue; // the Player is the caller here: the fee is asserted above
        }
        assert_eq!(b, a, "{name} is unchanged after the rollback");
    }
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

#[test]
fn a_quote_for_another_asset_is_refused() {
    let mut s = pnft_drawn();
    let mut sale = s.sale_by_player(FLOOR);
    sale.signed_asset = Some(Pubkey::new_unique());
    let result = s.settle(&sale);
    let error = result.expect_err("a Quote signed for another mint");
    println!("wrong asset: {}", error.lines().next().unwrap_or(""));
    assert!(
        error.contains("Custom(6017)"),
        "cc_buyback refuses a Quote signed for another asset: {error}"
    );
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

#[test]
fn a_loan_of_the_other_standard_is_refused_both_ways() {
    // The Core `settle` on a pNFT Loan, by the Player.
    let mut s = pnft_drawn();
    let player = s.player_key();
    let sale = s.sale_by_player(FLOOR);
    let quote = sale.quote();
    let core = settle_ix(
        &SettleAccounts {
            caller: player.pubkey(),
            player: player.pubkey(),
            card: s.k.mint,
            collection: pk(COLLECTION),
            destination: pk(DESTINATION_OWNER),
            quote_marker: Pubkey::new_unique(),
            player_destination: Some(s.player_usdc),
        },
        1,
        quote,
    );
    let result = s.w.h.send_logs(&player, &[], &[budget(), core]);
    assert_refused(result, "WrongCardStandard", "Core settle of a pNFT Loan");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);

    // `settle_pnft` on a Core Loan.
    let mut c = drawn();
    let player = Keypair::from_bytes(&c.player.to_bytes()).unwrap();
    let k = Keys::new(
        c.card,
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        &player.pubkey(),
    );
    let keys = SettleKeys {
        caller: player.pubkey(),
        payer: player.pubkey(),
        player: player.pubkey(),
        destination_owner: pk(DESTINATION_OWNER),
        rent_destination: Pubkey::new_unique(),
        quote_marker: Pubkey::new_unique(),
        player_destination: Some(c.player_token),
    };
    let ix = settle_pnft_ix(
        &k,
        &keys,
        1,
        &PnftSale::new(player_copy(&player), player_copy(&player), FLOOR).quote(),
    );
    let result = c.w.h.send_logs(&player, &[], &[budget(), ix]);
    assert_refused(result, "WrongCardStandard", "settle_pnft of a Core Loan");
    assert_eq!(loan(&c.w, &c.card).unwrap().state, LoanState::Drawn);
}

#[test]
fn the_settle_passes_none_or_refuses_another_account() {
    let other = Pubkey::new_unique();
    // The Metadata names the Foundation rule set, another account is passed.
    let mut s = pnft_drawn();
    s.k.rule_set = Some(other);
    let sale = s.sale_by_player(FLOOR);
    refused(
        &mut s,
        &sale,
        "RuleSetMismatch",
        "another account as the rule set",
    );

    // Repointed to none: allowed, passed as absent, and the Settle completes.
    let mut s = pnft_drawn();
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at] = 0;
        d[at + 1..at + 33].fill(0);
    });
    s.k.rule_set = None;
    let sale = s.sale_by_player(FLOOR);
    s.settle(&sale)
        .expect("no rule set is allowed at the Settle");
}

#[test]
fn the_destination_token_account_must_be_the_destination_owners_own() {
    let mut s = pnft_drawn();
    let sale = s.sale_by_player(FLOOR);
    let mut ixs = s.settle_ixs(&sale);
    ixs[2].accounts[12].pubkey = Pubkey::new_unique();
    let caller = s.player_key();
    let result = s.w.h.send_logs(&caller, &[], &ixs);
    assert_refused(
        result,
        "WrongDestinationToken",
        "a token account that is not the associated one",
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);

    // An existing destination token account of another mint, or with a delegate, is refused.
    for what in ["another owner", "an SPL delegate"] {
        let mut s = pnft_drawn();
        let token = ata(&pk(DESTINATION_OWNER), &s.k.mint);
        set_token_account(&mut s.w.h.svm, &token, &s.k.mint, &pk(DESTINATION_OWNER), 0);
        s.w.h.patch(&token, |d| {
            if what == "another owner" {
                d[32..64].copy_from_slice(Pubkey::new_unique().as_ref());
            } else {
                d[72..76].copy_from_slice(&1u32.to_le_bytes());
                d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
            }
        });
        let sale = s.sale_by_player(FLOOR);
        refused(&mut s, &sale, "WrongDestinationToken", what);
    }
}

#[test]
fn a_card_repointed_to_a_rule_set_that_permits_the_transfer_is_still_settled() {
    let mut s = pnft_drawn();
    repoint_to_clone(&mut s);
    let sale = s.sale_by_player(FLOOR);
    s.settle(&sale)
        .expect("the Settle under a permissive rule set");
    assert!(s.loan().is_none());
}

#[test]
fn a_card_repointed_to_a_rule_set_that_denies_the_transfer_fails_inside_token_metadata_and_nothing_changes(
) {
    let mut s = pnft_drawn();
    repoint_to_clone(&mut s);
    let record = s.k.custody_record;
    pin_revision(&mut s.w.h, &record, 0);
    let code = old_revision_outcome(0).expect("revision 0 denies");
    let sale = s.sale_by_player(FLOOR);
    let error = s.settle(&sale).expect_err("a denying rule set");
    assert!(
        error.contains(&format!("custom program error: {code}")),
        "{error}"
    );
    assert!(!error.contains("RuleSetNotAllowed"), "{error}");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);
}

#[test]
fn a_real_rule_set_account_other_than_the_named_one_is_refused() {
    let mut s = pnft_drawn();
    repoint_to_clone(&mut s);
    s.k.rule_set = Some(pk(FOUNDATION_RULE_SET));
    let sale = s.sale_by_player(FLOOR);
    refused(
        &mut s,
        &sale,
        "RuleSetMismatch",
        "the Foundation account while the Metadata names a clone",
    );
}

/// A Player's own Settle with someone else paying: the receipt account's rent is the payer's too, both ways, so a Player
/// with little SOL (or a wallet that is an executable account) can settle when a sponsor pays everything.
#[test]
fn a_sponsor_pays_for_the_receipt_account_of_the_players_own_settle() {
    for receipt_exists in [false, true] {
        let mut s = pnft_drawn();
        let (player, k) = (s.player.pubkey(), s.k.clone());
        let payer = s.funded(5_000_000_000);
        let receipt = custody_token_address(&k.mint);
        if receipt_exists {
            set_token_account(&mut s.w.h.svm, &receipt, &pk(USDC_MINT), &k.custody, 0);
        }
        // The Player holds less than the receipt account costs.
        s.w.h
            .svm
            .set_account(
                player,
                solana_sdk::account::Account {
                    lamports: 1_000_000,
                    ..s.w.h.svm.get_account(&player).unwrap()
                },
            )
            .unwrap();
        let loan_rent = s.lamports(&loan_address(&k.mint));
        let payer_before = s.lamports(&payer.pubkey());
        let mut sale = s.sale_by_player(FLOOR);
        sale.payer = Keypair::from_bytes(&payer.to_bytes()).unwrap();
        sale.payer_pays_fee = true;
        s.settle(&sale).unwrap_or_else(|e| {
            panic!("a sponsored Settle (receipt exists: {receipt_exists}): {e}")
        });
        assert_eq!(
            s.lamports(&player),
            1_000_000 + loan_rent,
            "the Player is credited the Loan's rent and nothing else (receipt exists: {receipt_exists})"
        );
        // The payer is the fee payer (two signatures and the Ed25519 check), receives the Custody's record and pays for the
        // destination's token account and record; the receipt account is created and closed to the payer: nothing, or
        // its rent when it already existed.
        let receipt_rent = if receipt_exists {
            TOKEN_ACCOUNT_RENT
        } else {
            0
        };
        assert_eq!(
            s.lamports(&payer.pubkey()),
            payer_before - 3 * SIGNATURE_FEE + NEW_RECORD_RENT
                - TOKEN_ACCOUNT_RENT
                - NEW_RECORD_RENT
                + receipt_rent,
            "the payer's lamports, exactly (receipt exists: {receipt_exists})"
        );
    }
}

#[test]
fn an_executable_player_can_settle_when_a_sponsor_pays() {
    let mut s = pnft_drawn();
    let (player, k) = (s.player.pubkey(), s.k.clone());
    let payer = s.funded(5_000_000_000);
    let receipt = custody_token_address(&k.mint);
    set_token_account(&mut s.w.h.svm, &receipt, &pk(USDC_MINT), &k.custody, 0);
    s.make_executable(&player);
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let before = s.lamports(&player);
    let mut sale = s.sale_by_player(FLOOR);
    sale.payer = Keypair::from_bytes(&payer.to_bytes()).unwrap();
    sale.payer_pays_fee = true;
    s.settle(&sale)
        .expect("an executable Player's own Settle with a sponsor");
    assert_eq!(
        s.lamports(&player),
        before + loan_rent,
        "only the Loan's rent reaches the Player"
    );
}

/// A payer that carries data is refused whoever owns it: an account of this program, and a System-owned one (a nonce
/// account has 80 bytes), which passes the owner test alone.
#[test]
fn the_payer_must_be_a_plain_wallet() {
    for (owner, what) in [
        (
            card_margin::ID,
            "a payer owned by the program that carries data",
        ),
        (
            solana_sdk::system_program::ID,
            "a System-owned payer that carries 80 bytes",
        ),
    ] {
        let mut s = pnft_drawn();
        let mut sale = s.sale_by_player(FLOOR);
        let payer = s.funded(5_000_000_000);
        // The payer signs but the account carries data.
        s.w.h
            .svm
            .set_account(
                payer.pubkey(),
                solana_sdk::account::Account {
                    lamports: 5_000_000_000,
                    data: vec![1; 80],
                    owner,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        sale.payer = Keypair::from_bytes(&payer.to_bytes()).unwrap();
        refused(&mut s, &sale, "PayerNotPlainWallet", what);
    }
}

/// The longest memo `settle_pnft` accepts is 100 bytes (Collector Crypt's buyback memos are about 50), so a Settle with a
/// separate payer and our lookup table always fits the packet; a longer one is refused by name before anything moves.
#[test]
fn the_settles_memo_is_bounded_by_what_fits_the_packet() {
    let mut s = pnft_drawn();
    let mut sale = s.sale_by_player(FLOOR);
    sale.memo_len = Some(101);
    refused(&mut s, &sale, "MemoTooLong", "a memo of 101 bytes");
    let mut sale = s.sale_by_player(FLOOR);
    sale.memo_len = Some(100);
    s.settle(&sale).expect("a memo of 100 bytes");
}

#[test]
fn the_exit_reads_the_custodys_associated_token_account_only() {
    let mut s = pnft_drawn();
    let odd = Pubkey::new_unique();
    let (mint, custody) = (s.k.mint, s.k.custody);
    set_token_account(&mut s.w.h.svm, &odd, &mint, &custody, 1);
    let sale = s.sale_by_player(FLOOR);
    let mut ixs = s.settle_ixs(&sale);
    ixs[2].accounts[9].pubkey = odd;
    let caller = s.player_key();
    let result = s.w.h.send_logs(&caller, &[], &ixs);
    assert_refused(
        result,
        "WrongPnftAccount",
        "a token account that is not the associated one",
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

/// A TokenRecord already at the destination is read and must be clean (Token Metadata leaves it as it is).
#[test]
fn a_destination_record_that_is_locked_or_delegated_is_refused() {
    for (what, change) in [
        (
            "a delegate",
            Box::new(|d: &mut Vec<u8>| {
                d[4] = 1;
                d[5..37].copy_from_slice(Pubkey::new_unique().as_ref());
            }) as Box<dyn Fn(&mut Vec<u8>)>,
        ),
        ("a locked record", Box::new(|d: &mut Vec<u8>| d[2] = 1)),
        (
            "a Sale delegate role on its own",
            Box::new(|d: &mut Vec<u8>| {
                d[5] = 1;
                d[6] = 0;
            }),
        ),
    ] {
        let mut s = pnft_drawn();
        let destination = pk(DESTINATION_OWNER);
        let token = ata(&destination, &s.k.mint);
        let mint = s.k.mint;
        set_token_account(&mut s.w.h.svm, &token, &mint, &destination, 0);
        let mut record = pnft_account("pnft_token_record.devnet").1;
        change(&mut record.data);
        s.w.h
            .svm
            .set_account(token_record(&mint, &token), record)
            .unwrap();
        let sale = s.sale_by_player(FLOOR);
        refused(&mut s, &sale, "WrongDestinationToken", what);
    }
}
