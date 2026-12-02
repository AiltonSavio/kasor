use crate::errors::{check, CardMarginError};
use crate::events::TreasurySet;
use crate::state::{Config, CONFIG_SEED};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct SetTreasury<'info> {
    pub admin: Signer<'info>,
    /// The wallet that will receive every forfeited Card. It signs, so an address nobody holds the key to cannot be set.
    pub treasury: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
}

/// Names the Treasury once. It cannot be changed afterwards, so every Loan that can be forfeited was drawn with the
/// Treasury already fixed.
pub fn set_treasury_handler(ctx: Context<SetTreasury>) -> Result<()> {
    let treasury = ctx.accounts.treasury.key();
    check!(
        treasury != Pubkey::default(),
        CardMarginError::InvalidTreasury
    );
    let config = &mut ctx.accounts.config;
    check!(
        config.treasury == Pubkey::default(),
        CardMarginError::TreasuryAlreadySet
    );
    config.treasury = treasury;
    emit!(TreasurySet { treasury });
    Ok(())
}
