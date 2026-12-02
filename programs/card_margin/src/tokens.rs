//! Helpers shared by the instructions that pay out of the Custody, the Pool and the Claim account.
use crate::errors::{fail, CardMarginError};
use crate::state::{CLAIM_SEED, POOL_SEED};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::solana_program::system_program;
use anchor_spl::associated_token::{self, get_associated_token_address_with_program_id, Create};
use anchor_spl::token::{self, CloseAccount, TokenAccount, TransferChecked};

const TOKEN_CLOSE_ACCOUNT: u8 = 9;
const TOKEN_TRANSFER_CHECKED: u8 = 12;
const ASSOCIATED_TOKEN_CREATE_IDEMPOTENT: u8 = 1;

/// The three calls below send what `anchor_spl`'s functions of the same names send: the same program, account order,
/// flags, data and account infos. They build the instruction here, because `spl_token`'s packer for every token
/// instruction costs the program about 8 KB.
pub fn transfer_checked<'info>(
    ctx: CpiContext<'_, '_, '_, 'info, TransferChecked<'info>>,
    amount: u64,
    decimals: u8,
) -> Result<()> {
    let a = ctx.accounts;
    let mut data = Vec::with_capacity(10);
    data.push(TOKEN_TRANSFER_CHECKED);
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(decimals);
    let ix = Instruction {
        program_id: token::ID,
        accounts: vec![
            AccountMeta::new(*a.from.key, false),
            AccountMeta::new_readonly(*a.mint.key, false),
            AccountMeta::new(*a.to.key, false),
            AccountMeta::new_readonly(*a.authority.key, true),
        ],
        data,
    };
    invoke_signed(&ix, &[a.from, a.mint, a.to, a.authority], ctx.signer_seeds).map_err(Into::into)
}

pub fn close_account<'info>(ctx: CpiContext<'_, '_, '_, 'info, CloseAccount<'info>>) -> Result<()> {
    let a = ctx.accounts;
    let ix = Instruction {
        program_id: token::ID,
        accounts: vec![
            AccountMeta::new(*a.account.key, false),
            AccountMeta::new(*a.destination.key, false),
            AccountMeta::new_readonly(*a.authority.key, true),
        ],
        data: vec![TOKEN_CLOSE_ACCOUNT],
    };
    invoke_signed(
        &ix,
        &[a.account, a.destination, a.authority],
        ctx.signer_seeds,
    )
    .map_err(Into::into)
}

/// The associated account's address in the instruction is derived from the authority, the mint and the token program,
/// as `spl_associated_token_account` derives it, not taken from the account passed.
pub fn create_idempotent<'info>(ctx: CpiContext<'_, '_, '_, 'info, Create<'info>>) -> Result<()> {
    let a = ctx.accounts;
    let associated_token = get_associated_token_address_with_program_id(
        a.authority.key,
        a.mint.key,
        a.token_program.key,
    );
    let ix = Instruction {
        program_id: associated_token::ID,
        accounts: vec![
            AccountMeta::new(*a.payer.key, true),
            AccountMeta::new(associated_token, false),
            AccountMeta::new_readonly(*a.authority.key, false),
            AccountMeta::new_readonly(*a.mint.key, false),
            AccountMeta::new_readonly(system_program::ID, false),
            AccountMeta::new_readonly(*a.token_program.key, false),
        ],
        data: vec![ASSOCIATED_TOKEN_CREATE_IDEMPOTENT],
    };
    invoke_signed(
        &ix,
        &[
            a.payer,
            a.associated_token,
            a.authority,
            a.mint,
            a.system_program,
            a.token_program,
        ],
        ctx.signer_seeds,
    )
    .map_err(Into::into)
}

pub fn pool_authority(bump: u8) -> Result<Pubkey> {
    Pubkey::create_program_address(&[POOL_SEED, &[bump]], &crate::ID)
        .map_err(|_| fail(CardMarginError::WrongPoolToken))
}

pub fn claim_authority(player: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[CLAIM_SEED, player.as_ref()], &crate::ID)
}

pub struct TokenView {
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
    pub frozen: bool,
}

/// Reads an initialized classic SPL token account, or `None` when the account is anything else.
pub fn read_token_account(account: &AccountInfo) -> Option<TokenView> {
    if *account.owner != token::ID {
        return None;
    }
    let data = account.try_borrow_data().ok()?;
    let state = *data.get(108)?;
    if data.len() != TokenAccount::LEN || state == 0 {
        return None;
    }
    Some(TokenView {
        mint: Pubkey::new_from_array(data.get(0..32)?.try_into().ok()?),
        owner: Pubkey::new_from_array(data.get(32..64)?.try_into().ok()?),
        amount: u64::from_le_bytes(data.get(64..72)?.try_into().ok()?),
        frozen: state == 2,
    })
}

#[cfg(kani)]
mod kani_proofs {
    use super::*;

    #[kani::proof]
    fn proof_read_token_account_no_panic() {
        let key = Pubkey::new_from_array([0u8; 32]);
        let owner = token::ID;
        let mut lamports = 0u64;
        let mut buf: [u8; 170] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let info = AccountInfo::new(
            &key,
            false,
            false,
            &mut lamports,
            &mut buf[..len],
            &owner,
            false,
            0,
        );
        if let Some(view) = read_token_account(&info) {
            assert_eq!(len, TokenAccount::LEN);
            assert_eq!(view.frozen, buf[108] == 2);
        }
    }
}
