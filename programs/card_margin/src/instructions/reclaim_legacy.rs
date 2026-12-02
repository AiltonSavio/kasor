use crate::engine::{self, RepayParts};
use crate::errors::{check, CardMarginError};
use crate::events::Reclaimed;
use crate::legacy_asset::{
    require_legacy_destination, require_legacy_held_by, require_legacy_metadata_address,
    LegacyTransfer,
};
use crate::pnft_asset::{close_custody_token, require_plain_wallet, TOKEN_METADATA};
use crate::state::{
    require_known_version, Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED,
    STANDARD_LEGACY,
};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Mint, Token, TokenAccount};

#[derive(Accounts)]
pub struct ReclaimLegacy<'info> {
    /// Signs, repays and receives the Card and the Loan's rent.
    #[account(mut)]
    pub player: Signer<'info>,
    /// A plain wallet that signs the transfer, pays for the Player's token account when it is new and receives the
    /// emptied Custody token account's rent. The Player or anyone they bring.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        constraint = loan.player == player.key() @ CardMarginError::NotLoanPlayer,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Card's mint: the Loan's card.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, its address checked by the handler; Token Metadata reads it.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: holds no data; signs the Card's return.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Custody's token account of the mint, checked by the handler; closed here.
    #[account(mut)]
    pub custody_token: UncheckedAccount<'info>,
    /// CHECK: the Player's token account of the mint, checked by the handler.
    #[account(mut)]
    pub player_token: UncheckedAccount<'info>,
    /// CHECK: Token Metadata.
    #[account(address = TOKEN_METADATA @ CardMarginError::WrongTokenMetadataProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ CardMarginError::NotInstructionsSysvar)]
    pub sysvar_instructions: UncheckedAccount<'info>,
    /// The accounts below are only needed to repay a drawn Loan; a Loan that was never drawn takes the Card back without them.
    #[account(mut, seeds = [CONFIG_SEED], bump)]
    pub config: Option<Box<Account<'info, Config>>>,
    #[account(mut)]
    pub pool_token: Option<Box<Account<'info, TokenAccount>>>,
    #[account(mut)]
    pub player_usdc: Option<Box<Account<'info, TokenAccount>>>,
    pub usdc_mint: Option<Box<Account<'info, Mint>>>,
}

pub fn reclaim_legacy_handler(
    ctx: Context<ReclaimLegacy>,
    expected_loan_number: u64,
) -> Result<()> {
    engine::require_standard(&ctx.accounts.loan, STANDARD_LEGACY)?;
    require_plain_wallet(&ctx.accounts.payer)?;
    require_known_version(ctx.accounts.loan.version)?;
    check!(
        ctx.accounts.loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    {
        let a = &ctx.accounts;
        require_legacy_metadata_address(&a.card, &a.metadata)?;
        require_legacy_held_by(
            &a.custody_token,
            &a.card.key(),
            &a.custody.key(),
            CardMarginError::LegacyNotInCustody,
        )?;
        require_legacy_destination(
            &a.player_token,
            &a.card.key(),
            &a.player.key(),
            CardMarginError::WrongDestinationToken,
        )?;
    }
    let paid = match ctx.accounts.loan.state {
        LoanState::Deposited => 0,
        LoanState::Drawn => ctx.accounts.repay()?,
    };

    let a = &ctx.accounts;
    let mint = a.card.key();
    let seeds: &[&[u8]] = &[CUSTODY_SEED, mint.as_ref(), &[a.loan.custody_bump]];
    LegacyTransfer {
        token: &a.custody_token,
        token_owner: &a.custody,
        destination_token: &a.player_token,
        destination_owner: &a.player,
        mint: &a.card,
        metadata: &a.metadata,
        authority: &a.custody,
        payer: &a.payer,
        system_program: &a.system_program,
        sysvar_instructions: &a.sysvar_instructions,
        token_program: &a.token_program,
        associated_token_program: &a.associated_token_program,
        token_metadata_program: &a.token_metadata_program,
    }
    .invoke(&[seeds])?;
    close_custody_token(
        &a.token_program,
        &a.custody_token,
        &a.payer,
        &a.custody,
        seeds,
    )?;

    emit!(Reclaimed {
        loan_number: a.loan.loan_number,
        card: mint,
        player: a.player.key(),
        paid,
    });
    Ok(())
}

impl<'info> ReclaimLegacy<'info> {
    fn repay(&mut self) -> Result<u64> {
        let missing = CardMarginError::RepaymentAccountsMissing;
        let config = self.config.as_deref_mut().ok_or(missing)?;
        let pool_token = self.pool_token.as_deref().ok_or(missing)?;
        let player_token = self.player_usdc.as_deref().ok_or(missing)?;
        let mint = self.usdc_mint.as_deref().ok_or(missing)?;
        engine::repay(
            config,
            &self.loan,
            &RepayParts {
                player: self.player.to_account_info(),
                player_token,
                pool_token,
                usdc_mint: mint,
                token_program: self.token_program.to_account_info(),
            },
        )
    }
}
