use crate::state::{Config, Limits, CONFIG_SEED};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
}

pub fn update_config_handler(
    ctx: Context<UpdateConfig>,
    attestor: Pubkey,
    limits: Limits,
) -> Result<()> {
    limits.validate()?;
    let config = &mut ctx.accounts.config;
    config.attestor = attestor;
    config.limits = limits;
    Ok(())
}
