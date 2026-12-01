//! A Pack Split before its pack is bought (ticket 77, ADRs 0006 and 0007): the settings, opening a split at the prices
//! Kasor's server approved, joining it, the opener cancelling while alone, and each stake's refund when the split cannot
//! go ahead.
use crate::errors::CardMarginError;
use crate::state::{
    Config, PackSplit, SplitAnswer, SplitConfig, SplitSettings, SplitState, SplitTerms,
    CONFIG_SEED, MAX_SPLIT_ANSWERS, PACK_SPLIT_SEED, QUESTION_ATTESTED, QUESTION_VALUE,
    REIMBURSE_SEED, SPLIT_CONFIG_SEED, SPLIT_RESERVE_SEED, SPLIT_VERSION,
};
use anchor_lang::prelude::*;
use anchor_spl::associated_token::{self, get_associated_token_address, AssociatedToken, Create};
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

// ---------------------------------------------------------------- settings

#[derive(Accounts)]
pub struct InitSplitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = 8 + SplitConfig::INIT_SPACE, seeds = [SPLIT_CONFIG_SEED], bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    /// CHECK: a PDA with no data; it only signs for the reimbursement pool.
    #[account(seeds = [REIMBURSE_SEED], bump)]
    pub reimburse_authority: UncheckedAccount<'info>,
    /// CHECK: Kasor's reimbursement pool, created below (idempotently) as the authority's associated USDC account and
    /// funded by the admin with plain transfers.
    #[account(mut, address = get_associated_token_address(&reimburse_authority.key(), &config.usdc_mint))]
    pub reimburse_pool: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn init_split_config_handler(
    ctx: Context<InitSplitConfig>,
    settings: SplitSettings,
) -> Result<()> {
    require!(settings.in_bounds(), CardMarginError::SettingOutOfBounds);
    // a late Card goes to the Treasury, so splits start only once it is set
    require!(
        ctx.accounts.config.treasury != Pubkey::default(),
        CardMarginError::TreasuryNotSet
    );
    let a = &ctx.accounts;
    associated_token::create_idempotent(CpiContext::new(
        a.associated_token_program.to_account_info(),
        Create {
            payer: a.admin.to_account_info(),
            associated_token: a.reimburse_pool.to_account_info(),
            authority: a.reimburse_authority.to_account_info(),
            mint: a.usdc_mint.to_account_info(),
            system_program: a.system_program.to_account_info(),
            token_program: a.token_program.to_account_info(),
        },
    ))?;
    let c = &mut ctx.accounts.split_config;
    c.version = SPLIT_VERSION;
    c.bump = ctx.bumps.split_config;
    c.apply(&settings);
    Ok(())
}

#[derive(Accounts)]
pub struct SetSplitConfig<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
}

/// Changes the settings for splits opened from now on; an open split keeps its own copy, and pausing stops only new
/// splits and joins, never a refund.
pub fn set_split_config_handler(
    ctx: Context<SetSplitConfig>,
    settings: SplitSettings,
    paused: bool,
) -> Result<()> {
    require!(settings.in_bounds(), CardMarginError::SettingOutOfBounds);
    let c = &mut ctx.accounts.split_config;
    c.apply(&settings);
    c.paused = paused;
    c.revision = c
        .revision
        .checked_add(1)
        .ok_or(CardMarginError::SettingOutOfBounds)?;
    Ok(())
}

// ---------------------------------------------------------------- open

