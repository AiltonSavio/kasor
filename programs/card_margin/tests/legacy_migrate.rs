//! Ticket 116: can Collector Crypt turn a legacy Card in the Custody into a pNFT? Report section 6 left it open: the
//! Card's Metadata is mutable under Collector Crypt's update authority, and a migrated Card's token account would be
//! frozen, which a legacy `TransferV1` cannot move. Run against mainnet's Token Metadata with the Card really deposited;
//! the update authority of the Card and of its collection is swapped for a test key (PATCHED), so the test can sign what
//! Collector Crypt's could.
//!
//! Answer: no. `Migrate` is removed from Token Metadata (`Removed`, 75) and `Update` refuses a new token standard
//! (`InvalidTokenStandard`, 135), while an allowed update by the same key passes. If Metaplex ever brought migration
//! back, the legacy Draw and exits refuse the frozen Custody account by name (`LegacyCardFrozen`, tested in each
//! instruction's file) and the program would need a change before such a Card could leave.
mod common;

use common::*;
use solana_sdk::{pubkey::Pubkey, signature::Signer};

/// Token Metadata is not an Anchor program and logs only its error number: 75 is `Removed`, 135 `InvalidTokenStandard`
/// (`mpl-token-metadata`'s error list).
const REMOVED: &str = "custom program error: 0x4b";
const INVALID_TOKEN_STANDARD: &str = "custom program error: 0x87";

macro_rules! sdk {
    ($built:expr) => {{
        let built = $built;
        solana_sdk::instruction::Instruction {
            program_id: Pubkey::new_from_array(built.program_id.to_bytes()),
            accounts: built
                .accounts
                .iter()
                .map(|m| solana_sdk::instruction::AccountMeta {
                    pubkey: Pubkey::new_from_array(m.pubkey.to_bytes()),
                    is_signer: m.is_signer,
                    is_writable: m.is_writable,
                })
                .collect(),
            data: built.data,
        }
    }};
}

fn deposited_with_update_authority() -> (LegacySetup, solana_sdk::signature::Keypair) {
    let mut s = legacy_deposited();
    let authority = s.funded(5_000_000_000);
    s.become_update_authority(&authority.pubkey());
    (s, authority)
}

fn standard_byte(s: &LegacySetup) -> (u8, u8) {
    let data = s.w.h.svm.get_account(&s.k.metadata).unwrap().data;
    let o = metadata_offsets(&data).token_standard;
    (data[o], data[o + 1])
}

#[test]
fn token_metadata_has_removed_migrate_for_a_legacy_card_in_the_custody_or_a_wallet() {
    let mut with_rule_set = vec![0u8, 1, 1];
    with_rule_set.extend_from_slice(pk(FOUNDATION_RULE_SET).as_ref());
    for in_custody in [true, false] {
        for args in [
            vec![],
            vec![0u8, 1, 0],
            with_rule_set.clone(),
            vec![0u8, 0, 0],
        ] {
            let mut s = if in_custody {
                legacy_deposited()
            } else {
                legacy_setup()
            };
            let authority = s.funded(5_000_000_000);
            s.become_update_authority(&authority.pubkey());
            let (token, holder) = if in_custody {
                (s.k.custody_token, s.k.custody)
            } else {
                (s.k.player_token, s.k.player)
            };
            let ix = migrate_ix(
                &s.k,
                &token,
                &holder,
                &authority.pubkey(),
                &authority.pubkey(),
                &args,
            );
            let what = format!("Migrate (in Custody: {in_custody}) with arguments {args:?}");
            assert_refused(
                s.w.h.send_logs(&authority, &[], &[budget(), ix]),
                REMOVED,
                &what,
            );
            assert_eq!(standard_byte(&s), (1, 0), "{what}: still NonFungible");
            assert_eq!(
                s.w.h.svm.get_account(&token).unwrap().data[108],
                1,
                "{what}: not frozen"
            );
            assert!(
                !exists(&s.w.h, &token_record(&s.k.mint, &token)),
                "{what}: no TokenRecord"
            );
        }
    }
}

#[test]
fn token_metadata_refuses_a_new_token_standard_from_the_update_authority() {
    use mpl_token_metadata::{
        instructions::UpdateAsUpdateAuthorityV2Builder, types::TokenStandard,
    };
    for standard in [
        TokenStandard::ProgrammableNonFungible,
        TokenStandard::NonFungibleEdition,
        TokenStandard::Fungible,
    ] {
        let (mut s, authority) = deposited_with_update_authority();
        let key = |k: Pubkey| k.to_bytes().into();
        let ix = sdk!(UpdateAsUpdateAuthorityV2Builder::new()
            .authority(key(authority.pubkey()))
            .token(Some(key(s.k.custody_token)))
            .mint(key(s.k.mint))
            .metadata(key(s.k.metadata))
            .edition(Some(key(s.k.edition)))
            .payer(key(authority.pubkey()))
            .token_standard(standard)
            .instruction());
        assert_refused(
            s.w.h.send_logs(&authority, &[], &[budget(), ix]),
            INVALID_TOKEN_STANDARD,
            &format!("{standard:?}"),
        );
        assert_eq!(standard_byte(&s), (1, 0));
    }

    // The control: the same key's allowed update passes, so the refusal above is about the standard, not the signer.
    let (mut s, authority) = deposited_with_update_authority();
    let key = |k: Pubkey| k.to_bytes().into();
    let ix = sdk!(UpdateAsUpdateAuthorityV2Builder::new()
        .authority(key(authority.pubkey()))
        .mint(key(s.k.mint))
        .metadata(key(s.k.metadata))
        .payer(key(authority.pubkey()))
        .primary_sale_happened(true)
        .instruction());
    s.w.h
        .send_logs(&authority, &[], &[budget(), ix])
        .expect("an allowed update by the swapped update authority");
}

#[test]
fn a_card_edited_by_its_update_authority_in_the_custody_still_settles() {
    use mpl_token_metadata::instructions::UpdateAsUpdateAuthorityV2Builder;
    let (mut s, authority) = deposited_with_update_authority();
    s.draw(&LegacyDraw::valid()).expect("the Draw");
    let key = |k: Pubkey| k.to_bytes().into();
    let ix = sdk!(UpdateAsUpdateAuthorityV2Builder::new()
        .authority(key(authority.pubkey()))
        .mint(key(s.k.mint))
        .metadata(key(s.k.metadata))
        .payer(key(authority.pubkey()))
        .primary_sale_happened(true)
        .is_mutable(false)
        .instruction());
    s.w.h
        .send_logs(&authority, &[], &[budget(), ix])
        .expect("the edit");
    let sale = s.sale_by_player(50 * USDC);
    s.settle(&sale).expect("the Settle after the edit");
    assert_eq!(s.card_balance(&pk(MAINNET_DESTINATION)), 1);
}
