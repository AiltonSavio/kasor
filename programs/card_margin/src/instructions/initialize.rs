use crate::errors::CardMarginError;
use crate::loader_state::{programdata_address, UpgradeableProgramData};
use crate::program::CardMargin;
use crate::state::{Config, Limits, CONFIG_SEED, CONFIG_VERSION, POOL_SEED};
use crate::tokens;
use anchor_lang::prelude::*;
use anchor_spl::associated_token::{AssociatedToken, Create};
use anchor_spl::token::{Mint, Token};

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(constraint = programdata_address(&program)? == Some(program_data.key()) @ CardMarginError::NotUpgradeAuthority)]
    pub program: Program<'info, CardMargin>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ CardMarginError::NotUpgradeAuthority)]
    pub program_data: Account<'info, UpgradeableProgramData>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    /// CHECK: holds no data; only its address is used, as the owner of the Pool's USDC account.
    #[account(seeds = [POOL_SEED], bump)]
    pub pool_authority: UncheckedAccount<'info>,
    pub usdc_mint: Account<'info, Mint>,
    /// CHECK: created below as the Pool authority's associated token account for the USDC mint.
    #[account(mut)]
    pub pool_token: UncheckedAccount<'info>,
    /// CHECK: only its address and that it is an executable program are recorded.
    #[account(executable)]
    pub cc_program: UncheckedAccount<'info>,
    /// CHECK: must be owned by `cc_program`; the Draw checks its layout.
    #[account(owner = cc_program.key() @ CardMarginError::PolicyNotOwnedByCcBuyback)]
    pub cc_policy: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn initialize_handler(
    ctx: Context<Initialize>,
    attestor: Pubkey,
    limits: Limits,
) -> Result<()> {
    limits.validate()?;
    let a = &ctx.accounts;
    tokens::create_idempotent(CpiContext::new(
        a.associated_token_program.to_account_info(),
        Create {
            payer: a.admin.to_account_info(),
            associated_token: a.pool_token.to_account_info(),
            authority: a.pool_authority.to_account_info(),
            mint: a.usdc_mint.to_account_info(),
            system_program: a.system_program.to_account_info(),
            token_program: a.token_program.to_account_info(),
        },
    ))?;
    let config = &mut ctx.accounts.config;
    config.version = CONFIG_VERSION;
    config.bump = ctx.bumps.config;
    config.pool_bump = ctx.bumps.pool_authority;
    config.paused = false;
    config.admin = ctx.accounts.admin.key();
    config.attestor = attestor;
    config.usdc_mint = ctx.accounts.usdc_mint.key();
    config.cc_program = ctx.accounts.cc_program.key();
    config.cc_policy = ctx.accounts.cc_policy.key();
    config.limits = limits;
    config.outstanding_principal = 0;
    config.funded = 0;
    config.next_loan_number = 1;
    config.treasury = Pubkey::default();
    config.forfeited_unpaid = 0;
    Ok(())
}
