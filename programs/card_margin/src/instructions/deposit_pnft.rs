use crate::engine;
use crate::errors::CardMarginError;
use crate::pnft_asset::{
    require_allowed_rule_set, require_clean_record, require_collector_crypt_collection,
    require_held_by, require_plain_wallet, require_rule_set_passed, verify_pnft, TransferV1,
    AUTH_RULES, TOKEN_METADATA,
};
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_PNFT};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::Token;

#[derive(Accounts)]
pub struct DepositPnft<'info> {
    /// Holds the pNFT, signs the transfer, pays for what it creates and for the Loan.
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = player, space = 8 + Loan::INIT_SPACE, seeds = [LOAN_SEED, card.key().as_ref()], bump)]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the pNFT's mint, checked by `verify_pnft`.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, checked by `verify_pnft`.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition, checked by `verify_pnft`.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the Player's token account of the mint, checked in the handler.
    #[account(mut)]
    pub player_token: UncheckedAccount<'info>,
    /// CHECK: the Player's TokenRecord, checked in the handler.
    #[account(mut)]
    pub player_record: UncheckedAccount<'info>,
    /// CHECK: holds no data; the pNFT's holder from now on.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Custody's token account of the mint; Token Metadata creates it.
    #[account(mut)]
    pub custody_token: UncheckedAccount<'info>,
    /// CHECK: the Custody's TokenRecord; Token Metadata creates it.
    #[account(mut)]
    pub custody_record: UncheckedAccount<'info>,
    /// CHECK: the rule set the Metadata names, or absent when it names none.
    pub rule_set: Option<UncheckedAccount<'info>>,
    /// CHECK: Token Metadata.
    #[account(address = TOKEN_METADATA @ CardMarginError::WrongTokenMetadataProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: Auth Rules.
    #[account(address = AUTH_RULES @ CardMarginError::WrongAuthRulesProgram)]
    pub auth_rules_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ CardMarginError::NotInstructionsSysvar)]
    pub sysvar_instructions: UncheckedAccount<'info>,
}

pub fn deposit_pnft_handler(ctx: Context<DepositPnft>) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.player)?;
    let mint = a.card.key();
    let facts = verify_pnft(&a.card, &a.metadata, &a.edition)?;
    require_collector_crypt_collection(&facts)?;
    let rule_set = a.rule_set.as_ref().map(|r| r.to_account_info());
    require_allowed_rule_set(&facts)?;
    require_rule_set_passed(&facts, rule_set.as_ref())?;
    require_held_by(
        &a.player_token,
        &mint,
        &a.player.key(),
        CardMarginError::PnftNotHeldByPlayer,
    )?;
    require_clean_record(&a.player_record, &mint, &a.player_token.key())?;

    let (player, custody) = (a.player.to_account_info(), a.custody.to_account_info());
    TransferV1 {
        token: &a.player_token,
        token_owner: &player,
        destination_token: &a.custody_token,
        destination_owner: &custody,
        mint: &a.card,
        metadata: &a.metadata,
        edition: &a.edition,
        owner_record: &a.player_record,
        destination_record: &a.custody_record,
        authority: &player,
        payer: &player,
        system_program: &a.system_program,
        sysvar_instructions: &a.sysvar_instructions,
        token_program: &a.token_program,
        associated_token_program: &a.associated_token_program,
        auth_rules_program: &a.auth_rules_program,
        token_metadata_program: &a.token_metadata_program,
        rule_set: rule_set.as_ref(),
    }
    .invoke(&[])?;
    require_held_by(
        &a.custody_token,
        &mint,
        &custody.key(),
        CardMarginError::PnftNotInCustody,
    )?;
    // Token Metadata leaves a record that already exists at the destination as it is: it must be clean too.
    require_clean_record(&a.custody_record, &mint, &a.custody_token.key())?;

    let config_key = ctx.accounts.config.key();
    engine::open_loan(
        &mut ctx.accounts.config,
        config_key,
        &mut ctx.accounts.loan,
        STANDARD_PNFT,
        ctx.bumps.loan,
        ctx.bumps.custody,
        ctx.accounts.player.key(),
        mint,
        Clock::get()?.unix_timestamp,
    )
}
