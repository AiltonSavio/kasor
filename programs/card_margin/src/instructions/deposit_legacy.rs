use crate::engine;
use crate::errors::CardMarginError;
use crate::legacy_asset::{require_legacy_held_by, verify_legacy, LegacyTransfer};
use crate::pnft_asset::{require_plain_wallet, TOKEN_METADATA};
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_LEGACY};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::Token;

#[derive(Accounts)]
pub struct DepositLegacy<'info> {
    /// Holds the Card, signs the transfer, pays for the Custody's token account and for the Loan.
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = player, space = 8 + Loan::INIT_SPACE, seeds = [LOAN_SEED, card.key().as_ref()], bump)]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Card's mint, checked by `verify_legacy`.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, checked by `verify_legacy`.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition, checked by `verify_legacy`.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the Player's token account of the mint, checked in the handler.
    #[account(mut)]
    pub player_token: UncheckedAccount<'info>,
    /// CHECK: holds no data; the Card's holder from now on.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Custody's token account of the mint; Token Metadata creates it, the handler checks it after.
    #[account(mut)]
    pub custody_token: UncheckedAccount<'info>,
    /// CHECK: Token Metadata.
    #[account(address = TOKEN_METADATA @ CardMarginError::WrongTokenMetadataProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ CardMarginError::NotInstructionsSysvar)]
    pub sysvar_instructions: UncheckedAccount<'info>,
}

pub fn deposit_legacy_handler(ctx: Context<DepositLegacy>) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.player)?;
    let mint = a.card.key();
    verify_legacy(&a.card, &a.metadata, &a.edition)?;
    require_legacy_held_by(
        &a.player_token,
        &mint,
        &a.player.key(),
        CardMarginError::LegacyNotHeldByPlayer,
    )?;

    let (player, custody) = (a.player.to_account_info(), a.custody.to_account_info());
    LegacyTransfer {
        token: &a.player_token,
        token_owner: &player,
        destination_token: &a.custody_token,
        destination_owner: &custody,
        mint: &a.card,
        metadata: &a.metadata,
        authority: &player,
        payer: &player,
        system_program: &a.system_program,
        sysvar_instructions: &a.sysvar_instructions,
        token_program: &a.token_program,
        associated_token_program: &a.associated_token_program,
        token_metadata_program: &a.token_metadata_program,
    }
    .invoke(&[])?;
    require_legacy_held_by(
        &a.custody_token,
        &mint,
        &custody.key(),
        CardMarginError::LegacyNotInCustody,
    )?;

    let config_key = ctx.accounts.config.key();
    engine::open_loan(
        &mut ctx.accounts.config,
        config_key,
        &mut ctx.accounts.loan,
        STANDARD_LEGACY,
        ctx.bumps.loan,
        ctx.bumps.custody,
        ctx.accounts.player.key(),
        mint,
        Clock::get()?.unix_timestamp,
    )
}
