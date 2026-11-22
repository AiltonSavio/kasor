use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::errors::CardMarginError;
use crate::state::{Loan, LoanState, CUSTODY_SEED, LOAN_SEED};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct Reclaim<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        has_one = card,
        constraint = loan.player == player.key() @ CardMarginError::NotLoanPlayer,
    )]
    pub loan: Account<'info, Loan>,
    /// CHECK: the Card named by the Loan.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: the Card's collection; Core checks it in the transfer.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: holds no data; signs the Card's return.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Metaplex Core program.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn reclaim_handler(ctx: Context<Reclaim>) -> Result<()> {
    match ctx.accounts.loan.state {
        LoanState::Deposited => return_card(&ctx),
        LoanState::Drawn => err!(CardMarginError::LoanNotDeposited),
    }
}

fn return_card(ctx: &Context<Reclaim>) -> Result<()> {
    let a = &ctx.accounts;
    let seeds: &[&[u8]] = &[CUSTODY_SEED, a.card.key.as_ref(), &[a.loan.custody_bump]];
    Transfer {
        core_program: &a.core_program,
        asset: &a.card,
        collection: &a.collection,
        payer: &a.player,
        authority: &a.custody,
        new_owner: &a.player,
        system_program: &a.system_program,
    }
    .invoke(&[seeds])
}