#[derive(Accounts)]
#[instruction(split_id: u64)]
pub struct OpenSplit<'info> {
    #[account(mut)]
    pub opener: Signer<'info>,
    /// Kasor's server approves the machine, the question and the prices by signing.
    #[account(address = split_config.server @ CardMarginError::NotSplitServer)]
    pub server: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(
        init,
        payer = opener,
        space = 8 + PackSplit::INIT_SPACE,
        seeds = [PACK_SPLIT_SEED, &split_id.to_le_bytes()],
        bump,
    )]
    pub split: Box<Account<'info, PackSplit>>,
    /// CHECK: the split's associated USDC account, created below idempotently: anyone can create it ahead of the split,
    /// and that must not block the split's id.
    #[account(mut, address = get_associated_token_address(&split.key(), &usdc_mint.key()))]
    pub escrow: UncheckedAccount<'info>,
    /// Where Kasor's pool backs the pot once the pack is paid for; the opener pays its rent with the split's.
    #[account(
        init,
        payer = opener,
        seeds = [SPLIT_RESERVE_SEED, split.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = split,
    )]
    pub reserve: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = opener)]
    pub opener_token: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn open_split_handler(
    ctx: Context<OpenSplit>,
    split_id: u64,
    terms: SplitTerms,
    prices: Vec<u64>,
    answer: u8,
) -> Result<()> {
    let config = &ctx.accounts.split_config;
    require!(!config.paused, CardMarginError::Paused);
    require!(
        split_id == config.next_split_id,
        CardMarginError::WrongSplitId
    );
    require!(
        (2..=MAX_SPLIT_ANSWERS).contains(&prices.len()),
        CardMarginError::AnswerCountOutOfBounds
    );
    require!(prices.iter().all(|p| *p > 0), CardMarginError::ZeroAmount);
    let pot = prices
        .iter()
        .try_fold(0u64, |sum, p| sum.checked_add(*p))
        .ok_or(CardMarginError::PotAboveMax)?;
    require!(
        pot <= config.max_pot && pot <= config.in_flight_cap,
        CardMarginError::PotAboveMax
    );
    require!(
        (answer as usize) < prices.len(),
        CardMarginError::NoSuchAnswer
    );
    require!(
        (1..=10_000).contains(&terms.buyback_bps),
        CardMarginError::SettingOutOfBounds
    );
    match terms.question_kind {
        QUESTION_ATTESTED => {}
        QUESTION_VALUE => {
            let bounds = terms.bounds.iter().take(prices.len());
            let rising = bounds.clone().zip(bounds.skip(1)).all(|(a, b)| a < b);
            require!(
                terms.bounds.first() == Some(&0) && rising,
                CardMarginError::BadBounds
            );
        }
        _ => return err!(CardMarginError::SettingOutOfBounds),
    }

    let now = Clock::get()?.unix_timestamp;
    let opener = ctx.accounts.opener.key();
    let split = &mut ctx.accounts.split;
    split.version = SPLIT_VERSION;
    split.bump = ctx.bumps.split;
    split.split_id = split_id;
    split.opener = opener;
    split.machine = terms.machine;
    split.buyback_bps = terms.buyback_bps;
    split.question = terms.question;
    split.question_kind = terms.question_kind;
    split.bounds = terms.bounds;
    split.pot = pot;
    split.answer_count =
        u8::try_from(prices.len()).map_err(|_| error!(CardMarginError::AnswerCountOutOfBounds))?;
    for (slot, price) in split.answers.iter_mut().zip(&prices) {
        *slot = SplitAnswer {
            price: *price,
            ..SplitAnswer::default()
        };
    }
    let opener_price = prices
        .get(answer as usize)
        .copied()
        .ok_or(CardMarginError::NoSuchAnswer)?;
    split.answer_mut(answer)?.holder = opener;
    split.server = config.server;
    split.cc_treasury = config.cc_treasury;
    split.cc_fee_payer = config.cc_fee_payer;
    split.buy_secs = config.buy_secs;
    split.decide_secs = config.decide_secs;
    split.join_deadline = now
        .checked_add(config.join_secs)
        .ok_or(CardMarginError::SettingOutOfBounds)?;
    split.state = SplitState::Open;

    let config = &mut ctx.accounts.split_config;
    config.next_split_id = config
        .next_split_id
        .checked_add(1)
        .ok_or(CardMarginError::WrongSplitId)?;

    let a = &ctx.accounts;
    associated_token::create_idempotent(CpiContext::new(
        a.associated_token_program.to_account_info(),
        Create {
            payer: a.opener.to_account_info(),
            associated_token: a.escrow.to_account_info(),
            authority: a.split.to_account_info(),
            mint: a.usdc_mint.to_account_info(),
            system_program: a.system_program.to_account_info(),
            token_program: a.token_program.to_account_info(),
        },
    ))?;
    pay_in(
        &a.token_program,
        &a.opener_token,
        &a.usdc_mint,
        &a.escrow.to_account_info(),
        &a.opener,
        opener_price,
    )
}

// ---------------------------------------------------------------- join

#[derive(Accounts)]
pub struct JoinSplit<'info> {
    pub player: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, address = get_associated_token_address(&split.key(), &config.usdc_mint))]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = player)]
    pub player_token: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

pub fn join_split_handler(ctx: Context<JoinSplit>, answer: u8, price: u64) -> Result<()> {
    require!(!ctx.accounts.split_config.paused, CardMarginError::Paused);
    // the pack could not be bought after a rotation, so nobody else is let in
    require_keys_eq!(
        ctx.accounts.split.server,
        ctx.accounts.split_config.server,
        CardMarginError::NotSplitServer
    );
    let now = Clock::get()?.unix_timestamp;
    let player = ctx.accounts.player.key();
    let split = &mut ctx.accounts.split;
    require!(
        split.state == SplitState::Open && now <= split.join_deadline,
        CardMarginError::JoinClosed
    );
    require!(answer < split.answer_count, CardMarginError::NoSuchAnswer);
    let slot = *split.answer_mut(answer)?;
    require!(
        slot.holder == Pubkey::default(),
        CardMarginError::AnswerTaken
    );
    require!(
        split.held().all(|a| a.holder != player),
        CardMarginError::AlreadyHoldsAnswer
    );
    require!(price == slot.price, CardMarginError::PriceMismatch);
    split.answer_mut(answer)?.holder = player;
    if split.held().count() == split.answer_count as usize {
        split.state = SplitState::Full;
        split.buy_deadline = now
            .checked_add(split.buy_secs)
            .ok_or(CardMarginError::SettingOutOfBounds)?;
    }
    let a = &ctx.accounts;
    pay_in(
        &a.token_program,
        &a.player_token,
        &a.usdc_mint,
        &a.escrow.to_account_info(),
        &a.player,
        price,
    )
}

