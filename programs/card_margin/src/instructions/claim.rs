use crate::errors::CardMarginError;
use crate::events::Claimed;
use crate::state::{Config, CLAIM_SEED, CONFIG_SEED};
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

#[derive(Accounts)]
pub struct Claim<'info> {
    pub player: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: holds no data; signs only the transfer below.
    #[account(seeds = [CLAIM_SEED, player.key().as_ref()], bump)]
    pub claim_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority.key(), &config.usdc_mint) @ CardMarginError::WrongClaimToken,
    )]
    pub claim_token: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        constraint = destination.mint == config.usdc_mint
            && destination.owner == player.key()
            && destination.key() != claim_token.key() @ CardMarginError::WrongPlayerDestination,
    )]
    pub destination: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// Moves everything in the Player's Claim account to an account of the Player's. The Claim account stays open.
pub fn claim_handler(ctx: Context<Claim>) -> Result<()> {
    let a = &ctx.accounts;
    let amount = a.claim_token.amount;
    require!(amount > 0, CardMarginError::NothingToClaim);
    let player = a.player.key();
    let bump = ctx.bumps.claim_authority;
    let seeds: &[&[u8]] = &[CLAIM_SEED, player.as_ref(), &[bump]];
    token::transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.claim_token.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: a.destination.to_account_info(),
                authority: a.claim_authority.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        a.usdc_mint.decimals,
    )?;
    emit!(Claimed { player, amount });
    Ok(())
}
