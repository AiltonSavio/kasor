//! `cc_buyback` checks the sale's sibling instructions and does not accept an SPL Token transfer of the Card (`AssetNotDelivered`).
//! Token Metadata no longer lets anyone turn a legacy NFT into a pNFT: `Migrate` answers `Removed` and `Update` refuses a
//! new token standard.
use crate::errors::{check, check_keys_eq, fail, KasorError};
use crate::pnft_asset::{
    coption, decode_metadata, edition_address, metadata_address, MetadataFacts,
    COLLECTOR_CRYPT_PNFT_COLLECTION, KEY_MASTER_EDITION_V2, MINT_LEN, TOKEN_ACCOUNT_LEN,
    TOKEN_METADATA,
};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token;

const TOKEN_STANDARD_NON_FUNGIBLE: u8 = 0;
const TOKEN_STATE_INITIALIZED: u8 = 1;
const TOKEN_STATE_FROZEN: u8 = 2;

fn is_master_edition(data: &[u8]) -> bool {
    // The key (1), the supply (8), the maximum supply's tag (1), then its value (8) when the tag is 1.
    let shortest = match data.get(9) {
        Some(0) => 10,
        Some(1) => 18,
        _ => return false,
    };
    data.first() == Some(&KEY_MASTER_EDITION_V2) && data.len() >= shortest
}

pub fn verify_legacy(
    mint: &AccountInfo,
    metadata: &AccountInfo,
    edition: &AccountInfo,
) -> Result<MetadataFacts> {
    let wrong = || fail(KasorError::WrongLegacyAccount);
    check_keys_eq!(*mint.owner, token::ID, KasorError::WrongLegacyAccount);
    check_keys_eq!(
        edition.key(),
        edition_address(&mint.key()),
        KasorError::WrongLegacyAccount
    );
    {
        let data = mint.try_borrow_data()?;
        let supply = data
            .get(36..44)
            .and_then(|slice| slice.try_into().ok())
            .map(u64::from_le_bytes);
        let ok = data.len() == MINT_LEN
            && coption(&data, 0).flatten() == Some(edition.key())
            && supply == Some(1)
            && data.get(44) == Some(&0)
            && data.get(45) == Some(&1)
            && coption(&data, 46).flatten() == Some(edition.key());
        if !ok {
            return Err(wrong());
        }
    }
    check_keys_eq!(
        *edition.owner,
        TOKEN_METADATA,
        KasorError::WrongLegacyAccount
    );
    if !is_master_edition(&edition.try_borrow_data()?) {
        return Err(wrong());
    }
    check_keys_eq!(
        metadata.key(),
        metadata_address(&mint.key()),
        KasorError::WrongLegacyAccount
    );
    check_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        KasorError::WrongLegacyAccount
    );
    let facts = decode_metadata(&metadata.try_borrow_data()?).ok_or_else(wrong)?;
    check_keys_eq!(facts.mint, mint.key(), KasorError::WrongLegacyAccount);
    check!(
        facts.token_standard == Some(TOKEN_STANDARD_NON_FUNGIBLE)
            && !facts.has_programmable_config
            && !facts.has_collection_details,
        KasorError::NotALegacyNft
    );
    check!(
        facts.collection == Some((true, COLLECTOR_CRYPT_PNFT_COLLECTION)),
        KasorError::LegacyCollectionMismatch
    );
    Ok(facts)
}

struct LegacyToken {
    mint: Pubkey,
    owner: Pubkey,
    amount: u64,
    state: u8,
    has_delegate: bool,
    has_close_authority: bool,
}

fn read_legacy_token(account: &AccountInfo) -> Option<LegacyToken> {
    if *account.owner != token::ID {
        return None;
    }
    let data = account.try_borrow_data().ok()?;
    if data.len() != TOKEN_ACCOUNT_LEN {
        return None;
    }
    let state = *data.get(108)?;
    if state != TOKEN_STATE_INITIALIZED && state != TOKEN_STATE_FROZEN {
        return None;
    }
    Some(LegacyToken {
        mint: Pubkey::new_from_array(data.get(0..32)?.try_into().ok()?),
        owner: Pubkey::new_from_array(data.get(32..64)?.try_into().ok()?),
        amount: u64::from_le_bytes(data.get(64..72)?.try_into().ok()?),
        state,
        has_delegate: coption(&data, 72)?.is_some(),
        has_close_authority: coption(&data, 129)?.is_some(),
    })
}

pub fn require_legacy_held_by(
    token: &AccountInfo,
    mint: &Pubkey,
    owner: &Pubkey,
    not_held: KasorError,
) -> Result<()> {
    check_keys_eq!(
        token.key(),
        get_associated_token_address(owner, mint),
        KasorError::WrongLegacyAccount
    );
    let facts = read_legacy_token(token).ok_or_else(|| fail(not_held))?;
    if !(facts.mint == *mint && facts.owner == *owner && facts.amount == 1) {
        return Err(not_held.into());
    }
    check!(
        facts.state != TOKEN_STATE_FROZEN,
        KasorError::LegacyCardFrozen
    );
    check!(
        !facts.has_delegate && !facts.has_close_authority,
        KasorError::LegacyEncumbered
    );
    Ok(())
}

