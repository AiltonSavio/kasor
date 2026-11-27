//! `deposit_pnft` against the real Token Metadata and Auth Rules binaries of one cluster (`PNFT_CLUSTER=mainnet` for the
//! other) and the real fixture pNFT, a Collector Crypt Card in the verified collection under the Foundation rule set.
mod common;

use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

const PLAYER_FAULTS_FIRST: &str = "the Loan, the Config and the pNFT are as they were";

/// A refused Deposit changes nothing: no Loan, the Config's counter, the pNFT still in the Player's token account.
fn refused(s: &mut PnftSetup, reason: &str, what: &str) {
    let config_before = config_bytes(&s.w);
    let player_token_before = s.w.h.svm.get_account(&s.k.player_token).unwrap().data;
    let result = s.deposit();
    assert_refused(result, reason, what);
    assert!(s.loan().is_none(), "{what}: {PLAYER_FAULTS_FIRST}");
    assert_eq!(config_bytes(&s.w), config_before, "{what}: Config");
    assert_eq!(
        s.w.h.svm.get_account(&s.k.player_token).unwrap().data,
        player_token_before,
        "{what}: the Player's token account"
    );
    assert!(
        !exists(&s.w.h, &s.k.custody_token),
        "{what}: no Custody token account"
    );
}

#[test]
fn a_clean_pnft_deposits_into_the_custody_and_opens_a_loan() {
    let mut s = pnft_setup();
    let k = s.k.clone();
    let player = s.player.pubkey();
    let before = s.lamports(&player);
    assert_eq!(s.lamports(&k.player_record), SOURCE_RECORD_RENT);
    let logs = s.deposit().expect("a clean pNFT deposits");
    println!("CU deposit_pnft: {}", program_cu(&logs));

    let loan = s.loan().expect("the Loan");
    assert_eq!(loan.standard, STANDARD_PNFT, "the Loan is a pNFT Loan");
    assert_eq!(loan.card, k.mint, "Loan.card is the pNFT's mint");
    assert_eq!(loan.player, player);
    assert_eq!(loan.loan_number, 1);
    assert_eq!(loan.state, card_margin::state::LoanState::Deposited);
    assert_eq!(loan.version, card_margin::state::LOAN_VERSION);
    assert_eq!(config(&s.w).next_loan_number, 2);

    let custody = s.w.h.svm.get_account(&k.custody_token).unwrap();
    assert_eq!(
        &custody.data[0..32],
        k.mint.as_ref(),
        "the Custody's token account is for the mint"
    );
    assert_eq!(
        &custody.data[32..64],
        k.custody.as_ref(),
        "owned by the Custody"
    );
    assert_eq!(
        u64::from_le_bytes(custody.data[64..72].try_into().unwrap()),
        1
    );
    assert_eq!(
        s.w.h.token_balance(&k.player_token),
        0,
        "the Player's token account is emptied"
    );
    assert!(
        !exists(&s.w.h, &k.player_record),
        "the Player's TokenRecord is closed"
    );

    // Every lamport: the Player pays the fee, the Loan's rent, the Custody's token account and TokenRecord, and is
    // refunded the closed TokenRecord (the Player is the transfer's payer).
    let loan_rent = s.lamports(&loan_address(&k.mint));
    assert_eq!(s.lamports(&k.custody_token), TOKEN_ACCOUNT_RENT);
    assert_eq!(s.lamports(&k.custody_record), NEW_RECORD_RENT);
    assert_eq!(
        s.lamports(&player),
        before - SIGNATURE_FEE - loan_rent - TOKEN_ACCOUNT_RENT - NEW_RECORD_RENT
            + SOURCE_RECORD_RENT,
        "the Player's lamports, exactly"
    );
}

