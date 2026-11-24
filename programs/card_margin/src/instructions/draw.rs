use crate::core_asset::read_card;
use crate::errors::CardMarginError;
use crate::quote::{
    parse_ed25519_data, policy_signer, quote_digest, QuoteArgs, ED25519_PROGRAM, MEMO_MAX_LEN,
};
use crate::state::{
    require_known_version, Config, Loan, LoanState, CLAIM_SEED, CONFIG_SEED, CUSTODY_SEED,
    LOAN_SEED, LOAN_VERSION, POOL_SEED, RECOVERY_SECS,
};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions::{
    self as instructions_sysvar, load_instruction_at_checked,
};
use anchor_spl::associated_token::{self, get_associated_token_address, AssociatedToken, Create};
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

const BPS: u128 = 10_000;

#[derive(Accounts)]
pub struct Draw<'info> {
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
        has_one = card,
        constraint = loan.player == player.key() @ CardMarginError::NotLoanPlayer,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: holds no data; the Card's holder and the seller named in the Quote.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: read and checked by `read_card`.
    pub card: UncheckedAccount<'info>,
    /// CHECK: must be the Card's collection.
    pub collection: UncheckedAccount<'info>,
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
pub fn draw_handler(
    ctx: Context<Draw>,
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
    let config = &a.config;
    require!(
        a.loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    require!(
        terms_version == LOAN_VERSION,
        CardMarginError::WrongTermsVersion
    );
    require_known_version(a.loan.version)?;
    require!(!config.paused, CardMarginError::Paused);
    require!(
        config.treasury != Pubkey::default(),
        CardMarginError::TreasuryNotSet
    );
    require!(
        a.loan.state == LoanState::Deposited,
        CardMarginError::LoanAlreadyDrawn
    );

    let card = read_card(&a.card)?;
    require_keys_eq!(
        card.owner,
        a.custody.key(),
        CardMarginError::CardNotInCustody
    );
    require_keys_eq!(
        card.collection,
        a.collection.key(),
        CardMarginError::CollectionMismatch
    );

    let signer = policy_signer(&a.cc_policy, &config.cc_program)?;
    let verification = load_instruction_at_checked(ed25519_ix_index as usize, &a.instructions)?;
    require_keys_eq!(
        verification.program_id,
        ED25519_PROGRAM,
        CardMarginError::NotAnEd25519Instruction
    );
    let verified = parse_ed25519_data(&verification.data)?;
    require!(
        verified.public_key == signer,
        CardMarginError::QuoteSignerMismatch
    );
    require!(
        quote.memo.len() <= MEMO_MAX_LEN,
        CardMarginError::MemoTooLong
    );
    let digest = quote_digest(
        &config.cc_program,
        &a.custody.key(),
        &a.card.key(),
        &config.usdc_mint,
        &quote,
    );
    require!(
        verified.message == digest,
        CardMarginError::QuoteMessageMismatch
    );

    let now = Clock::get()?.unix_timestamp;
    require!(quote.expires_at > now, CardMarginError::QuoteExpired);

    let limits = &config.limits;
    let latest_window_end = now
        .checked_add(limits.max_window_secs)
        .ok_or(CardMarginError::WindowEndOutOfBounds)?;
    require!(
        window_end > now && window_end <= latest_window_end,
        CardMarginError::WindowEndOutOfBounds
    );
    let window_deadline = window_end
        .checked_sub(limits.window_buffer_secs)
        .ok_or(CardMarginError::TooLittleTimeLeft)?;
    require!(
        window_deadline - now >= limits.min_time_left_secs,
        CardMarginError::TooLittleTimeLeft
    );
    let deadline = match limits.longest_loan_secs {
        Some(secs) => window_deadline.min(
            now.checked_add(secs)
                .ok_or(CardMarginError::WindowEndOutOfBounds)?,
        ),
        None => window_deadline,
    };

    require!(deadline >= min_deadline, CardMarginError::DeadlineBelowMin);

    require!(
        principal >= limits.min_draw,
        CardMarginError::BelowSmallestDraw
    );
    let share_limit = u128::from(quote.price) * u128::from(limits.max_draw_bps) / BPS;
    require!(
        u128::from(principal) <= share_limit,
        CardMarginError::AboveShareLimit
    );
    require!(principal <= limits.max_loan, CardMarginError::AboveLoanCap);
    let outstanding = config
        .outstanding_principal
        .checked_add(principal)
        .ok_or(CardMarginError::AboveTotalCap)?;
    // Forfeited principal counts against the cap until the admin pays it back; only the open principal is stored.
    require!(
        outstanding
            .checked_add(config.forfeited_unpaid)
            .is_some_and(|total| total <= limits.max_outstanding),
        CardMarginError::AboveTotalCap
    );
    let fee = (u128::from(principal) * u128::from(limits.fee_bps)).div_ceil(BPS);
    let fee = u64::try_from(fee).map_err(|_| CardMarginError::AboveLoanCap)?;
    require!(fee <= max_fee, CardMarginError::FeeAboveMax);

    associated_token::create_idempotent(CpiContext::new(
        a.associated_token_program.to_account_info(),
        Create {
            payer: a.player.to_account_info(),
            associated_token: a.claim_token.to_account_info(),
            authority: a.claim_authority.to_account_info(),
            mint: a.usdc_mint.to_account_info(),
            system_program: a.system_program.to_account_info(),
            token_program: a.token_program.to_account_info(),
        },
    ))?;

    let seeds: &[&[u8]] = &[POOL_SEED, &[config.pool_bump]];
    token::transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.pool_token.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: a.player_token.to_account_info(),
                authority: a.pool_authority.to_account_info(),
            },
            &[seeds],
        ),
        principal,
        a.usdc_mint.decimals,
    )?;

    let loan = &mut ctx.accounts.loan;
    loan.version = LOAN_VERSION;
    loan.state = LoanState::Drawn;
    loan.principal = principal;
    loan.fee = fee;
    loan.floor = quote.price;
    loan.window_end = window_end;
    loan.deadline = deadline;
    loan.drawn_at = now;
    loan.recovery_at = window_end - RECOVERY_SECS;
    ctx.accounts.config.outstanding_principal = outstanding;
    Ok(())
}
