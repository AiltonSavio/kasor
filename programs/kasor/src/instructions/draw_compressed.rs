use crate::compressed_asset::{
    require_card_is_leaf, require_custody_holds_leaf, CompressedLeaf, ACCOUNT_COMPRESSION,
};
use crate::engine::{self, DrawRequest, LendParts};
use crate::errors::{check, KasorError};
use crate::pnft_asset::require_plain_wallet;
use crate::quote::{SaleQuote, PNFT_SETTLE_MEMO_MAX_LEN};
use crate::state::{
    Config, Loan, CLAIM_SEED, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, POOL_SEED, STANDARD_COMPRESSED,
};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::{get_associated_token_address, AssociatedToken};
use anchor_spl::token::{Mint, Token, TokenAccount};

/// Collector Crypt's permanent delegates can move, burn or freeze the leaf after the Deposit, so the Draw proves against the
/// tree that the Custody still holds it, in the moment it lends.
#[derive(Accounts)]
pub struct DrawCompressed<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(address = config.attestor @ KasorError::NotAttestor)]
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
    /// Derived from the Card it records: a Draw has no room for the Card's address, which the leaf's tree and nonce give.
    #[account(
        mut,
        seeds = [LOAN_SEED, loan.card.as_ref()],
        bump = loan.bump,
        constraint = loan.player == player.key() @ KasorError::NotLoanPlayer,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: holds no data; the leaf's owner and the seller named in the Quote.
    #[account(seeds = [CUSTODY_SEED, loan.card.as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the destination the Quote names; part of what Collector Crypt signed.
    pub destination_owner: UncheckedAccount<'info>,
    /// CHECK: an account compression tree; the Card's asset id pins which one. Read only.
    #[account(owner = ACCOUNT_COMPRESSION @ KasorError::WrongMerkleTree)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: account compression, pinned by its address.
    #[account(address = ACCOUNT_COMPRESSION @ KasorError::WrongCompressionProgram)]
    pub compression_program: UncheckedAccount<'info>,
    /// CHECK: owner, length, discriminator and signer are read by `policy_signer`.
    #[account(address = config.cc_policy @ KasorError::PolicyAddressMismatch)]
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
        address = get_associated_token_address(&claim_authority.key(), &config.usdc_mint) @ KasorError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ KasorError::NotInstructionsSysvar)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// The remaining accounts are the leaf's proof nodes, from the leaf up.
#[allow(clippy::too_many_arguments)]
pub fn draw_compressed_handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, DrawCompressed<'info>>,
    expected_loan_number: u64,
    terms_version: u8,
    max_fee: u64,
    min_deadline: i64,
    principal: u64,
    quote: SaleQuote,
    window_end: i64,
    leaf: CompressedLeaf,
    ed25519_ix_index: u16,
) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_COMPRESSED)?;
    check!(
        quote.memo.len() <= PNFT_SETTLE_MEMO_MAX_LEN,
        KasorError::MemoTooLong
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
    let card = a.loan.card;
    require_card_is_leaf(&card, &a.merkle_tree.key(), &leaf)?;
    require_custody_holds_leaf(
        &a.merkle_tree,
        &a.compression_program,
        ctx.remaining_accounts,
        &card,
        &a.custody.key(),
        &leaf,
    )?;
    let quote = quote.to_destination(a.destination_owner.key());
    engine::verify_quote(
        config,
        &a.cc_policy,
        &a.instructions,
        ed25519_ix_index,
        &a.custody.key(),
        &card,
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
