use crate::errors::KasorError;
use crate::instructions::split_delivery::{
    check_answer, check_late, check_quote, finish_decision, reimburse_pool_address, split_signs,
};
use crate::pnft_asset::{
    close_custody_token, read_named_rule_set, require_allowed_rule_set, require_clean_record,
    require_collector_crypt_collection, require_exit_rule_set, require_held_by,
    require_rule_set_passed, require_usable_destination, verify_pnft, TransferV1, AUTH_RULES,
    TOKEN_METADATA,
};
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

/// The pNFT's own accounts, read the same way by its confirmation and its late release.
struct HeldPnft<'a, 'info> {
    card: &'a AccountInfo<'info>,
    metadata: &'a AccountInfo<'info>,
    edition: &'a AccountInfo<'info>,
    split_token: &'a AccountInfo<'info>,
    split_record: &'a AccountInfo<'info>,
    rule_set: Option<AccountInfo<'info>>,
}

impl HeldPnft<'_, '_> {
    /// A Collector Crypt pNFT under the Foundation rule set (or none) that the split holds, unencumbered: what a split
    /// may hand to a winner.
    fn check(&self, split: &Pubkey) -> Result<()> {
        let facts = verify_pnft(self.card, self.metadata, self.edition)?;
        require_collector_crypt_collection(&facts)?;
        require_allowed_rule_set(&facts)?;
        require_rule_set_passed(&facts, self.rule_set.as_ref())?;
        let mint = self.card.key();
        require_held_by(
            self.split_token,
            &mint,
            split,
            KasorError::CardNotHeldBySplit,
        )?;
        require_clean_record(self.split_record, &mint, &self.split_token.key())
    }

    /// A pNFT the split holds, passed with the rule set its Metadata names now: what may go to the Treasury. Only the
    /// destination is fixed, so a Card whose rule set changed while it waited still leaves.
    fn check_exit(&self, split: &Pubkey) -> Result<()> {
        let named = read_named_rule_set(self.card, self.metadata)?;
        require_exit_rule_set(named, self.rule_set.as_ref())?;
        require_held_by(
            self.split_token,
            &self.card.key(),
            split,
            KasorError::CardNotHeldBySplit,
        )
    }
}

/// Where the pNFT goes and who pays for its new token account and TokenRecord.
struct PnftMove<'a, 'info> {
    split: &'a Account<'info, PackSplit>,
    to: &'a AccountInfo<'info>,
    to_token: &'a AccountInfo<'info>,
    to_record: &'a AccountInfo<'info>,
    payer: &'a AccountInfo<'info>,
    system_program: &'a AccountInfo<'info>,
    sysvar_instructions: &'a AccountInfo<'info>,
    token_program: &'a AccountInfo<'info>,
    associated_token_program: &'a AccountInfo<'info>,
    auth_rules_program: &'a AccountInfo<'info>,
    token_metadata_program: &'a AccountInfo<'info>,
}

fn hand_over<'info>(held: &HeldPnft<'_, 'info>, m: &PnftMove<'_, 'info>) -> Result<()> {
    let split = m.split.to_account_info();
    split_signs(m.split, |seeds| {
        TransferV1 {
            token: held.split_token,
            token_owner: &split,
            destination_token: m.to_token,
            destination_owner: m.to,
            mint: held.card,
            metadata: held.metadata,
            edition: held.edition,
            owner_record: held.split_record,
            destination_record: m.to_record,
            authority: &split,
            payer: m.payer,
            system_program: m.system_program,
            sysvar_instructions: m.sysvar_instructions,
            token_program: m.token_program,
            associated_token_program: m.associated_token_program,
            auth_rules_program: m.auth_rules_program,
            token_metadata_program: m.token_metadata_program,
            rule_set: held.rule_set.as_ref(),
        }
        .invoke(&[seeds])?;
        close_custody_token(m.token_program, held.split_token, m.payer, &split, seeds)
    })
}

