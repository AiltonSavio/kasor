use crate::core_asset::{read_card, Transfer, CORE_PROGRAM};
use crate::engine;
use crate::errors::{check_keys_eq, CardMarginError};
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_CORE};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct DepositCard<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = player, space = 8 + Loan::INIT_SPACE, seeds = [LOAN_SEED, card.key().as_ref()], bump)]
    pub loan: Account<'info, Loan>,
    /// CHECK: read and checked by `read_card`: a Core asset, held by the Player, with no plugin of its holder's.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: must be the collection the Card belongs to; Core checks it again in the transfer.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: holds no data; it is only the Card's holder, and signs its return in `reclaim`.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Metaplex Core program.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn deposit_card_handler(ctx: Context<DepositCard>) -> Result<()> {
    let a = &ctx.accounts;
    let card = read_card(&a.card)?;
    check_keys_eq!(
        card.owner,
        a.player.key(),
        CardMarginError::CardNotHeldByPlayer
    );
    check_keys_eq!(
        card.collection,
        a.collection.key(),
        CardMarginError::CollectionMismatch
    );

    Transfer {
        core_program: &a.core_program,
        asset: &a.card,
        collection: &a.collection,
        payer: &a.player,
        authority: &a.player,
        new_owner: &a.custody,
        system_program: &a.system_program,
    }
    .invoke(&[])?;

    let config_key = ctx.accounts.config.key();
    engine::open_loan(
        &mut ctx.accounts.config,
        config_key,
        &mut ctx.accounts.loan,
        STANDARD_CORE,
        ctx.bumps.loan,
        ctx.bumps.custody,
        ctx.accounts.player.key(),
        ctx.accounts.card.key(),
        Clock::get()?.unix_timestamp,
    )
}
