//! `deposit_legacy` (ticket 116): a legacy Token Metadata NFT moves from the Player's associated token account to the
//! Custody's through Token Metadata, and a Loan of standard 2 opens. Real: the mainnet Card `Ev4HXPM5…` and mainnet's
//! Token Metadata. Every refusal names its error; each PATCHED fixture says what was changed.
mod common;

use common::*;
use solana_sdk::{pubkey::Pubkey, signature::Signer};

#[test]
fn a_collector_crypt_legacy_card_deposits_into_the_custody() {
    let mut s = legacy_setup();
    let logs = s.deposit().expect("the Deposit");
    assert_eq!(
        s.card_balance(&s.k.custody),
        1,
        "the Custody holds the Card"
    );
    assert_eq!(
        s.card_balance(&s.k.player),
        0,
        "the Player's account is empty"
    );
    let loan = s.loan().expect("a Loan");
    assert_eq!(loan.standard, STANDARD_LEGACY);
    assert_eq!(loan.card, s.k.mint);
    assert_eq!(loan.player, s.player.pubkey());
    assert_eq!(loan.state, card_margin::state::LoanState::Deposited);
    assert_eq!(loan.loan_number, 1);
    assert_eq!(config(&s.w).next_loan_number, 2);
    println!("deposit_legacy: {} compute units", program_cu(&logs));
}

fn refused_deposit(s: &mut LegacySetup, reason: &str, what: &str) {
    assert_refused(s.deposit(), reason, what);
    assert!(s.loan().is_none(), "{what}: no Loan");
    assert_eq!(
        s.card_balance(&s.k.player),
        1,
        "{what}: the Player keeps the Card"
    );
}

#[test]
fn a_metadata_that_is_not_token_standard_0_is_refused() {
    for (standard, what) in [(4u8, "a pNFT"), (3, "an edition print"), (2, "a fungible")] {
        let mut s = legacy_setup();
        // PATCHED: the token standard byte.
        s.patch_metadata(|d, o| d[o.token_standard + 1] = standard);
        refused_deposit(&mut s, "NotALegacyNft", what);
    }
    let mut s = legacy_setup();
    // PATCHED: no token standard at all (an old NFT); the tag and value become `None` followed by one spare byte.
    s.patch_metadata(|d, o| {
        d.remove(o.token_standard + 1);
        d[o.token_standard] = 0;
        d.push(0);
    });
    refused_deposit(&mut s, "NotALegacyNft", "no token standard");
}

#[test]
fn a_programmable_config_is_refused_even_one_naming_no_rule_set() {
    let mut s = legacy_setup();
    // PATCHED: `Some(V1 { rule_set: None })` where the Card has `None` (three bytes where there was one).
    s.patch_metadata(|d, o| {
        let at = o.programmable_config;
        assert_eq!(d[at], 0);
        d[at] = 1;
        d.insert(at + 1, 0);
        d.insert(at + 2, 0);
        d.truncate(d.len() - 2);
    });
    refused_deposit(&mut s, "NotALegacyNft", "a programmable config");
}

#[test]
fn a_collection_nft_with_collection_details_is_refused() {
    let mut s = legacy_setup();
    // PATCHED: collection details `Some(V1 { size: 0 })` (ten bytes where there was one).
    s.patch_metadata(|d, o| {
        let at = o.collection_details;
        assert_eq!(d[at], 0);
        d[at] = 1;
        for i in 1..10 {
            d.insert(at + i, 0);
        }
        d.truncate(d.len() - 9);
    });
    refused_deposit(&mut s, "NotALegacyNft", "collection details");
}

#[test]
fn a_card_outside_collector_crypts_verified_collection_is_refused() {
    let mut s = legacy_setup();
    // PATCHED: the collection's verified flag.
    s.patch_metadata(|d, o| d[o.collection + 1] = 0);
    refused_deposit(&mut s, "LegacyCollectionMismatch", "unverified");
    let mut s = legacy_setup();
    // PATCHED: another collection key.
    s.patch_metadata(|d, o| {
        d[o.collection + 2..o.collection + 34].copy_from_slice(Pubkey::new_unique().as_ref())
    });
    refused_deposit(&mut s, "LegacyCollectionMismatch", "another collection");
}

/// One change to an account's bytes.
type DataChange = fn(&mut Vec<u8>);

#[test]
fn a_mint_that_is_not_a_master_edition_mint_is_refused() {
    let cases: [(&str, DataChange); 6] = [
        ("a mint authority that is not the edition", |d| {
            d[4..36].copy_from_slice(Pubkey::new_unique().as_ref())
        }),
        ("no mint authority", |d| d[0] = 0),
        ("a freeze authority that is not the edition", |d| {
            d[50..82].copy_from_slice(Pubkey::new_unique().as_ref())
        }),
        ("supply 2", |d| {
            d[36..44].copy_from_slice(&2u64.to_le_bytes())
        }),
        ("one decimal", |d| d[44] = 1),
        ("not initialized", |d| d[45] = 0),
    ];
    for (what, change) in cases {
        let mut s = legacy_setup();
        let mint = s.k.mint;
        // PATCHED: one field of the mint.
        s.w.h.patch(&mint, change);
        refused_deposit(&mut s, "WrongLegacyAccount", what);
    }
}

