//! The hand-built legacy `TransferV1` against Metaplex's published builder (`mpl-token-metadata`) with no edition, no
//! TokenRecords and no rule set: the same program, the same data and every one of the 17 accounts with the same address,
//! signer flag and writable flag.
mod common;

use card_margin::legacy_asset::{legacy_transfer_instruction, LegacyTransferKeys};
use common::*;
use mpl_token_metadata::instructions::TransferV1Builder;
use solana_sdk::pubkey::Pubkey;

#[test]
fn the_hand_built_legacy_transfer_matches_metaplexs_builder_account_for_account() {
    let k = LegacyTransferKeys {
        token: Pubkey::new_unique(),
        token_owner: Pubkey::new_unique(),
        destination_token: Pubkey::new_unique(),
        destination_owner: Pubkey::new_unique(),
        mint: Pubkey::new_unique(),
        metadata: Pubkey::new_unique(),
        authority: Pubkey::new_unique(),
        payer: Pubkey::new_unique(),
        system_program: solana_sdk::system_program::id(),
        sysvar_instructions: pk(SYSVAR_INSTRUCTIONS),
        token_program: anchor_spl::token::ID,
        associated_token_program: pk(ATA_PROGRAM),
    };
    let mut b = TransferV1Builder::new();
    b.token(k.token.to_bytes().into())
        .token_owner(k.token_owner.to_bytes().into())
        .destination_token(k.destination_token.to_bytes().into())
        .destination_owner(k.destination_owner.to_bytes().into())
        .mint(k.mint.to_bytes().into())
        .metadata(k.metadata.to_bytes().into())
        .edition(None)
        .token_record(None)
        .destination_token_record(None)
        .authority(k.authority.to_bytes().into())
        .payer(k.payer.to_bytes().into())
        .system_program(k.system_program.to_bytes().into())
        .sysvar_instructions(k.sysvar_instructions.to_bytes().into())
        .spl_token_program(k.token_program.to_bytes().into())
        .spl_ata_program(k.associated_token_program.to_bytes().into())
        .authorization_rules_program(None)
        .authorization_rules(None)
        .amount(1);
    let theirs = b.instruction();
    let ours = legacy_transfer_instruction(&k);
    assert_eq!(ours.program_id.to_bytes(), theirs.program_id.to_bytes());
    assert_eq!(ours.data, theirs.data);
    assert_eq!(ours.accounts.len(), 17);
    assert_eq!(ours.accounts.len(), theirs.accounts.len());
    for (i, (a, b)) in ours.accounts.iter().zip(theirs.accounts.iter()).enumerate() {
        assert_eq!(
            a.pubkey.to_bytes(),
            b.pubkey.to_bytes(),
            "account {i}: address"
        );
        assert_eq!(a.is_signer, b.is_signer, "account {i}: signer flag");
        assert_eq!(a.is_writable, b.is_writable, "account {i}: writable flag");
    }
}
