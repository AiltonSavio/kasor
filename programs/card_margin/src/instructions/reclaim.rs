use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::engine::{self, RepayParts};
use crate::errors::{check, CardMarginError};
use crate::events::Reclaimed;
use crate::state::{
    require_known_version, Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED,
    STANDARD_CORE,
};
use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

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
    /// The accounts below are only needed to repay a drawn Loan; a Loan that was never drawn takes the Card back without them.
    #[account(mut, seeds = [CONFIG_SEED], bump)]
    pub config: Option<Box<Account<'info, Config>>>,
    #[account(mut)]
    pub pool_token: Option<Box<Account<'info, TokenAccount>>>,
    #[account(mut)]
    pub player_token: Option<Box<Account<'info, TokenAccount>>>,
    pub usdc_mint: Option<Box<Account<'info, Mint>>>,
    pub token_program: Option<Program<'info, Token>>,
}

pub fn reclaim_handler(ctx: Context<Reclaim>, expected_loan_number: u64) -> Result<()> {
    engine::require_standard(&ctx.accounts.loan, STANDARD_CORE)?;
    require_known_version(ctx.accounts.loan.version)?;
    check!(
        ctx.accounts.loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    let paid = match ctx.accounts.loan.state {
        LoanState::Deposited => 0,
        LoanState::Drawn => ctx.accounts.repay()?,
    };
    return_card(&ctx)?;
    let a = &ctx.accounts;
    emit!(Reclaimed {
        loan_number: a.loan.loan_number,
        card: a.card.key(),
        player: a.player.key(),
        paid,
    });
    Ok(())
}

impl<'info> Reclaim<'info> {
    fn repay(&mut self) -> Result<u64> {
        let missing = CardMarginError::RepaymentAccountsMissing;
        let config = self.config.as_deref_mut().ok_or(missing)?;
        let pool_token = self.pool_token.as_deref().ok_or(missing)?;
        let player_token = self.player_token.as_deref().ok_or(missing)?;
        let mint = self.usdc_mint.as_deref().ok_or(missing)?;
        let token_program = self.token_program.as_ref().ok_or(missing)?;
        engine::repay(
            config,
            &self.loan,
            &RepayParts {
                player: self.player.to_account_info(),
                player_token,
                pool_token,
                usdc_mint: mint,
                token_program: token_program.to_account_info(),
            },
        )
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
