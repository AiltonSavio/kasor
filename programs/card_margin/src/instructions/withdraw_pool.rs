use crate::errors::{check, CardMarginError};
use crate::state::{Config, CONFIG_SEED, POOL_SEED};
use crate::tokens;
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{Mint, Token, TokenAccount, TransferChecked};

#[derive(Accounts)]
pub struct WithdrawPool<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    /// CHECK: holds no data; signs only the transfer below.
    #[account(seeds = [POOL_SEED], bump = config.pool_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        address = get_associated_token_address(&pool_authority.key(), &config.usdc_mint),
        token::mint = usdc_mint,
    )]
    pub pool_token: Account<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint, token::authority = admin)]
    pub admin_token: Account<'info, TokenAccount>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
}

pub fn withdraw_pool_handler(ctx: Context<WithdrawPool>, amount: u64) -> Result<()> {
    check!(amount > 0, CardMarginError::ZeroAmount);
    let a = &ctx.accounts;
    let seeds: &[&[u8]] = &[POOL_SEED, &[a.config.pool_bump]];
    tokens::transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.pool_token.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: a.admin_token.to_account_info(),
                authority: a.pool_authority.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        a.usdc_mint.decimals,
    )?;
    let config = &mut ctx.accounts.config;
    config.funded = config.funded.saturating_sub(amount);
    Ok(())
}
