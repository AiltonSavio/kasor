use crate::engine::{self, SweepParts};
use crate::errors::CardMarginError;
use crate::pnft_asset::{
    close_custody_token, require_allowed_rule_set, require_held_by, require_rule_set_passed,
    require_usable_destination, verify_pnft_metadata, TransferV1, AUTH_RULES, TOKEN_METADATA,
};
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_PNFT};
use crate::tokens::claim_authority;
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::{get_associated_token_address, AssociatedToken};
use anchor_spl::token::{Mint, Token};

#[derive(Accounts)]
pub struct ForfeitPnft<'info> {
    /// Anyone, the Treasury and the Player included. Pays no USDC; signs and pays for the transfer (the Treasury's token
    /// account and TokenRecord when they are new) and receives the Custody's TokenRecord, the emptied pNFT token account's
    /// rent and the receipt account's rent when that account is closed here. Cannot choose the recipient.
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, mint.key().as_ref()],
        bump = loan.bump,
        has_one = player,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Loan's Player; it only receives the Loan's rent.
    #[account(mut)]
    pub player: UncheckedAccount<'info>,
    /// CHECK: holds no data; the pNFT's holder and the owner of the receipt account.
    #[account(seeds = [CUSTODY_SEED, mint.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the pNFT's mint, the Loan's card.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, checked by the handler.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition; Token Metadata checks it.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the Custody's token account of the mint, checked by the handler; closed here.
    #[account(mut)]
    pub custody_token: UncheckedAccount<'info>,
    /// CHECK: the Custody's TokenRecord; Token Metadata checks it and closes it.
    #[account(mut)]
    pub custody_record: UncheckedAccount<'info>,
    /// CHECK: the Treasury named in the Config, the only owner the pNFT can go to.
    #[account(address = config.treasury @ CardMarginError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the Treasury's token account of the mint, checked by the handler; created by the caller when absent.
    #[account(mut)]
    pub treasury_token: UncheckedAccount<'info>,
    /// CHECK: the Treasury's TokenRecord; Token Metadata creates it.
    #[account(mut)]
    pub treasury_record: UncheckedAccount<'info>,
    /// CHECK: the rule set the Metadata names, or absent when it names none.
    pub rule_set: Option<UncheckedAccount<'info>>,
    /// CHECK: the Custody's receipt account (USDC) at its canonical address; it may not exist.
    #[account(
        mut,
        address = get_associated_token_address(&custody.key(), &config.usdc_mint)
            @ CardMarginError::WrongCustodyToken,
    )]
    pub receipt: UncheckedAccount<'info>,
    /// CHECK: the Player's Claim account, the associated USDC account of the Claim authority.
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority(&loan.player).0, &config.usdc_mint)
            @ CardMarginError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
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

/// The same test and accounting as `forfeit` (one implementation); the pNFT goes to the Treasury's token account. If the
/// Treasury cannot receive it the whole transaction fails and nothing changes.
pub fn forfeit_pnft_handler(ctx: Context<ForfeitPnft>, expected_loan_number: u64) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_PNFT)?;
    engine::check_forfeit(&a.config, &a.loan, expected_loan_number)?;

    let mint = a.mint.key();
    let facts = verify_pnft_metadata(&a.mint, &a.metadata)?;
    let rule_set = a.rule_set.as_ref().map(|r| r.to_account_info());
    require_allowed_rule_set(&facts)?;
    require_rule_set_passed(&facts, rule_set.as_ref())?;
    require_held_by(
        &a.custody_token,
        &mint,
        &a.custody.key(),
        CardMarginError::PnftNotInCustody,
    )?;
    require_usable_destination(
        &a.treasury_token,
        &a.treasury_record,
        &mint,
        &a.treasury.key(),
        CardMarginError::WrongTreasuryToken,
    )?;

    let seeds: &[&[u8]] = &[CUSTODY_SEED, mint.as_ref(), &[a.loan.custody_bump]];
    let (receipt_balance, receipt_swept) = engine::sweep_receipt(
        &SweepParts {
            custody: a.custody.to_account_info(),
            custody_token: a.receipt.to_account_info(),
            claim_token: a.claim_token.to_account_info(),
            usdc_mint: a.usdc_mint.to_account_info(),
            usdc_decimals: a.usdc_mint.decimals,
            token_program: a.token_program.to_account_info(),
            caller: a.caller.to_account_info(),
        },
        &a.config,
        seeds,
        engine::claim_can_receive(&a.config, &a.loan, &a.claim_token),
    )?;
    TransferV1 {
        token: &a.custody_token,
        token_owner: &a.custody,
        destination_token: &a.treasury_token,
        destination_owner: &a.treasury,
        mint: &a.mint,
        metadata: &a.metadata,
        edition: &a.edition,
        owner_record: &a.custody_record,
        destination_record: &a.treasury_record,
        authority: &a.custody,
        payer: &a.caller,
        system_program: &a.system_program,
        sysvar_instructions: &a.sysvar_instructions,
        token_program: &a.token_program,
        associated_token_program: &a.associated_token_program,
        auth_rules_program: &a.auth_rules_program,
        token_metadata_program: &a.token_metadata_program,
        rule_set: rule_set.as_ref(),
    }
    .invoke(&[seeds])?;
    close_custody_token(
        &a.token_program,
        &a.custody_token,
        &a.caller,
        &a.custody,
        seeds,
    )?;

    let (caller, treasury) = (a.caller.key(), a.treasury.key());
    engine::finish_forfeit(
        &mut ctx.accounts.config,
        &ctx.accounts.loan,
        mint,
        caller,
        treasury,
        receipt_balance,
        receipt_swept,
    )
}