#[derive(Accounts)]
pub struct ConfirmDeliveryPnft<'info> {
    /// Kasor's server, a plain wallet: pays for the winner's token account and TokenRecord and receives the rent of
    /// the split's emptied token account and record.
    #[account(mut, address = split.server @ KasorError::NotSplitServer)]
    pub server: Signer<'info>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the pNFT's mint, checked by `verify_pnft`.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, checked by `verify_pnft`.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition, checked by `verify_pnft`.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the split's token account of the mint, checked by the handler; closed here.
    #[account(mut)]
    pub split_token: UncheckedAccount<'info>,
    /// CHECK: the split's TokenRecord, checked by the handler; Token Metadata closes it.
    #[account(mut)]
    pub split_record: UncheckedAccount<'info>,
    /// CHECK: compared with the holder of the confirmed answer.
    pub winner: UncheckedAccount<'info>,
    /// CHECK: the winner's token account of the mint, checked by the handler.
    #[account(mut)]
    pub winner_token: UncheckedAccount<'info>,
    /// CHECK: the winner's TokenRecord, checked by the handler.
    #[account(mut)]
    pub winner_record: UncheckedAccount<'info>,
    /// CHECK: the rule set the Metadata names, or absent when it names none.
    pub rule_set: Option<UncheckedAccount<'info>>,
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
    /// CHECK: Auth Rules.
    #[account(address = AUTH_RULES @ KasorError::WrongAuthRulesProgram)]
    pub auth_rules_program: UncheckedAccount<'info>,
}

pub fn confirm_delivery_pnft_handler(
    mut ctx: Context<ConfirmDeliveryPnft>,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
    _delivery_signature: [u8; 64],
) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.server)?;
    let now = check_answer(&a.split, &a.split_config, answer, &a.winner.key())?;
    let held = HeldPnft {
        card: &a.card,
        metadata: &a.metadata,
        edition: &a.edition,
        split_token: &a.split_token,
        split_record: &a.split_record,
        rule_set: a.rule_set.as_ref().map(|r| r.to_account_info()),
    };
    held.check(&a.split.key())?;
    require_usable_destination(
        &a.winner_token,
        &a.winner_record,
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
    hand_over(
        &held,
        &PnftMove {
            split: &a.split,
            to: &a.winner,
            to_token: &a.winner_token,
            to_record: &a.winner_record,
            payer: &a.server,
            system_program: &a.system_program,
            sysvar_instructions: &a.instructions,
            token_program: &a.token_program,
            associated_token_program: &a.associated_token_program,
            auth_rules_program: &a.auth_rules_program,
            token_metadata_program: &a.token_metadata_program,
        },
    )?;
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
pub struct ReleaseLatePnft<'info> {
    /// A plain wallet: pays for the Treasury's token account and TokenRecord and receives the split's.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    /// CHECK: the pNFT's mint: the split's token account must hold it.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, its address checked by the handler; Token Metadata reads it.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition; Token Metadata checks it.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the split's token account of the mint, checked by the handler; closed here.
    #[account(mut)]
    pub split_token: UncheckedAccount<'info>,
    /// CHECK: the split's TokenRecord; Token Metadata checks it and closes it.
    #[account(mut)]
    pub split_record: UncheckedAccount<'info>,
    /// CHECK: Kasor's Treasury, named by the Config.
    #[account(address = config.treasury @ KasorError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the Treasury's token account of the mint, checked by the handler.
    #[account(mut)]
    pub treasury_token: UncheckedAccount<'info>,
    /// CHECK: the Treasury's TokenRecord, checked by the handler.
    #[account(mut)]
    pub treasury_record: UncheckedAccount<'info>,
    /// CHECK: the rule set the Metadata names, or absent when it names none.
    pub rule_set: Option<UncheckedAccount<'info>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ KasorError::NotInstructionsSysvar)]
    pub sysvar_instructions: UncheckedAccount<'info>,
    /// CHECK: Token Metadata.
    #[account(address = TOKEN_METADATA @ KasorError::WrongTokenMetadataProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: Auth Rules.
    #[account(address = AUTH_RULES @ KasorError::WrongAuthRulesProgram)]
    pub auth_rules_program: UncheckedAccount<'info>,
}

pub fn release_late_pnft_handler(ctx: Context<ReleaseLatePnft>) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.payer)?;
    check_late(&a.split)?;
    let held = HeldPnft {
        card: &a.card,
        metadata: &a.metadata,
        edition: &a.edition,
        split_token: &a.split_token,
        split_record: &a.split_record,
        rule_set: a.rule_set.as_ref().map(|r| r.to_account_info()),
    };
    held.check_exit(&a.split.key())?;
    require_usable_destination(
        &a.treasury_token,
        &a.treasury_record,
        &a.card.key(),
        &a.treasury.key(),
        KasorError::WrongDestinationToken,
    )?;
    hand_over(
        &held,
        &PnftMove {
            split: &a.split,
            to: &a.treasury,
            to_token: &a.treasury_token,
            to_record: &a.treasury_record,
            payer: &a.payer,
            system_program: &a.system_program,
            sysvar_instructions: &a.sysvar_instructions,
            token_program: &a.token_program,
            associated_token_program: &a.associated_token_program,
            auth_rules_program: &a.auth_rules_program,
            token_metadata_program: &a.token_metadata_program,
        },
    )
}