/// Token Metadata's own reader, in the real binary, moves a Card whose source record is in the older 47-byte form: the
/// same Deposit as the 80-byte one, and the Custody's record that results is the new 80-byte form.
#[test]
fn a_card_whose_source_record_has_47_bytes_deposits_through_token_metadata() {
    let mut s = pnft_setup();
    let record = s.k.player_record;
    s.w.h.patch(&record, |d| d.truncate(47));
    assert_eq!(s.w.h.svm.get_account(&record).unwrap().data.len(), 47);
    s.deposit().expect("a 47-byte source record deposits");
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);
    assert_eq!(s.w.h.token_balance(&s.k.player_token), 0);
    assert_eq!(
        s.w.h
            .svm
            .get_account(&s.k.custody_record)
            .unwrap()
            .data
            .len(),
        80
    );
}

#[test]
fn a_pnft_whose_metadata_names_no_rule_set_deposits_too() {
    let mut s = pnft_setup();
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at] = 0;
        d[at + 1..at + 33].fill(0);
    });
    s.k.rule_set = None;
    s.deposit().expect("no rule set is allowed");
    assert_eq!(s.loan().unwrap().standard, STANDARD_PNFT);
}

#[test]
fn a_pnft_outside_the_verified_collector_crypt_collection_is_refused() {
    let metadata_of = |s: &PnftSetup| s.w.h.svm.get_account(&s.k.metadata).unwrap().data;
    // Another collection's key.
    let mut s = pnft_setup();
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = metadata_offsets(d).collection;
        d[at + 2..at + 34].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused(&mut s, "PnftCollectionMismatch", "another collection");
    // The right key, not verified.
    let mut s = pnft_setup();
    s.w.h.patch(&metadata, |d| {
        let at = metadata_offsets(d).collection;
        d[at + 1] = 0;
    });
    refused(&mut s, "PnftCollectionMismatch", "an unverified collection");
    // No collection at all (the option removed and the fields after it moved up).
    let mut s = pnft_setup();
    s.w.h.patch(&metadata, |d| {
        let at = metadata_offsets(d).collection;
        let tail = d[at + 34..].to_vec();
        d[at] = 0;
        d[at + 1..at + 1 + tail.len()].copy_from_slice(&tail);
        let len = d.len();
        d[at + 1 + tail.len()..len].fill(0);
    });
    refused(&mut s, "PnftCollectionMismatch", "no collection");
    assert_eq!(metadata_of(&s)[0], 4, "a Metadata account");
}

#[test]
fn only_the_foundation_rule_set_or_none_is_allowed() {
    // The Metadata names another rule set.
    let mut s = pnft_setup();
    let other = Pubkey::new_unique();
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at + 1..at + 33].copy_from_slice(other.as_ref());
    });
    s.k.rule_set = Some(other);
    refused(
        &mut s,
        "RuleSetNotAllowed",
        "the Metadata names another rule set",
    );

    // The Metadata names the Foundation rule set, the instruction passes another account.
    let mut s = pnft_setup();
    s.k.rule_set = Some(other);
    refused(
        &mut s,
        "RuleSetMismatch",
        "another account passed as the rule set",
    );

    // The Metadata names the Foundation rule set, the instruction passes none.
    let mut s = pnft_setup();
    s.k.rule_set = None;
    refused(
        &mut s,
        "RuleSetMismatch",
        "no rule set passed although one is named",
    );
}

#[test]
fn a_token_that_is_not_a_programmable_nft_is_refused() {
    let mut s = pnft_setup();
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = metadata_offsets(d).token_standard;
        d[at + 1] = 0; // NonFungible
    });
    refused(
        &mut s,
        "NotAProgrammableNft",
        "a plain NonFungible token standard",
    );
}

