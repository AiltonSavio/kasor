use crate::errors::KasorError;
use crate::instructions::split_delivery::{
    check_answer, check_late, check_quote, finish_decision, reimburse_pool_address, split_signs,
};
use crate::legacy_asset::{
    require_legacy_destination, require_legacy_held_by, require_legacy_metadata_address,
    verify_legacy, LegacyTransfer,
};
use crate::pnft_asset::{close_custody_token, TOKEN_METADATA};
use crate::quote::QuoteArgs;
use crate::state::{
    Config, PackSplit, SplitConfig, CONFIG_SEED, PACK_SPLIT_SEED, SPLIT_CONFIG_SEED,
    SPLIT_RESERVE_SEED,
};
use crate::tokens::require_plain_wallet;
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Mint, Token, TokenAccount};

/// A Collector Crypt Legacy NFT the split holds, not frozen and unencumbered.
fn check_held(
    card: &AccountInfo,
    metadata: &AccountInfo,
    edition: &AccountInfo,
    split_token: &AccountInfo,
    split: &Pubkey,
) -> Result<()> {
    verify_legacy(card, metadata, edition)?;
    require_legacy_held_by(
        split_token,
        &card.key(),
        split,
        KasorError::CardNotHeldBySplit,
    )
}

/// The Legacy NFT's transfer out of the split, signed by its seeds, and the close of its emptied token account.
struct LegacyMove<'a, 'info> {
    split: &'a Account<'info, PackSplit>,
    card: &'a AccountInfo<'info>,
    metadata: &'a AccountInfo<'info>,
    split_token: &'a AccountInfo<'info>,
    to: &'a AccountInfo<'info>,
    to_token: &'a AccountInfo<'info>,
    payer: &'a AccountInfo<'info>,
    system_program: &'a AccountInfo<'info>,
    sysvar_instructions: &'a AccountInfo<'info>,
    token_program: &'a AccountInfo<'info>,
    associated_token_program: &'a AccountInfo<'info>,
    token_metadata_program: &'a AccountInfo<'info>,
}

fn hand_over(m: &LegacyMove) -> Result<()> {
    let split = m.split.to_account_info();
    split_signs(m.split, |seeds| {
        LegacyTransfer {
            token: m.split_token,
            token_owner: &split,
            destination_token: m.to_token,
            destination_owner: m.to,
            mint: m.card,
            metadata: m.metadata,
            authority: &split,
            payer: m.payer,
            system_program: m.system_program,
            sysvar_instructions: m.sysvar_instructions,
            token_program: m.token_program,
            associated_token_program: m.associated_token_program,
            token_metadata_program: m.token_metadata_program,
        }
        .invoke(&[seeds])?;
        close_custody_token(m.token_program, m.split_token, m.payer, &split, seeds)
    })
}

#[derive(Accounts)]
pub struct ConfirmDeliveryLegacy<'info> {
    /// Kasor's server, a plain wallet: pays for the winner's token account when it is new and receives the rent of the
    /// split's emptied token account.
    #[account(mut, address = split.server @ KasorError::NotSplitServer)]
    pub server: Signer<'info>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the Card's mint, checked by `verify_legacy`.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, checked by `verify_legacy`.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition, checked by `verify_legacy`.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the split's token account of the mint, checked by the handler; closed here.
    #[account(mut)]
    pub split_token: UncheckedAccount<'info>,
    /// CHECK: compared with the holder of the confirmed answer.
    pub winner: UncheckedAccount<'info>,
    /// CHECK: the winner's token account of the mint, checked by the handler.
    #[account(mut)]
    pub winner_token: UncheckedAccount<'info>,
    #[account(mut, seeds = [SPLIT_RESERVE_SEED, split.key().as_ref()], bump)]
    pub reserve: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = reimburse_pool_address(&config.usdc_mint))]
    pub reimburse_pool: Box<Account<'info, TokenAccount>>,
    /// CHECK: Collector Crypt's policy, pinned by the Config; read by `verify_quote`.
    #[account(address = config.cc_policy)]
    pub cc_policy: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar, pinned by its address.
    #[account(address = instructions_sysvar::ID @ KasorError::NotInstructionsSysvar)]
    pub instructions: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ KasorError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: Token Metadata.
    #[account(address = TOKEN_METADATA @ KasorError::WrongTokenMetadataProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
}

