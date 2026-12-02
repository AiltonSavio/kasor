use crate::engine::{self, DrawRequest, LendParts};
use crate::errors::{check, CardMarginError};
use crate::pnft_asset::{
    require_allowed_rule_set, require_clean_record, require_held_by, require_plain_wallet,
    verify_pnft_metadata,
};
use crate::quote::{QuoteArgs, PNFT_SETTLE_MEMO_MAX_LEN};
use crate::state::{
    Config, Loan, CLAIM_SEED, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, POOL_SEED, STANDARD_PNFT,
};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::{get_associated_token_address, AssociatedToken};
use anchor_spl::token::{Mint, Token, TokenAccount};

#[derive(Accounts)]
pub struct DrawPnft<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(address = config.attestor @ CardMarginError::NotAttestor)]
    pub attestor: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: holds no data; signs only the transfer below.
    #[account(seeds = [POOL_SEED], bump = config.pool_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        address = get_associated_token_address(&pool_authority.key(), &config.usdc_mint),
        token::mint = usdc_mint,
    )]
    pub pool_token: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        constraint = loan.player == player.key() @ CardMarginError::NotLoanPlayer,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: holds no data; the pNFT's holder and the seller named in the Quote.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the pNFT's mint, the Quote's asset; its Metadata is read below.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, read and checked by the handler.
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the Custody's token account of the mint, checked by the handler.
    pub custody_token: UncheckedAccount<'info>,
    /// CHECK: the Custody's TokenRecord, checked by the handler: a Card whose record is locked or delegated cannot leave.
    pub custody_record: UncheckedAccount<'info>,
    /// CHECK: owner, length, discriminator and signer are read by `policy_signer`.
    #[account(address = config.cc_policy @ CardMarginError::PolicyAddressMismatch)]
    pub cc_policy: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = player)]
    pub player_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: holds no data; the owner of the Player's Claim account, which never signs here.
    #[account(seeds = [CLAIM_SEED, player.key().as_ref()], bump)]
    pub claim_authority: UncheckedAccount<'info>,
    /// CHECK: the Claim authority's associated USDC account; created below when missing, paid by the Player.
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority.key(), &config.usdc_mint) @ CardMarginError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ CardMarginError::NotInstructionsSysvar)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[allow(clippy::too_many_arguments)]
pub fn draw_pnft_handler(
    ctx: Context<DrawPnft>,
    expected_loan_number: u64,
    terms_version: u8,
    max_fee: u64,
    min_deadline: i64,
    principal: u64,
    quote: QuoteArgs,
    window_end: i64,
    ed25519_ix_index: u16,
) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_PNFT)?;
    // The pNFT Settle refuses a longer memo: nothing is lent against a sale price that could not be used.
    check!(
        quote.memo.len() <= PNFT_SETTLE_MEMO_MAX_LEN,
        CardMarginError::MemoTooLong
    );
    // The Player pays for the Claim account when it is missing, and a System transfer from a wallet that carries data fails.
    if a.claim_token.data_is_empty() {
        require_plain_wallet(&a.player)?;
    }
    let config = &a.config;
    let request = DrawRequest {
        expected_loan_number,
        terms_version,
        max_fee,
        min_deadline,
        principal,
        window_end,
    };
    engine::precheck_draw(config, &a.loan, &request)?;

    let facts = verify_pnft_metadata(&a.card, &a.metadata)?;
    require_allowed_rule_set(&facts)?;
    require_held_by(
        &a.custody_token,
        &a.card.key(),
        &a.custody.key(),
        CardMarginError::PnftNotInCustody,
    )?;
    require_clean_record(&a.custody_record, &a.card.key(), &a.custody_token.key())?;

    engine::verify_quote(
        config,
        &a.cc_policy,
        &a.instructions,
        ed25519_ix_index,
        &a.custody.key(),
        &a.card.key(),
        &quote,
    )?;
    let plan = engine::plan_draw(config, &request, &quote)?;

    engine::lend(
        &LendParts {
            associated_token_program: a.associated_token_program.to_account_info(),
            player: a.player.to_account_info(),
            claim_token: a.claim_token.to_account_info(),
            claim_authority: a.claim_authority.to_account_info(),
            usdc_mint: a.usdc_mint.to_account_info(),
            usdc_decimals: a.usdc_mint.decimals,
            system_program: a.system_program.to_account_info(),
            token_program: a.token_program.to_account_info(),
            pool_token: a.pool_token.to_account_info(),
            pool_authority: a.pool_authority.to_account_info(),
            player_token: a.player_token.to_account_info(),
        },
        config.pool_bump,
        principal,
    )?;

    engine::apply_draw(
        &mut ctx.accounts.loan,
        &mut ctx.accounts.config,
        &request,
        &quote,
        &plan,
    );
    Ok(())
}
