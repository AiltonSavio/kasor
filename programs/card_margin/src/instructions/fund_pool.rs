use crate::errors::{check, CardMarginError};
use crate::state::{Config, CONFIG_SEED};
use crate::tokens;
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{Mint, Token, TokenAccount, TransferChecked};

#[derive(Accounts)]
pub struct FundPool<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    #[account(mut, token::mint = usdc_mint, token::authority = admin)]
    pub admin_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        address = get_associated_token_address(&Pubkey::find_program_address(&[crate::state::POOL_SEED], &crate::ID).0, &config.usdc_mint),
        token::mint = usdc_mint,
    )]
    pub pool_token: Account<'info, TokenAccount>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
}

pub fn fund_pool_handler(ctx: Context<FundPool>, amount: u64) -> Result<()> {
    check!(amount > 0, CardMarginError::ZeroAmount);
    let a = &ctx.accounts;
    tokens::transfer_checked(
        CpiContext::new(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.admin_token.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: a.pool_token.to_account_info(),
                authority: a.admin.to_account_info(),
            },
        ),
        amount,
        a.usdc_mint.decimals,
    )?;
    let config = &mut ctx.accounts.config;
    config.funded = config
        .funded
        .checked_add(amount)
        .ok_or(CardMarginError::SettingOutOfBounds)?;
    Ok(())
}
