//! The hand-built `TransferV1` against Metaplex's published builder (`mpl-token-metadata`): the same program, the same data
//! and every one of the 17 accounts with the same address, signer flag and writable flag, with and without a rule set.
mod common;

use card_margin::pnft_asset::{transfer_v1_instruction, TransferV1Keys};
use common::*;
use mpl_token_metadata::instructions::TransferV1Builder;
use solana_sdk::pubkey::Pubkey;

fn keys(rule_set: Option<Pubkey>) -> TransferV1Keys {
    TransferV1Keys {
        token: Pubkey::new_unique(),
        token_owner: Pubkey::new_unique(),
        destination_token: Pubkey::new_unique(),
        destination_owner: Pubkey::new_unique(),
        mint: Pubkey::new_unique(),
        metadata: Pubkey::new_unique(),
        edition: Pubkey::new_unique(),
        owner_record: Pubkey::new_unique(),
        destination_record: Pubkey::new_unique(),
        authority: Pubkey::new_unique(),
        payer: Pubkey::new_unique(),
        system_program: solana_sdk::system_program::id(),
        sysvar_instructions: pk(SYSVAR_INSTRUCTIONS),
        token_program: anchor_spl::token::ID,
        associated_token_program: pk(ATA_PROGRAM),
        auth_rules_program: pk(AUTH_RULES),
        rule_set,
    }
}

fn metaplex(k: &TransferV1Keys) -> solana_sdk::instruction::Instruction {
    let mut b = TransferV1Builder::new();
    b.token(k.token.to_bytes().into())
        .token_owner(k.token_owner.to_bytes().into())
        .destination_token(k.destination_token.to_bytes().into())
        .destination_owner(k.destination_owner.to_bytes().into())
        .mint(k.mint.to_bytes().into())
        .metadata(k.metadata.to_bytes().into())
        .edition(Some(k.edition.to_bytes().into()))
        .token_record(Some(k.owner_record.to_bytes().into()))
        .destination_token_record(Some(k.destination_record.to_bytes().into()))
        .authority(k.authority.to_bytes().into())
        .payer(k.payer.to_bytes().into())
        .system_program(k.system_program.to_bytes().into())
        .sysvar_instructions(k.sysvar_instructions.to_bytes().into())
        .spl_token_program(k.token_program.to_bytes().into())
        .spl_ata_program(k.associated_token_program.to_bytes().into())
        /* a client passes the Auth Rules program only together with a rule set */
        .authorization_rules_program(k.rule_set.map(|_| k.auth_rules_program.to_bytes().into()))
        .authorization_rules(k.rule_set.map(|r| r.to_bytes().into()))
        .amount(1);
    let built = b.instruction();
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
}

#[test]
fn the_hand_built_transfer_matches_metaplexs_builder_account_for_account() {
    for rule_set in [Some(pk(FOUNDATION_RULE_SET)), None] {
        let k = keys(rule_set);
        let ours = transfer_v1_instruction(&k);
        let theirs = metaplex(&k);
        assert_eq!(ours.program_id, theirs.program_id, "the program");
        assert_eq!(ours.data, theirs.data, "the data (rule set: {rule_set:?})");
        assert_eq!(ours.accounts.len(), 17);
        assert_eq!(ours.accounts.len(), theirs.accounts.len());
        for (i, (a, b)) in ours.accounts.iter().zip(theirs.accounts.iter()).enumerate() {
            assert_eq!(
                a.pubkey, b.pubkey,
                "account {i}: address (rule set: {rule_set:?})"
            );
            assert_eq!(
                a.is_signer, b.is_signer,
                "account {i}: signer flag (rule set: {rule_set:?})"
            );
            assert_eq!(
                a.is_writable, b.is_writable,
                "account {i}: writable flag (rule set: {rule_set:?})"
            );
        }
    }
}