#[test]
fn the_players_token_account_must_hold_the_pnft_free_of_delegates_and_authorities() {
    type Change = Box<dyn Fn(&mut Vec<u8>)>;
    let cases: Vec<(&str, Change, &str)> = vec![
        (
            "another owner",
            Box::new(|d| d[32..64].copy_from_slice(Pubkey::new_unique().as_ref())),
            "PnftNotHeldByPlayer",
        ),
        (
            "an empty token account",
            Box::new(|d| d[64..72].copy_from_slice(&0u64.to_le_bytes())),
            "PnftNotHeldByPlayer",
        ),
        (
            "an SPL delegate",
            Box::new(|d| {
                d[72..76].copy_from_slice(&1u32.to_le_bytes());
                d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
            "PnftEncumbered",
        ),
        (
            "a close authority",
            Box::new(|d| {
                d[129..133].copy_from_slice(&1u32.to_le_bytes());
                d[133..165].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
            "PnftEncumbered",
        ),
    ];
    for (what, change, reason) in cases {
        let mut s = pnft_setup();
        let token = s.k.player_token;
        s.w.h.patch(&token, |d| change(d));
        refused(&mut s, reason, what);
    }
}

#[test]
fn the_players_token_record_must_be_unlocked_with_no_delegate() {
    // A record with a delegate: key, bump, state, no revision, then the delegate's option tag and key.
    let mut s = pnft_setup();
    let record = s.k.player_record;
    s.w.h.patch(&record, |d| {
        d[4] = 1;
        d[5..37].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused(&mut s, "PnftEncumbered", "a delegate on the TokenRecord");
    let mut s = pnft_setup();
    let record = s.k.player_record;
    s.w.h.patch(&record, |d| d[2] = 1);
    refused(&mut s, "PnftEncumbered", "a locked TokenRecord");
    // A delegate role on its own, with no delegate address and no locked transfer: Metaplex treats a `Sale` delegate as
    // blocking a holder's transfer, so the record is not clean.
    for role in [0u8, 1] {
        let mut s = pnft_setup();
        let record = s.k.player_record;
        s.w.h.patch(&record, |d| {
            d[5] = 1;
            d[6] = role;
        });
        refused(
            &mut s,
            "PnftEncumbered",
            &format!("a delegate role {role} on the TokenRecord"),
        );
    }
}

#[test]
fn the_metadata_edition_and_mint_must_be_the_canonical_ones_of_this_mint() {
    // The Metadata account of another mint, at an address that is not this mint's Metadata PDA.
    let mut s = pnft_setup();
    let fake = Pubkey::new_unique();
    let metadata = s.w.h.svm.get_account(&s.k.metadata).unwrap();
    s.w.h.svm.set_account(fake, metadata).unwrap();
    s.k.metadata = fake;
    refused(
        &mut s,
        "WrongPnftAccount",
        "a Metadata copy at another address",
    );

    let mut s = pnft_setup();
    let fake = Pubkey::new_unique();
    let edition = s.w.h.svm.get_account(&s.k.edition).unwrap();
    s.w.h.svm.set_account(fake, edition).unwrap();
    s.k.edition = fake;
    refused(
        &mut s,
        "WrongPnftAccount",
        "an edition copy at another address",
    );

    // The same copy, now also named as the mint's freeze authority: only the canonical-address check refuses it.
    let mut s = pnft_setup();
    let fake = Pubkey::new_unique();
    let edition = s.w.h.svm.get_account(&s.k.edition).unwrap();
    s.w.h.svm.set_account(fake, edition).unwrap();
    let mint = s.k.mint;
    s.w.h
        .patch(&mint, |d| d[50..82].copy_from_slice(fake.as_ref()));
    s.k.edition = fake;
    refused(
        &mut s,
        "WrongPnftAccount",
        "an edition copy that is also the mint's freeze authority",
    );

    // A mint that is not the one the Metadata names.
    let mut s = pnft_setup();
    s.w.h.patch(&s.k.metadata.clone(), |d| {
        d[33..65].copy_from_slice(Pubkey::new_unique().as_ref())
    });
    refused(
        &mut s,
        "WrongPnftAccount",
        "a Metadata that names another mint",
    );

    // A mint whose supply is not one.
    let mut s = pnft_setup();
    let mint = s.k.mint;
    s.w.h
        .patch(&mint, |d| d[36..44].copy_from_slice(&2u64.to_le_bytes()));
    refused(&mut s, "WrongPnftAccount", "a mint of supply two");
}

#[test]
fn the_metaplex_programs_are_pinned() {
    for (index, reason) in [
        (12usize, "WrongTokenMetadataProgram"),
        (13, "WrongAuthRulesProgram"),
    ] {
        let mut s = pnft_setup();
        let mut ix = deposit_pnft_ix(&s.k);
        ix.accounts[index].pubkey = Pubkey::new_unique();
        let player = s.player_key();
        let result = s.w.h.send_logs(&player, &[], &[budget(), ix]);
        assert_refused(result, reason, "a program that is not Metaplex's");
        assert!(s.loan().is_none());
    }
}

#[test]
fn the_player_must_sign() {
    let mut s = pnft_setup();
    let mut ix = deposit_pnft_ix(&s.k);
    ix.accounts[0].is_signer = false;
    let someone = s.funded(1_000_000_000);
    let result = s.w.h.send_logs(&someone, &[], &[budget(), ix]);
    assert_refused(result, "AccountNotSigner", "no Player signature");
    assert!(s.loan().is_none());
}

#[test]
fn a_second_deposit_of_the_same_mint_is_refused() {
    let mut s = pnft_deposited();
    let player = s.player_key();
    let ix = deposit_pnft_ix(&s.k);
    let result = s.w.h.send_logs(&player, &[], &[budget(), ix]);
    assert_refused(
        result,
        "already in use",
        "a second Deposit of a mint already in the Custody",
    );
    assert_eq!(s.loan().unwrap().loan_number, 1);
    assert_eq!(config(&s.w).next_loan_number, 2);
}

/// The Core instruction against a pNFT is refused by name and changes nothing.
#[test]
fn the_core_deposit_refuses_a_pnft() {
    let mut s = pnft_setup();
    let player: Keypair = s.player_key();
    let ix = deposit_card_ix(&player.pubkey(), &s.k.mint, &pk(COLLECTION));
    let result = s.w.h.send_logs(&player, &[], &[ix]);
    assert_refused(result, "NotACoreAsset", "deposit_card of a pNFT mint");
    assert!(s.loan().is_none());
    assert_eq!(
        s.w.h.token_balance(&s.k.player_token),
        1,
        "the pNFT stays with the Player"
    );
}

/// The same old allow-list revisions block the Deposit too (a record pinned to one of them): Auth Rules refuses the transfer
/// into a data-less program-derived owner, and nothing changes. Under the latest revision it passes.
#[test]
fn a_deposit_under_an_old_allow_list_revision_fails_like_the_exit_does() {
    for revision in 0..revisions_published() {
        let mut s = pnft_setup();
        let record = s.k.player_record;
        pin_revision(&mut s.w.h, &record, revision);
        match old_revision_outcome(revision) {
            None => {
                s.deposit()
                    .unwrap_or_else(|e| panic!("a Deposit under revision {revision}: {e}"));
            }
            Some(code) => {
                let error = s
                    .deposit()
                    .expect_err(&format!("a Deposit under revision {revision}"));
                assert!(
                    error.contains(&format!("custom program error: {code}")),
                    "revision {revision}: expected Auth Rules error {code}, got\n{error}"
                );
                assert!(s.loan().is_none());
                assert_eq!(s.w.h.token_balance(&s.k.player_token), 1);
            }
        }
    }
}

/// The mint's freeze authority must be the canonical MasterEdition of this mint.
#[test]
fn the_mints_freeze_authority_must_be_the_canonical_edition() {
    let mut s = pnft_setup();
    let mint = s.k.mint;
    s.w.h.patch(&mint, |d| {
        d[50..82].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused(
        &mut s,
        "WrongPnftAccount",
        "a freeze authority that is not the edition",
    );
}

/// The pNFT must end up in the Custody's associated token account, whatever account the caller names as the destination.
#[test]
fn a_custody_token_account_that_is_not_the_associated_one_is_refused() {
    let mut s = pnft_setup();
    let odd = Pubkey::new_unique();
    let mint = s.k.mint;
    let custody = s.k.custody;
    set_token_account(&mut s.w.h.svm, &odd, &mint, &custody, 0);
    s.k.custody_token = odd;
    s.k.custody_record = token_record(&mint, &odd);
    let result = s.deposit();
    assert_refused(
        result,
        "WrongPnftAccount",
        "a destination that is not the associated account",
    );
    assert!(s.loan().is_none());
    assert_eq!(
        s.w.h.token_balance(&s.k.player_token),
        1,
        "the pNFT stays with the Player"
    );
}

/// A TokenRecord that already sits at the Custody's record address when the transfer runs: Token Metadata's own checks decide
/// which of these it accepts, and after the transfer the program requires the record to be clean whatever Token Metadata did.
/// The cases print the outcome; a locked record is refused by Token Metadata, the others by the program's own check.
#[test]
fn a_custody_record_that_was_there_already_is_never_left_unclean() {
    type Change = Box<dyn Fn(&mut Vec<u8>)>;
    let cases: Vec<(&str, Change)> = vec![
        ("locked", Box::new(|d| d[2] = 1)),
        ("listed", Box::new(|d| d[2] = 2)),
        (
            "a delegate",
            Box::new(|d| {
                d[4] = 1;
                d[5..37].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
        ),
        (
            "a locked transfer",
            Box::new(|d| {
                d[6] = 1;
                d[7..39].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
        ),
        (
            "a Sale delegate role on its own",
            Box::new(|d| {
                d[5] = 1;
                d[6] = 0;
            }),
        ),
    ];
    for (what, change) in cases {
        let mut s = pnft_setup();
        let mut record = s.w.h.svm.get_account(&s.k.player_record).unwrap();
        change(&mut record.data);
        let at = s.k.custody_record;
        s.w.h.svm.set_account(at, record).unwrap();
        let result = s.deposit();
        println!(
            "a Custody record that is {what}: {:?}",
            result.as_ref().map(|_| "accepted").map_err(|e| e
                .lines()
                .next()
                .unwrap_or("")
                .to_string())
        );
        match result {
            Err(error) => {
                assert!(s.loan().is_none(), "{what}");
                assert_eq!(s.w.h.token_balance(&s.k.player_token), 1, "{what}");
                // Token Metadata refuses a locked record itself; it leaves every other kind in place, and then the
                // program's own check of the Custody's record refuses by name.
                if what != "locked" {
                    assert!(error.contains("PnftEncumbered"), "{what}: {error}");
                }
            }
            Ok(_) => panic!("{what}: the Deposit left an unclean record in place"),
        }
    }
}

#[test]
fn the_player_must_be_a_plain_wallet() {
    let mut s = pnft_setup();
    let player = s.player_key();
    s.w.h
        .svm
        .set_account(
            player.pubkey(),
            solana_sdk::account::Account {
                lamports: 5_000_000_000,
                data: vec![1, 2, 3],
                owner: card_margin::ID,
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
    let fee_payer = s.funded(1_000_000_000);
    let ix = deposit_pnft_ix(&s.k);
    let result = s.w.h.send_logs(&fee_payer, &[&player], &[budget(), ix]);
    // When the Loan's creation must be paid by the Player, Anchor debits the Player inside the account constraints, before
    // any handler code runs, and the System program refuses first. The test above covers the case where nothing is debited.
    assert_refused(
        result,
        "`from` must not carry data",
        "a Player that carries data cannot pay for the Loan",
    );
    assert!(s.loan().is_none());
}

/// The Loan's address, the Custody's token account and its TokenRecord can all be funded by anyone before the Deposit, and
/// then nothing is debited from the Player inside the account constraints: the program's own check of the Player is the only
/// one left.
#[test]
fn a_player_that_is_not_a_plain_wallet_cannot_deposit_even_when_every_account_to_create_is_funded()
{
    let mut s = pnft_setup();
    let k = s.k.clone();
    let loan_rent = s.w.h.svm.minimum_balance_for_rent_exemption(
        8 + <card_margin::state::Loan as anchor_lang::Space>::INIT_SPACE,
    );
    let funded = |lamports| solana_sdk::account::Account {
        lamports,
        data: vec![],
        owner: solana_sdk::system_program::ID,
        executable: false,
        rent_epoch: 0,
    };
    s.w.h
        .svm
        .set_account(loan_address(&k.mint), funded(loan_rent))
        .unwrap();
    let mint = k.mint;
    set_token_account(&mut s.w.h.svm, &k.custody_token, &mint, &k.custody, 0);
    s.w.h
        .svm
        .set_account(k.custody_record, funded(NEW_RECORD_RENT))
        .unwrap();
    let player = s.player_key();
    s.w.h
        .svm
        .set_account(
            player.pubkey(),
            solana_sdk::account::Account {
                data: vec![1; 80],
                ..funded(5_000_000_000)
            },
        )
        .unwrap();
    let fee_payer = s.funded(1_000_000_000);
    let ix = deposit_pnft_ix(&s.k);
    let result = s.w.h.send_logs(&fee_payer, &[&player], &[budget(), ix]);
    assert_refused(
        result,
        "PayerNotPlainWallet",
        "a Player that carries data, with nothing to debit",
    );
    assert_eq!(s.w.h.token_balance(&k.player_token), 1);
    assert_eq!(s.w.h.token_balance(&k.custody_token), 0);
}

type AccountChange = Box<dyn Fn(&mut solana_sdk::account::Account)>;

/// The mint must be a classic SPL mint: initialized, 82 bytes, no decimals, owned by the SPL Token program (not Token-2022).
#[test]
fn the_mint_must_be_an_initialized_classic_spl_mint_without_decimals() {
    let token_2022 = pk("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
    let cases: Vec<(&str, AccountChange)> = vec![
        ("a Token-2022 mint", Box::new(move |a| a.owner = token_2022)),
        ("decimals of 1", Box::new(|a| a.data[44] = 1)),
        (
            "a mint that is not initialized",
            Box::new(|a| a.data[45] = 0),
        ),
        ("a mint with trailing bytes", Box::new(|a| a.data.push(0))),
    ];
    for (what, change) in cases {
        let mut s = pnft_setup();
        let mint = s.k.mint;
        let mut account = s.w.h.svm.get_account(&mint).unwrap();
        change(&mut account);
        s.w.h.svm.set_account(mint, account).unwrap();
        refused(&mut s, "WrongPnftAccount", what);
    }
}

/// The MasterEdition must be owned by Token Metadata and carry the MasterEdition key.
#[test]
fn the_edition_must_be_owned_by_token_metadata_and_be_a_master_edition() {
    let cases: Vec<(&str, AccountChange)> = vec![
        (
            "an edition owned by another program",
            Box::new(|a| a.owner = solana_sdk::system_program::id()),
        ),
        (
            "an edition with another key byte",
            Box::new(|a| a.data[0] = 1),
        ),
    ];
    for (what, change) in cases {
        let mut s = pnft_setup();
        let edition = s.k.edition;
        let mut account = s.w.h.svm.get_account(&edition).unwrap();
        change(&mut account);
        s.w.h.svm.set_account(edition, account).unwrap();
        refused(&mut s, "WrongPnftAccount", what);
    }
}

/// The Player's TokenRecord must be the canonical account, owned by Token Metadata, and free of a locked transfer.
#[test]
fn the_players_token_record_must_be_canonical_owned_by_token_metadata_and_without_a_locked_transfer(
) {
    // Another address.
    let mut s = pnft_setup();
    let copy = Pubkey::new_unique();
    let account = s.w.h.svm.get_account(&s.k.player_record).unwrap();
    s.w.h.svm.set_account(copy, account).unwrap();
    s.k.player_record = copy;
    refused(&mut s, "WrongPnftAccount", "a record at another address");

    // The right address, owned by another program.
    let mut s = pnft_setup();
    let record = s.k.player_record;
    let mut account = s.w.h.svm.get_account(&record).unwrap();
    account.owner = solana_sdk::system_program::id();
    s.w.h.svm.set_account(record, account).unwrap();
    refused(
        &mut s,
        "WrongPnftAccount",
        "a record owned by another program",
    );

    // A locked transfer on its own: the optional revision, delegate and role are absent, the last field is present.
    let mut s = pnft_setup();
    let record = s.k.player_record;
    s.w.h.patch(&record, |d| {
        d[6] = 1;
        d[7..39].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused(&mut s, "PnftEncumbered", "a locked transfer on its own");
}