pub fn require_legacy_destination(
    token: &AccountInfo,
    mint: &Pubkey,
    owner: &Pubkey,
    wrong: KasorError,
) -> Result<()> {
    check_keys_eq!(
        token.key(),
        get_associated_token_address(owner, mint),
        wrong
    );
    if token.data_is_empty() && *token.owner == anchor_lang::system_program::ID {
        return Ok(());
    }
    let facts = read_legacy_token(token).ok_or_else(|| fail(wrong))?;
    if !(facts.mint == *mint && facts.owner == *owner && facts.state == TOKEN_STATE_INITIALIZED) {
        return Err(wrong.into());
    }
    Ok(())
}

pub fn require_legacy_metadata_address(mint: &AccountInfo, metadata: &AccountInfo) -> Result<()> {
    check_keys_eq!(
        metadata.key(),
        metadata_address(&mint.key()),
        KasorError::WrongLegacyAccount
    );
    check_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        KasorError::WrongLegacyAccount
    );
    Ok(())
}

pub struct LegacyTransferKeys {
    pub token: Pubkey,
    pub token_owner: Pubkey,
    pub destination_token: Pubkey,
    pub destination_owner: Pubkey,
    pub mint: Pubkey,
    pub metadata: Pubkey,
    pub authority: Pubkey,
    pub payer: Pubkey,
    pub system_program: Pubkey,
    pub sysvar_instructions: Pubkey,
    pub token_program: Pubkey,
    pub associated_token_program: Pubkey,
}

pub fn legacy_transfer_instruction(k: &LegacyTransferKeys) -> Instruction {
    let meta = |pubkey: Pubkey, writable: bool, signer: bool| AccountMeta {
        pubkey,
        is_signer: signer,
        is_writable: writable,
    };
    let none = meta(TOKEN_METADATA, false, false);
    let mut data = vec![49u8, 0];
    data.extend_from_slice(&1u64.to_le_bytes());
    data.push(0);
    Instruction {
        program_id: TOKEN_METADATA,
        accounts: vec![
            meta(k.token, true, false),
            meta(k.token_owner, false, false),
            meta(k.destination_token, true, false),
            meta(k.destination_owner, false, false),
            meta(k.mint, false, false),
            meta(k.metadata, true, false),
            none.clone(),
            none.clone(),
            none.clone(),
            meta(k.authority, false, true),
            meta(k.payer, true, true),
            meta(k.system_program, false, false),
            meta(k.sysvar_instructions, false, false),
            meta(k.token_program, false, false),
            meta(k.associated_token_program, false, false),
            none.clone(),
            none,
        ],
        data,
    }
}

pub struct LegacyTransfer<'a, 'info> {
    pub token: &'a AccountInfo<'info>,
    pub token_owner: &'a AccountInfo<'info>,
    pub destination_token: &'a AccountInfo<'info>,
    pub destination_owner: &'a AccountInfo<'info>,
    pub mint: &'a AccountInfo<'info>,
    pub metadata: &'a AccountInfo<'info>,
    pub authority: &'a AccountInfo<'info>,
    pub payer: &'a AccountInfo<'info>,
    pub system_program: &'a AccountInfo<'info>,
    pub sysvar_instructions: &'a AccountInfo<'info>,
    pub token_program: &'a AccountInfo<'info>,
    pub associated_token_program: &'a AccountInfo<'info>,
    pub token_metadata_program: &'a AccountInfo<'info>,
}

impl<'a, 'info> LegacyTransfer<'a, 'info> {
    pub fn invoke(&self, signer_seeds: &[&[&[u8]]]) -> Result<()> {
        let instruction = legacy_transfer_instruction(&LegacyTransferKeys {
            token: self.token.key(),
            token_owner: self.token_owner.key(),
            destination_token: self.destination_token.key(),
            destination_owner: self.destination_owner.key(),
            mint: self.mint.key(),
            metadata: self.metadata.key(),
            authority: self.authority.key(),
            payer: self.payer.key(),
            system_program: self.system_program.key(),
            sysvar_instructions: self.sysvar_instructions.key(),
            token_program: self.token_program.key(),
            associated_token_program: self.associated_token_program.key(),
        });
        let infos: Vec<AccountInfo<'info>> = [
            self.token,
            self.token_owner,
            self.destination_token,
            self.destination_owner,
            self.mint,
            self.metadata,
            self.authority,
            self.payer,
            self.system_program,
            self.sysvar_instructions,
            self.token_program,
            self.associated_token_program,
            self.token_metadata_program,
        ]
        .iter()
        .map(|info| (*info).clone())
        .collect();
        invoke_signed(&instruction, &infos, signer_seeds)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_master_edition_is_its_key_its_supply_and_its_optional_max_supply() {
        let mut none = vec![KEY_MASTER_EDITION_V2];
        none.extend_from_slice(&5u64.to_le_bytes());
        none.push(0);
        assert!(is_master_edition(&none));
        let mut some = none.clone();
        *some.last_mut().unwrap() = 1;
        assert!(!is_master_edition(&some), "a max supply cut short");
        some.extend_from_slice(&0u64.to_le_bytes());
        assert!(is_master_edition(&some));
        let mut padded = some.clone();
        padded.resize(282, 0);
        assert!(is_master_edition(&padded), "the old 282-byte allocation");
        let mut print = some.clone();
        print[0] = 1;
        assert!(
            !is_master_edition(&print),
            "an Edition (a print) is not a MasterEdition"
        );
        let mut bad_tag = none.clone();
        *bad_tag.last_mut().unwrap() = 2;
        assert!(!is_master_edition(&bad_tag));
        assert!(!is_master_edition(&[]));
    }
}