pub fn confirm_delivery_legacy_handler(
    mut ctx: Context<ConfirmDeliveryLegacy>,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
    _delivery_signature: [u8; 64],
) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.server)?;
    let now = check_answer(&a.split, &a.split_config, answer, &a.winner.key())?;
    check_held(
        &a.card,
        &a.metadata,
        &a.edition,
        &a.split_token,
        &a.split.key(),
    )?;
    require_legacy_destination(
        &a.winner_token,
        &a.card.key(),
        &a.winner.key(),
        KasorError::WrongDestinationToken,
    )?;
    check_quote(
        &a.split,
        &a.config,
        &a.cc_policy,
        &a.instructions,
        &a.card.key(),
        answer,
        quote,
        ed25519_ix_index,
        now,
    )?;
    hand_over(&LegacyMove {
        split: &a.split,
        card: &a.card,
        metadata: &a.metadata,
        split_token: &a.split_token,
        to: &a.winner,
        to_token: &a.winner_token,
        payer: &a.server,
        system_program: &a.system_program,
        sysvar_instructions: &a.instructions,
        token_program: &a.token_program,
        associated_token_program: &a.associated_token_program,
        token_metadata_program: &a.token_metadata_program,
    })?;
    let card = a.card.key();
    let a = &mut ctx.accounts;
    finish_decision(
        &a.token_program,
        &mut a.split,
        &mut a.split_config,
        &a.reserve,
        &a.usdc_mint,
        &a.reimburse_pool,
        card,
        answer,
    )
}

#[derive(Accounts)]
pub struct ReleaseLateLegacy<'info> {
    /// A plain wallet: pays for the Treasury's token account when it is new and receives the split's.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    /// CHECK: the Card's mint: the split's token account must hold it.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, its address checked by the handler; Token Metadata reads it.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the split's token account of the mint, checked by the handler; closed here.
    #[account(mut)]
    pub split_token: UncheckedAccount<'info>,
    /// CHECK: Kasor's Treasury, named by the Config.
    #[account(address = config.treasury @ KasorError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the Treasury's token account of the mint, checked by the handler.
    #[account(mut)]
    pub treasury_token: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ KasorError::NotInstructionsSysvar)]
    pub sysvar_instructions: UncheckedAccount<'info>,
    /// CHECK: Token Metadata.
    #[account(address = TOKEN_METADATA @ KasorError::WrongTokenMetadataProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
}

/// Only the destination is fixed, so the Card is checked as a Loan's exit checks it: its Metadata's address and the
/// split's holding.
pub fn release_late_legacy_handler(ctx: Context<ReleaseLateLegacy>) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.payer)?;
    check_late(&a.split)?;
    require_legacy_metadata_address(&a.card, &a.metadata)?;
    require_legacy_held_by(
        &a.split_token,
        &a.card.key(),
        &a.split.key(),
        KasorError::CardNotHeldBySplit,
    )?;
    require_legacy_destination(
        &a.treasury_token,
        &a.card.key(),
        &a.treasury.key(),
        KasorError::WrongDestinationToken,
    )?;
    hand_over(&LegacyMove {
        split: &a.split,
        card: &a.card,
        metadata: &a.metadata,
        split_token: &a.split_token,
        to: &a.treasury,
        to_token: &a.treasury_token,
        payer: &a.payer,
        system_program: &a.system_program,
        sysvar_instructions: &a.sysvar_instructions,
        token_program: &a.token_program,
        associated_token_program: &a.associated_token_program,
        token_metadata_program: &a.token_metadata_program,
    })
}
