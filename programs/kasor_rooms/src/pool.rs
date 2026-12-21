//! The Mystery pool: Kasor's USDC that backs funded rooms, apart from every other pool. A room takes its reserve out
//! of it at the lock and returns what it does not owe. `reserved` is the sum of what every room's vault is recorded to
//! hold.
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{program::KasorRooms, room::Parties, RoomError};

pub const POOL_SEED: &[u8] = b"mystery-pool";
pub const POOL_USDC_SEED: &[u8] = b"mystery-usdc";

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct PoolSettings {
    /// What a new room copies. A room already open keeps what it copied.
    pub parties: Parties,
    /// The highest price a room's Pack may have, in USDC base units.
    pub largest_price: u64,
    /// Stops new rooms only. Every exit of an open room ignores it.
    pub paused: bool,
}

#[account]
#[derive(InitSpace)]
pub struct MysteryPool {
    pub bump: u8,
    pub admin: Pubkey,
    pub settings: PoolSettings,
    /// The sum of every room's `reserve_left`.
    pub reserved: u64,
}

impl MysteryPool {
    pub fn reserve(&mut self, amount: u64) -> Result<()> {
        self.reserved = self
            .reserved
            .checked_add(amount)
            .ok_or_else(|| error!(RoomError::Overflow))?;
        Ok(())
    }

    pub fn release(&mut self, amount: u64) -> Result<()> {
        self.reserved = self
            .reserved
            .checked_sub(amount)
            .ok_or_else(|| error!(RoomError::ReserveSpent))?;
        Ok(())
    }
}

/// Moves pool USDC, signed by the pool.
pub fn pay_from_pool<'info>(
    pool: &Account<'info, MysteryPool>,
    pool_usdc: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: AccountInfo<'info>,
    token_program: &Program<'info, Token>,
    amount: u64,
) -> Result<()> {
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            TransferChecked {
                from: pool_usdc.to_account_info(),
                mint: mint.to_account_info(),
                to,
                authority: pool.to_account_info(),
            },
            &[&[POOL_SEED, &[pool.bump]]],
        ),
        amount,
        mint.decimals,
    )
}

#[derive(Accounts)]
pub struct InitPool<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ RoomError::NotUpgradeAuthority)]
    pub program: Program<'info, KasorRooms>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ RoomError::NotUpgradeAuthority)]
    pub program_data: Account<'info, ProgramData>,
    #[account(init, payer = admin, space = 8 + MysteryPool::INIT_SPACE, seeds = [POOL_SEED], bump)]
    pub pool: Account<'info, MysteryPool>,
    pub pool_usdc_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = admin,
        seeds = [POOL_USDC_SEED],
        bump,
        token::mint = pool_usdc_mint,
        token::authority = pool
    )]
    pub pool_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn init_pool(ctx: Context<InitPool>, settings: PoolSettings) -> Result<()> {
    require_keys_eq!(
        settings.parties.usdc_mint,
        ctx.accounts.pool_usdc_mint.key(),
        RoomError::WrongMint
    );
    ctx.accounts.pool.set_inner(MysteryPool {
        bump: ctx.bumps.pool,
        admin: ctx.accounts.admin.key(),
        settings,
        reserved: 0,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct SetPool<'info> {
    #[account(address = pool.admin @ RoomError::NotPoolAdmin)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Account<'info, MysteryPool>,
}

/// New settings for rooms opened from now on. The mint never changes: the pool's USDC account is of the first one.
pub(crate) fn set_pool(ctx: Context<SetPool>, settings: PoolSettings, admin: Pubkey) -> Result<()> {
    let pool = &mut ctx.accounts.pool;
    require_keys_eq!(
        settings.parties.usdc_mint,
        pool.settings.parties.usdc_mint,
        RoomError::WrongMint
    );
    pool.settings = settings;
    pool.admin = admin;
    Ok(())
}

#[derive(Accounts)]
pub struct FundPool<'info> {
    pub funder: Signer<'info>,
    #[account(seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Account<'info, MysteryPool>,
    #[account(mut, seeds = [POOL_USDC_SEED], bump)]
    pub pool_usdc: Account<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint, token::authority = funder)]
    pub funder_usdc: Account<'info, TokenAccount>,
    #[account(address = pool.settings.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn fund_pool(ctx: Context<FundPool>, amount: u64) -> Result<()> {
    let a = &ctx.accounts;
    token::transfer_checked(
        CpiContext::new(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.funder_usdc.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: a.pool_usdc.to_account_info(),
                authority: a.funder.to_account_info(),
            },
        ),
        amount,
        a.usdc_mint.decimals,
    )
}

#[derive(Accounts)]
pub struct WithdrawPool<'info> {
    #[account(address = pool.admin @ RoomError::NotPoolAdmin)]
    pub admin: Signer<'info>,
    #[account(seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Account<'info, MysteryPool>,
    #[account(mut, seeds = [POOL_USDC_SEED], bump)]
    pub pool_usdc: Account<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint)]
    pub destination: Account<'info, TokenAccount>,
    #[account(address = pool.settings.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
}

/// Takes USDC no room has reserved: a room's reserve left this account when the room locked.
pub(crate) fn withdraw_pool(ctx: Context<WithdrawPool>, amount: u64) -> Result<()> {
    let a = &ctx.accounts;
    pay_from_pool(
        &a.pool,
        &a.pool_usdc,
        &a.usdc_mint,
        a.destination.to_account_info(),
        &a.token_program,
        amount,
    )
}