// ---------------------------------------------------------------- cancel and refunds

#[derive(Accounts)]
pub struct CancelSplit<'info> {
    pub opener: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump, has_one = opener)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, address = get_associated_token_address(&split.key(), &config.usdc_mint))]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = get_associated_token_address(&opener.key(), &config.usdc_mint))]
    pub opener_token: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

pub fn cancel_split_handler(ctx: Context<CancelSplit>) -> Result<()> {
    let split = &ctx.accounts.split;
    require!(
        split.state == SplitState::Open && split.held().count() == 1,
        CardMarginError::SplitNotCancellable
    );
    let index = split
        .answers
        .iter()
        .take(split.answer_count as usize)
        .position(|a| a.holder == split.opener)
        .ok_or(CardMarginError::SplitNotCancellable)?;
    let index = u8::try_from(index).map_err(|_| error!(CardMarginError::SplitNotCancellable))?;
    let split = &mut ctx.accounts.split;
    let price = {
        let slot = split.answer_mut(index)?;
        slot.refunded = true;
        slot.price
    };
    split.state = SplitState::Cancelled;
    let a = &ctx.accounts;
    pay_out(a, &a.opener_token, price)
}

#[derive(Accounts)]
pub struct RefundStake<'info> {
    pub caller: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, address = get_associated_token_address(&split.key(), &config.usdc_mint))]
    pub escrow: Box<Account<'info, TokenAccount>>,
    /// CHECK: compared with the answer's recorded holder; only names where the stake goes.
    pub holder: UncheckedAccount<'info>,
    /// The holder's canonical USDC account; a caller may recreate it first if the holder closed it.
    #[account(mut, address = get_associated_token_address(&holder.key(), &config.usdc_mint))]
    pub holder_token: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// One answer's stake back to its holder, by anyone: when the join window closed with an answer empty, when the pack
/// was not bought in time, or once refunds have started.
pub fn refund_stake_handler(ctx: Context<RefundStake>, answer: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let split = &ctx.accounts.split;
    let open = match split.state {
        SplitState::Open => now > split.join_deadline,
        SplitState::Full => now > split.buy_deadline,
        SplitState::Refunding => true,
        _ => false,
    };
    require!(open, CardMarginError::RefundNotOpen);
    require!(answer < split.answer_count, CardMarginError::NoSuchAnswer);
    let slot = *ctx.accounts.split.answer_mut(answer)?;
    require!(
        slot.holder != Pubkey::default(),
        CardMarginError::AnswerNotHeld
    );
    require!(
        slot.holder == ctx.accounts.holder.key(),
        CardMarginError::NotTheHolder
    );
    require!(!slot.refunded, CardMarginError::AlreadyRefunded);
    let split = &mut ctx.accounts.split;
    split.answer_mut(answer)?.refunded = true;
    split.state = SplitState::Refunding;
    let a = &ctx.accounts;
    pay_out_refund(a, slot.price)
}

// ---------------------------------------------------------------- transfers

fn pay_in<'info>(
    token_program: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    escrow: &AccountInfo<'info>,
    authority: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    token::transfer_checked(
        CpiContext::new(
            token_program.to_account_info(),
            TransferChecked {
                from: from.to_account_info(),
                mint: mint.to_account_info(),
                to: escrow.to_account_info(),
                authority: authority.to_account_info(),
            },
        ),
        amount,
        mint.decimals,
    )
}

/// The split's seeds, with which it signs for its escrow.
fn from_escrow<'info>(
    token_program: &Program<'info, Token>,
    split: &Account<'info, PackSplit>,
    escrow: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: &Account<'info, TokenAccount>,
    amount: u64,
) -> Result<()> {
    let id = split.split_id.to_le_bytes();
    let seeds: &[&[u8]] = &[PACK_SPLIT_SEED, &id, &[split.bump]];
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            TransferChecked {
                from: escrow.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: split.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        mint.decimals,
    )
}

fn pay_out<'info>(
    a: &CancelSplit<'info>,
    to: &Account<'info, TokenAccount>,
    amount: u64,
) -> Result<()> {
    from_escrow(
        &a.token_program,
        &a.split,
        &a.escrow,
        &a.usdc_mint,
        to,
        amount,
    )
}

fn pay_out_refund(a: &RefundStake, amount: u64) -> Result<()> {
    from_escrow(
        &a.token_program,
        &a.split,
        &a.escrow,
        &a.usdc_mint,
        &a.holder_token,
        amount,
    )
}