#[test]
fn a_token_2022_mint_and_a_print_edition_are_refused() {
    let mut s = legacy_setup();
    let mint = s.k.mint;
    let mut account = s.w.h.svm.get_account(&mint).unwrap();
    // PATCHED: the mint's owner becomes Token-2022.
    account.owner = pk("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
    s.w.h.svm.set_account(mint, account).unwrap();
    refused_deposit(&mut s, "WrongLegacyAccount", "Token-2022");

    let mut s = legacy_setup();
    let edition = s.k.edition;
    // PATCHED: the edition account's key byte says `Edition` (a print), not `MasterEditionV2`.
    s.w.h.patch(&edition, |d| d[0] = 1);
    refused_deposit(&mut s, "WrongLegacyAccount", "a print's edition");
}

/// The legacy checks build their errors through `errors::fail_keys` (ticket 80, a smaller program). The log is still
/// what `require_keys_eq!` written there logs: the file and line of the check, the error, then both keys.
#[test]
fn a_refusal_logs_the_line_of_its_check_and_both_keys() {
    let mut s = legacy_setup();
    let mint = s.k.mint;
    let token_2022 = pk("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
    let mut account = s.w.h.svm.get_account(&mint).unwrap();
    // PATCHED: the mint's owner becomes Token-2022.
    account.owner = token_2022;
    s.w.h.svm.set_account(mint, account).unwrap();
    let error = s.deposit().expect_err("a Token-2022 mint");

    let check = "check_keys_eq!(*mint.owner, token::ID, CardMarginError::WrongLegacyAccount);";
    let line = include_str!("../src/legacy_asset.rs")
        .lines()
        .position(|text| text.trim() == check)
        .expect("the check in legacy_asset.rs")
        + 1;
    let code = card_margin::errors::CardMarginError::WrongLegacyAccount;
    let returned = error.lines().next().unwrap_or_default();
    assert!(
        returned.ends_with(&format!("Custom({}))", u32::from(code))),
        "the transaction fails with the error's code: {returned}"
    );
    let expected = [
        format!(
            "Program log: AnchorError thrown in programs/card_margin/src/legacy_asset.rs:{line}. \
             Error Code: WrongLegacyAccount. Error Number: {}. Error Message: {code}.",
            u32::from(code)
        ),
        "Program log: Left:".to_string(),
        format!("Program log: {token_2022}"),
        "Program log: Right:".to_string(),
        "Program log: TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA".to_string(),
    ]
    .join("\n");
    assert!(
        error.contains(&expected),
        "expected\n{expected}\ngot\n{error}"
    );
}

#[test]
fn the_players_token_account_must_hold_the_card_unfrozen_and_unencumbered() {
    let mut s = legacy_setup();
    let t = s.k.player_token;
    // PATCHED: amount 0.
    s.w.h.set_token_amount(&t, 0);
    assert_refused(s.deposit(), "LegacyNotHeldByPlayer", "amount 0");

    let mut s = legacy_setup();
    let t = s.k.player_token;
    // PATCHED: frozen.
    s.w.h.freeze_token(&t);
    refused_deposit(&mut s, "LegacyCardFrozen", "frozen");

    let mut s = legacy_setup();
    let t = s.k.player_token;
    // PATCHED: an SPL delegate.
    s.w.h.patch(&t, |d| {
        d[72..76].copy_from_slice(&1u32.to_le_bytes());
        d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused_deposit(&mut s, "LegacyEncumbered", "a delegate");

    let mut s = legacy_setup();
    let t = s.k.player_token;
    // PATCHED: a close authority.
    s.w.h.patch(&t, |d| {
        d[129..133].copy_from_slice(&1u32.to_le_bytes());
        d[133..165].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused_deposit(&mut s, "LegacyEncumbered", "a close authority");

    let mut s = legacy_setup();
    let t = s.k.player_token;
    let other = Pubkey::new_unique();
    // PATCHED: someone else owns the token account.
    s.w.h.set_token_owner(&t, &other);
    refused_deposit(&mut s, "LegacyNotHeldByPlayer", "another owner");
}

#[test]
fn a_token_account_that_is_not_the_players_associated_one_is_refused() {
    let mut s = legacy_setup();
    let elsewhere = Pubkey::new_unique();
    let mint = s.k.mint;
    let player = s.player.pubkey();
    set_token_account(&mut s.w.h.svm, &elsewhere, &mint, &player, 1);
    s.w.h.close_token(&s.k.player_token);
    let mut k = s.k.clone();
    k.player_token = elsewhere;
    let ix = deposit_legacy_ix(&k);
    let p = s.player_key();
    assert_refused(
        s.w.h.send_logs(&p, &[], &[budget(), ix]),
        "WrongLegacyAccount",
        "a token account at another address",
    );
}

#[test]
fn a_copy_of_the_metadata_at_another_address_is_refused() {
    let mut s = legacy_setup();
    s.use_a_copy_of_the_metadata();
    refused_deposit(&mut s, "WrongLegacyAccount", "a copy of the Metadata");
}

#[test]
fn another_program_in_token_metadatas_place_is_refused() {
    let mut s = legacy_setup();
    let mut ix = deposit_legacy_ix(&s.k);
    let tm_at = ix.accounts.iter().position(|m| m.pubkey == tm()).unwrap();
    ix.accounts[tm_at].pubkey = pk(CORE_PROGRAM);
    let p = s.player_key();
    assert_refused(
        s.w.h.send_logs(&p, &[], &[budget(), ix]),
        "WrongTokenMetadataProgram",
        "another program in Token Metadata's place",
    );
}

#[test]
fn an_edition_at_another_address_is_refused_even_when_the_mint_names_it() {
    let mut s = legacy_setup();
    s.use_a_copy_of_the_edition();
    refused_deposit(&mut s, "WrongLegacyAccount", "a copy of the edition");
}

#[test]
fn an_edition_not_owned_by_token_metadata_is_refused() {
    let mut s = legacy_setup();
    let edition = s.k.edition;
    s.set_owner(&edition, pk(CORE_PROGRAM));
    refused_deposit(&mut s, "WrongLegacyAccount", "an edition of another owner");
}

#[test]
fn an_edition_whose_maximum_supply_tag_is_neither_none_nor_some_is_refused() {
    let mut s = legacy_setup();
    let edition = s.k.edition;
    // PATCHED: the optional maximum supply's tag (byte 9) is 2.
    s.w.h.patch(&edition, |d| d[9] = 2);
    refused_deposit(&mut s, "WrongLegacyAccount", "a maximum supply tag of 2");
}

#[test]
fn a_mint_whose_data_is_longer_than_82_bytes_is_refused() {
    for len in [83usize, 165] {
        let mut s = legacy_setup();
        let mint = s.k.mint;
        // PATCHED: zero bytes appended; every field of the mint is still the real one.
        s.w.h.patch(&mint, |d| d.resize(len, 0));
        refused_deposit(&mut s, "WrongLegacyAccount", &format!("a {len}-byte mint"));
    }
}

#[test]
fn a_metadata_that_names_another_mint_is_refused() {
    let mut s = legacy_setup();
    // PATCHED: the Metadata's `mint` field (bytes 33..65).
    s.patch_metadata(|d, _| d[33..65].copy_from_slice(Pubkey::new_unique().as_ref()));
    refused_deposit(&mut s, "WrongLegacyAccount", "a Metadata of another mint");
}

#[test]
fn a_custody_token_account_that_does_not_end_up_clean_is_refused_after_the_transfer() {
    // A Custody token account that exists before the Deposit with a close authority (or a delegate) the Custody never set.
    // Token Metadata still delivers the Card into it, so only the check after the transfer can refuse. Nobody but the
    // Custody could set either on chain; the state is written by the test.
    let cases: [(&str, DataChange); 2] = [
        ("a close authority", |d| {
            d[129..133].copy_from_slice(&1u32.to_le_bytes());
            d[133..165].copy_from_slice(Pubkey::new_unique().as_ref());
        }),
        ("an SPL delegate", |d| {
            d[72..76].copy_from_slice(&1u32.to_le_bytes());
            d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
        }),
    ];
    for (what, change) in cases {
        let mut s = legacy_setup();
        let (token, mint, custody) = (s.k.custody_token, s.k.mint, s.k.custody);
        set_token_account(&mut s.w.h.svm, &token, &mint, &custody, 0);
        s.w.h.patch(&token, change);
        refused_deposit(&mut s, "LegacyEncumbered", what);
    }
}

#[test]
fn a_pnft_cannot_be_deposited_as_a_legacy_card_nor_a_legacy_card_as_a_pnft() {
    let mut p = pnft_setup();
    let k = LegacyKeys::new(p.k.mint, p.k.metadata, p.k.edition, &p.player.pubkey());
    let player = p.player_key();
    assert_refused(
        p.w.h
            .send_logs(&player, &[], &[budget(), deposit_legacy_ix(&k)]),
        "NotALegacyNft",
        "a real pNFT through deposit_legacy",
    );

    let mut s = legacy_setup();
    let mut keys = Keys::new(s.k.mint, s.k.metadata, s.k.edition, &s.player.pubkey());
    keys.rule_set = None;
    let player = s.player_key();
    assert_refused(
        s.w.h
            .send_logs(&player, &[], &[budget(), deposit_pnft_ix(&keys)]),
        "NotAProgrammableNft",
        "the legacy Card through deposit_pnft",
    );
}
