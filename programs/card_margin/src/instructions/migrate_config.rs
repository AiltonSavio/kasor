use crate::errors::{check_keys_eq, fail, CardMarginError};
use crate::state::{Config, ConfigV1, CONFIG_SEED, CONFIG_V1_LEN, CONFIG_VERSION};
use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use anchor_lang::Discriminator;

#[derive(Accounts)]
pub struct MigrateConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    /// CHECK: read by hand, because the old layout does not deserialize as `Config`.
    #[account(mut, seeds = [CONFIG_SEED], bump, owner = crate::ID)]
    pub config: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// Moves the Config account from layout version 1 to version 2: reads the old fields, grows the account (the admin pays
/// the rent) and writes the whole new layout with an empty Treasury and nothing forfeited. It accepts exactly a
/// version 1 account of the old size, and a version 2 account of the new size, which it leaves as it is.
pub fn migrate_config_handler(ctx: Context<MigrateConfig>) -> Result<()> {
    let info = ctx.accounts.config.to_account_info();
    let new_len = 8 + Config::INIT_SPACE;
    let old = {
        let data = info.try_borrow_data()?;
        let version = data
            .get(8)
            .copied()
            .filter(|_| data.get(..8) == Some(Config::DISCRIMINATOR))
            .ok_or(CardMarginError::UnknownConfigLayout)?;
        match (version, data.len()) {
            (CONFIG_VERSION, len) if len == new_len => {
                let current = Config::try_deserialize(&mut &data[..])?;
                check_keys_eq!(
                    current.admin,
                    ctx.accounts.admin.key(),
                    CardMarginError::NotAdmin
                );
                return Ok(());
            }
            (1, CONFIG_V1_LEN) => {
                let mut body = data.get(8..).ok_or(CardMarginError::UnknownConfigLayout)?;
                ConfigV1::deserialize(&mut body)
                    .map_err(|_| fail(CardMarginError::UnknownConfigLayout))?
            }
            _ => return Err(fail(CardMarginError::UnknownConfigLayout)),
        }
    };
    check_keys_eq!(
        old.admin,
        ctx.accounts.admin.key(),
        CardMarginError::NotAdmin
    );
    let missing = Rent::get()?
        .minimum_balance(new_len)
        .saturating_sub(info.lamports());
    if missing > 0 {
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.admin.to_account_info(),
                    to: info.clone(),
                },
            ),
            missing,
        )?;
    }
    info.realloc(new_len, false)?;
    let migrated = Config {
        version: CONFIG_VERSION,
        bump: old.bump,
        pool_bump: old.pool_bump,
        paused: old.paused,
        admin: old.admin,
        attestor: old.attestor,
        usdc_mint: old.usdc_mint,
        cc_program: old.cc_program,
        cc_policy: old.cc_policy,
        limits: old.limits,
        outstanding_principal: old.outstanding_principal,
        funded: old.funded,
        next_loan_number: old.next_loan_number,
        treasury: Pubkey::default(),
        forfeited_unpaid: 0,
    };
    let mut data = info.try_borrow_mut_data()?;
    let mut body = data
        .get_mut(8..)
        .ok_or(CardMarginError::UnknownConfigLayout)?;
    body.fill(0);
    migrated.serialize(&mut body)?;
    Ok(())
}
