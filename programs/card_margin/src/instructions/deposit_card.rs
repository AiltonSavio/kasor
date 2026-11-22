use crate::core_asset::{read_card, Transfer, CORE_PROGRAM};
use crate::errors::CardMarginError;
use crate::state::{
    Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, LOAN_VERSION, STANDARD_CORE,
};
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
    require_keys_eq!(
        card.owner,
        a.player.key(),
        CardMarginError::CardNotHeldByPlayer
    );
    require_keys_eq!(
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

    let config = &mut ctx.accounts.config;
    let loan_number = config.next_loan_number;
    config.next_loan_number = loan_number
        .checked_add(1)
        .ok_or(CardMarginError::SettingOutOfBounds)?;

    let loan = &mut ctx.accounts.loan;
    loan.version = LOAN_VERSION;
    loan.bump = ctx.bumps.loan;
    loan.custody_bump = ctx.bumps.custody;
    loan.state = LoanState::Deposited;
    loan.standard = STANDARD_CORE;
    loan.loan_number = loan_number;
    loan.pool = ctx.accounts.config.key();
    loan.player = ctx.accounts.player.key();
    loan.card = ctx.accounts.card.key();
    loan.principal = 0;
    loan.fee = 0;
    loan.floor = 0;
    loan.window_end = 0;
    loan.deadline = 0;
    loan.deposited_at = Clock::get()?.unix_timestamp;
    loan.drawn_at = 0;
    Ok(())
}
