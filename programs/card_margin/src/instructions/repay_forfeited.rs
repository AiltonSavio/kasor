use crate::errors::{check, CardMarginError};
use crate::events::ForfeitedRepaid;
use crate::state::{Config, CONFIG_SEED, POOL_SEED};
use crate::tokens;
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{Mint, Token, TokenAccount, TransferChecked};

#[derive(Accounts)]
pub struct RepayForfeited<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    #[account(mut, token::mint = usdc_mint, token::authority = admin)]
    pub admin_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        address = get_associated_token_address(&Pubkey::find_program_address(&[POOL_SEED], &crate::ID).0, &config.usdc_mint),
        token::mint = usdc_mint,
    )]
    pub pool_token: Account<'info, TokenAccount>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
}

/// The admin pays USDC into the Pool for forfeited principal, naming the forfeited total they expect: refused unless the
/// Config holds exactly that now. The money moves first, then the forfeited total falls by the same amount. `funded` is unchanged, because this replaces lent principal and is not new funding.
pub fn repay_forfeited_handler(
    ctx: Context<RepayForfeited>,
    amount: u64,
    expected_unpaid: u64,
) -> Result<()> {
    check!(amount > 0, CardMarginError::ZeroAmount);
    // The admin names the total they believe is still unpaid. A second payment built from the same intent, after the first
    // landed, finds a lower total and fails, whatever the client did or did not remember.
    check!(
        ctx.accounts.config.forfeited_unpaid == expected_unpaid,
        CardMarginError::ForfeitedTotalChanged
    );
    check!(
        amount <= ctx.accounts.config.forfeited_unpaid,
        CardMarginError::AboveForfeitedUnpaid
    );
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
    config.forfeited_unpaid = config
        .forfeited_unpaid
        .checked_sub(amount)
        .ok_or(CardMarginError::AboveForfeitedUnpaid)?;
    emit!(ForfeitedRepaid {
        amount,
        remaining: config.forfeited_unpaid,
    });
    Ok(())
}
