use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::errors::CardMarginError;
use crate::events::Reclaimed;
use crate::state::{
    require_known_version, Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, POOL_SEED,
};
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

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
    require_known_version(ctx.accounts.loan.version)?;
    require!(
        ctx.accounts.loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    let paid = match ctx.accounts.loan.state {
        LoanState::Deposited => 0,
        LoanState::Drawn => repay(&mut ctx.accounts.config_and_payment()?)?,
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

struct Payment<'a, 'info> {
    config: &'a mut Account<'info, Config>,
    loan: &'a Loan,
    player: &'a Signer<'info>,
    player_token: &'a Account<'info, TokenAccount>,
    pool_token: &'a Account<'info, TokenAccount>,
    mint: &'a Account<'info, Mint>,
    token_program: &'a Program<'info, Token>,
}

impl<'info> Reclaim<'info> {
    fn config_and_payment(&mut self) -> Result<Payment<'_, 'info>> {
        let missing = CardMarginError::RepaymentAccountsMissing;
        let config = self.config.as_deref_mut().ok_or(missing)?;
        let pool_token = self.pool_token.as_deref().ok_or(missing)?;
        let player_token = self.player_token.as_deref().ok_or(missing)?;
        let mint = self.usdc_mint.as_deref().ok_or(missing)?;
        let token_program = self.token_program.as_ref().ok_or(missing)?;
        require_keys_eq!(mint.key(), config.usdc_mint, CardMarginError::WrongMint);
        let pool_authority =
            Pubkey::create_program_address(&[POOL_SEED, &[config.pool_bump]], &crate::ID)
                .map_err(|_| CardMarginError::WrongPoolToken)?;
        require_keys_eq!(
            pool_token.key(),
            get_associated_token_address(&pool_authority, &config.usdc_mint),
            CardMarginError::WrongPoolToken
        );
        require!(
            player_token.mint == config.usdc_mint && player_token.owner == self.player.key(),
            CardMarginError::WrongPlayerToken
        );
        Ok(Payment {
            config,
            loan: &self.loan,
            player: &self.player,
            player_token,
            pool_token,
            mint,
            token_program,
        })
    }
}

/// The Player pays principal plus fee into the Pool; returns what was paid.
fn repay(p: &mut Payment) -> Result<u64> {
    let debt = p
        .loan
        .principal
        .checked_add(p.loan.fee)
        .ok_or(CardMarginError::AboveLoanCap)?;
    token::transfer_checked(
        CpiContext::new(
            p.token_program.to_account_info(),
            TransferChecked {
                from: p.player_token.to_account_info(),
                mint: p.mint.to_account_info(),
                to: p.pool_token.to_account_info(),
                authority: p.player.to_account_info(),
            },
        ),
        debt,
        p.mint.decimals,
    )?;
    p.config.outstanding_principal = p
        .config
        .outstanding_principal
        .checked_sub(p.loan.principal)
        .ok_or(CardMarginError::AboveTotalCap)?;
    Ok(debt)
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
