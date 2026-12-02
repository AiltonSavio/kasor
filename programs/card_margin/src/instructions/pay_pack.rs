//! Buying a Pack Split's pack (ticket 77, ADR 0007). Kasor's server sends, at the top level and in this order: compute
//! budget instructions, one Ed25519 verification of Collector Crypt's own signed pack message, the pack's memo, then
//! `pay_pack`. The program reads the pack message to check that the pack was asked for by this split, is paid from its
//! escrow, costs exactly its pot and goes to its Collector Crypt treasury; it pays, and backs the pot from Kasor's
//! reimbursement pool in the same instruction.
use crate::errors::CardMarginError;
use crate::pack_message::{
    parse_pack_message, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM, PACK_MEMO_LEN,
};
use crate::quote::{ed25519_signed, ED25519_PROGRAM};
use crate::state::{
    Config, PackSplit, SplitConfig, SplitState, CONFIG_SEED, PACK_SPLIT_SEED, REIMBURSE_SEED,
    SPLIT_CONFIG_SEED, SPLIT_RESERVE_SEED,
};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{get_stack_height, TRANSACTION_LEVEL_STACK_HEIGHT};
use anchor_lang::solana_program::sysvar::instructions::{
    load_current_index_checked, load_instruction_at_checked,
};
use anchor_lang::Discriminator;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{Mint, Token, TokenAccount, TransferChecked};

#[derive(Accounts)]
pub struct PayPack<'info> {
    #[account(address = split.server @ CardMarginError::NotSplitServer)]
    pub server: Signer<'info>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, address = get_associated_token_address(&split.key(), &config.usdc_mint))]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [SPLIT_RESERVE_SEED, split.key().as_ref()], bump)]
    pub reserve: Box<Account<'info, TokenAccount>>,
    /// CHECK: a PDA with no data; it only signs for the reimbursement pool.
    #[account(seeds = [REIMBURSE_SEED], bump)]
    pub reimburse_authority: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&reimburse_authority.key(), &config.usdc_mint))]
    pub reimburse_pool: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = split.cc_treasury @ CardMarginError::PackWrongTreasury)]
    pub cc_treasury: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the instructions sysvar, pinned by its address.
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

/// What the payment's transaction carries besides `pay_pack`: the key that signed the pack message, the message, and the
/// transaction's own memo.
struct Payment {
    signer: Pubkey,
    pack_message: Vec<u8>,
    memo: Vec<u8>,
}

/// Reads the whole transaction: only compute budget instructions, then exactly one Ed25519 verification, one Memo and
/// one `pay_pack` (this one, the last), all at the top level.
fn read_payment(instructions: &AccountInfo) -> Result<Payment> {
    require!(
        get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT,
        CardMarginError::NotTopLevel
    );
    let current = usize::from(load_current_index_checked(instructions)?);
    let at = |i: usize| load_instruction_at_checked(i, instructions).ok();
    let mut index = 0usize;
    let mut ix = at(index).ok_or(CardMarginError::UnexpectedInstruction)?;
    while ix.program_id == COMPUTE_BUDGET_PROGRAM {
        index = index.saturating_add(1);
        ix = at(index).ok_or(CardMarginError::UnexpectedInstruction)?;
    }
    require_keys_eq!(
        ix.program_id,
        ED25519_PROGRAM,
        CardMarginError::UnexpectedInstruction
    );
    let (signer, pack_message) = ed25519_signed(&ix.data)?;
    let (signer, pack_message) = (Pubkey::new_from_array(signer), pack_message.to_vec());
    let memo = at(index.saturating_add(1)).ok_or(CardMarginError::UnexpectedInstruction)?;
    require!(
        memo.program_id == MEMO_PROGRAM && memo.accounts.is_empty(),
        CardMarginError::UnexpectedInstruction
    );
    let pay_index = index.saturating_add(2);
    let pay = at(pay_index).ok_or(CardMarginError::UnexpectedInstruction)?;
    require!(
        pay.program_id == crate::ID
            && pay.data.get(..8) == Some(crate::instruction::PayPack::DISCRIMINATOR),
        CardMarginError::UnexpectedInstruction
    );
    require!(pay_index == current, CardMarginError::UnexpectedInstruction);
    require!(
        at(pay_index.saturating_add(1)).is_none(),
        CardMarginError::UnexpectedInstruction
    );
    Ok(Payment {
        signer,
        pack_message,
        memo: memo.data,
    })
}

pub fn pay_pack_handler(ctx: Context<PayPack>, expiry: i64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let split_key = ctx.accounts.split.key();
    let split = &ctx.accounts.split;
    let config = &ctx.accounts.split_config;
    // a rotated server key is revoked for every split, open ones included
    require_keys_eq!(split.server, config.server, CardMarginError::NotSplitServer);
    require!(
        split.state == SplitState::Full,
        CardMarginError::SplitNotFull
    );
    require!(now <= split.buy_deadline, CardMarginError::BuyClosed);
    require!(expiry > now, CardMarginError::ReservationExpired);
    let in_flight = config
        .in_flight
        .checked_add(split.pot)
        .ok_or(CardMarginError::InFlightCapReached)?;
    require!(
        in_flight <= config.in_flight_cap,
        CardMarginError::InFlightCapReached
    );

    let payment = read_payment(&ctx.accounts.instructions)?;
    let pack = parse_pack_message(&payment.pack_message)?;
    require!(
        payment.signer == pack.fee_payer && pack.fee_payer == split.cc_fee_payer,
        CardMarginError::NotCcSigned
    );
    require!(
        pack.requester == split_key && pack.source == ctx.accounts.escrow.key(),
        CardMarginError::PackNotForSplit
    );
    require_keys_eq!(
        pack.mint,
        ctx.accounts.config.usdc_mint,
        CardMarginError::WrongMint
    );
    require_keys_eq!(
        pack.destination,
        split.cc_treasury,
        CardMarginError::PackWrongTreasury
    );
    require!(
        pack.amount == split.pot,
        CardMarginError::PackAmountMismatch
    );
    require!(payment.memo == pack.memo, CardMarginError::MemoMismatch);
    let memo: [u8; PACK_MEMO_LEN] = pack
        .memo
        .try_into()
        .map_err(|_| error!(CardMarginError::PackMalformed))?;

    let a = &ctx.accounts;
    let pot = split.pot;
    let id = split.split_id.to_le_bytes();
    let split_seeds: &[&[u8]] = &[PACK_SPLIT_SEED, &id, &[split.bump]];
    crate::tokens::transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.escrow.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: a.cc_treasury.to_account_info(),
                authority: a.split.to_account_info(),
            },
            &[split_seeds],
        ),
        pot,
        a.usdc_mint.decimals,
    )?;
    let pool_seeds: &[&[u8]] = &[REIMBURSE_SEED, &[ctx.bumps.reimburse_authority]];
    crate::tokens::transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.reimburse_pool.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: a.reserve.to_account_info(),
                authority: a.reimburse_authority.to_account_info(),
            },
            &[pool_seeds],
        ),
        pot,
        a.usdc_mint.decimals,
    )?;

    let decide_secs = ctx.accounts.split.decide_secs;
    let split = &mut ctx.accounts.split;
    split.memo = memo;
    split.state = SplitState::Paid;
    split.decide_deadline = now
        .checked_add(decide_secs)
        .ok_or(CardMarginError::SettingOutOfBounds)?;
    ctx.accounts.split_config.in_flight = in_flight;
    Ok(())
}
