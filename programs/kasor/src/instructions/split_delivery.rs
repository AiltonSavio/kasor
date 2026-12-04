use crate::core_asset::{read_card, Transfer, CORE_PROGRAM};
use crate::engine::verify_quote;
use crate::errors::{check, check_keys_eq, KasorError};
use crate::quote::QuoteArgs;
use crate::state::{
    Config, PackSplit, SplitConfig, SplitState, CONFIG_SEED, PACK_SPLIT_SEED, QUESTION_VALUE,
    REIMBURSE_SEED, SPLIT_CONFIG_SEED, SPLIT_RESERVE_SEED,
};
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{CloseAccount, Mint, Token, TokenAccount, TransferChecked};

pub(crate) fn reimburse_pool_address(mint: &Pubkey) -> Pubkey {
    get_associated_token_address(
        &Pubkey::find_program_address(&[REIMBURSE_SEED], &crate::ID).0,
        mint,
    )
}

pub fn price_in_answer(split: &PackSplit, answer: u8, quote_price: u64) -> bool {
    let scaled = u128::from(quote_price).saturating_mul(10_000);
    let bound = |i: usize| {
        u128::from(*split.bounds.get(i).unwrap_or(&u64::MAX))
            .saturating_mul(u128::from(split.buyback_bps))
    };
    let i = usize::from(answer);
    let last = i.saturating_add(1) >= usize::from(split.answer_count);
    scaled >= bound(i) && (last || scaled < bound(i.saturating_add(1)))
}

pub(crate) fn split_signs<R>(
    split: &PackSplit,
    f: impl FnOnce(&[&[u8]]) -> Result<R>,
) -> Result<R> {
    let id = split.split_id.to_le_bytes();
    let bump = [split.bump];
    f(&[PACK_SPLIT_SEED, &id, &bump])
}

fn move_usdc<'info>(
    token_program: &Program<'info, Token>,
    split: &Account<'info, PackSplit>,
    from: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: &Account<'info, TokenAccount>,
    amount: u64,
) -> Result<()> {
    split_signs(split, |seeds| {
        crate::tokens::transfer_checked(
            CpiContext::new_with_signer(
                token_program.to_account_info(),
                TransferChecked {
                    from: from.to_account_info(),
                    mint: mint.to_account_info(),
                    to: to.to_account_info(),
                    authority: split.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            mint.decimals,
        )
    })
}

#[derive(Accounts)]
pub struct ConfirmDelivery<'info> {
    /// Kasor's server; it also pays for the Card's transfer.
    #[account(mut, address = split.server @ KasorError::NotSplitServer)]
    pub server: Signer<'info>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: read as a Core asset owned by the split, against the allow-list.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: must be the Card's collection, compared after reading the Card.
    pub collection: UncheckedAccount<'info>,
    /// CHECK: compared with the holder of the confirmed answer.
    pub winner: UncheckedAccount<'info>,
    #[account(mut, seeds = [SPLIT_RESERVE_SEED, split.key().as_ref()], bump)]
    pub reserve: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = reimburse_pool_address(&config.usdc_mint))]
    pub reimburse_pool: Box<Account<'info, TokenAccount>>,
    /// CHECK: Collector Crypt's policy, pinned by the Config; read by `verify_quote`.
    #[account(address = config.cc_policy)]
    pub cc_policy: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar, pinned by its address.
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ KasorError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the Core program, pinned by its address.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn confirm_delivery_handler(
    mut ctx: Context<ConfirmDelivery>,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
    _delivery_signature: [u8; 64],
) -> Result<()> {
    let a = &ctx.accounts;
    let now = check_answer(&a.split, &a.split_config, answer, &a.winner.key())?;
    let card = read_card(&a.card)?;
    check_keys_eq!(card.owner, a.split.key(), KasorError::CardNotHeldBySplit);
    check_keys_eq!(
        card.collection,
        a.collection.key(),
        KasorError::CollectionMismatch
    );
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

    split_signs(&a.split, |seeds| {
        Transfer {
            core_program: &a.core_program.to_account_info(),
            asset: &a.card.to_account_info(),
            collection: &a.collection.to_account_info(),
            payer: &a.server.to_account_info(),
            authority: &a.split.to_account_info(),
            new_owner: &a.winner.to_account_info(),
            system_program: &a.system_program.to_account_info(),
        }
        .invoke(&[seeds])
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

/// The checks every confirmation makes before it reads the Card: the server is the split's and the current one, the
/// split is Paid and still in its decide window, and the named winner holds the answer. Returns the time it read.
pub(crate) fn check_answer(
    split: &PackSplit,
    split_config: &SplitConfig,
    answer: u8,
    winner: &Pubkey,
) -> Result<i64> {
    let now = Clock::get()?.unix_timestamp;
    check_keys_eq!(
        split.server,
        split_config.server,
        KasorError::NotSplitServer
    );
    check!(split.state == SplitState::Paid, KasorError::SplitNotPaid);
    check!(now <= split.decide_deadline, KasorError::DecideClosed);
    check!(answer < split.answer_count, KasorError::NoSuchAnswer);
    let holder = split
        .answers
        .get(usize::from(answer))
        .map(|a| a.holder)
        .ok_or(KasorError::NoSuchAnswer)?;
    check_keys_eq!(holder, *winner, KasorError::NotTheHolder);
    Ok(now)
}

/// A value question's answer must agree with Collector Crypt's signed Quote for this Card held by this split.
#[allow(clippy::too_many_arguments)]
pub(crate) fn check_quote(
    split: &Account<PackSplit>,
    config: &Config,
    cc_policy: &AccountInfo,
    instructions: &AccountInfo,
    card: &Pubkey,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
    now: i64,
) -> Result<()> {
    if split.question_kind != QUESTION_VALUE {
        return Ok(());
    }
    let quote = quote.ok_or(KasorError::QuoteRequired)?;
    check!(quote.expires_at > now, KasorError::QuoteExpired);
    verify_quote(
        config,
        cc_policy,
        instructions,
        ed25519_ix_index,
        &split.key(),
        card,
        &quote,
    )?;
    check!(
        price_in_answer(split, answer, quote.price),
        KasorError::AnswerOutOfRange
    );
    Ok(())
}

/// After the Card has moved: the reserve goes back to Kasor's pool, the pot leaves the in-flight total, and the split is
/// Done with its Card and true answer.
#[allow(clippy::too_many_arguments)]
pub(crate) fn finish_decision<'info>(
    token_program: &Program<'info, Token>,
    split: &mut Account<'info, PackSplit>,
    split_config: &mut Account<'info, SplitConfig>,
    reserve: &Account<'info, TokenAccount>,
    usdc_mint: &Account<'info, Mint>,
    reimburse_pool: &Account<'info, TokenAccount>,
    card: Pubkey,
    answer: u8,
) -> Result<()> {
    move_usdc(
        token_program,
        split,
        reserve,
        usdc_mint,
        reimburse_pool,
        reserve.amount,
    )?;
    split_config.in_flight = split_config
        .in_flight
        .checked_sub(split.pot)
        .ok_or(KasorError::InFlightBelowZero)?;
    split.card = card;
    split.true_answer = answer;
    split.state = SplitState::Done;
    Ok(())
}

#[derive(Accounts)]
pub struct ReimburseStake<'info> {
    pub caller: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump, has_one = opener)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, address = get_associated_token_address(&split.key(), &config.usdc_mint))]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [SPLIT_RESERVE_SEED, split.key().as_ref()], bump)]
    pub reserve: Box<Account<'info, TokenAccount>>,
    /// CHECK: compared with the answer's recorded holder.
    pub holder: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&holder.key(), &config.usdc_mint))]
    pub holder_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: named by the split; receives the token accounts' rent after the last payout.
    #[account(mut)]
    pub opener: UncheckedAccount<'info>,
    /// Receives anything left in the reserve after the last payout.
    #[account(mut, address = reimburse_pool_address(&config.usdc_mint))]
    pub reimburse_pool: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = get_associated_token_address(&opener.key(), &config.usdc_mint))]
    pub opener_token: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ KasorError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

pub fn reimburse_stake_handler(ctx: Context<ReimburseStake>, answer: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let split = &ctx.accounts.split;
    check!(
        split.state == SplitState::Paid && now > split.decide_deadline,
        KasorError::ReimburseNotOpen
    );
    let slot = *ctx.accounts.split.answer_mut(answer)?;
    check!(slot.holder != Pubkey::default(), KasorError::AnswerNotHeld);
    check_keys_eq!(
        slot.holder,
        ctx.accounts.holder.key(),
        KasorError::NotTheHolder
    );
    check!(!slot.refunded, KasorError::AlreadyRefunded);
    ctx.accounts.split.answer_mut(answer)?.refunded = true;
    let a = &ctx.accounts;
    move_usdc(
        &a.token_program,
        &a.split,
        &a.reserve,
        &a.usdc_mint,
        &a.holder_token,
        slot.price,
    )?;
    if !a.split.held().all(|s| s.refunded) {
        return Ok(());
    }

    let reserve_left = a.reserve.amount.saturating_sub(slot.price);
    if reserve_left > 0 {
        move_usdc(
            &a.token_program,
            &a.split,
            &a.reserve,
            &a.usdc_mint,
            &a.reimburse_pool,
            reserve_left,
        )?;
    }
    if a.escrow.amount > 0 {
        move_usdc(
            &a.token_program,
            &a.split,
            &a.escrow,
            &a.usdc_mint,
            &a.opener_token,
            a.escrow.amount,
        )?;
    }
    for account in [&a.escrow, &a.reserve] {
        split_signs(&a.split, |seeds| {
            crate::tokens::close_account(CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                CloseAccount {
                    account: account.to_account_info(),
                    destination: a.opener.to_account_info(),
                    authority: a.split.to_account_info(),
                },
                &[seeds],
            ))
        })?;
    }
    let pot = a.split.pot;
    let config = &mut ctx.accounts.split_config;
    config.in_flight = config
        .in_flight
        .checked_sub(pot)
        .ok_or(KasorError::InFlightBelowZero)?;
    ctx.accounts.split.state = SplitState::Reimbursed;
    Ok(())
}

#[derive(Accounts)]
pub struct ReleaseLateCard<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    /// CHECK: read as a Core asset owned by the split.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: must be the Card's collection.
    pub collection: UncheckedAccount<'info>,
    /// CHECK: Kasor's Treasury, named by the Config.
    #[account(address = config.treasury @ KasorError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the Core program, pinned by its address.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn release_late_card_handler(ctx: Context<ReleaseLateCard>) -> Result<()> {
    check_late(&ctx.accounts.split)?;
    let card = read_card(&ctx.accounts.card)?;
    check_keys_eq!(
        card.owner,
        ctx.accounts.split.key(),
        KasorError::CardNotHeldBySplit
    );
    check_keys_eq!(
        card.collection,
        ctx.accounts.collection.key(),
        KasorError::CollectionMismatch
    );
    let a = &ctx.accounts;
    split_signs(&a.split, |seeds| {
        Transfer {
            core_program: &a.core_program.to_account_info(),
            asset: &a.card.to_account_info(),
            collection: &a.collection.to_account_info(),
            payer: &a.payer.to_account_info(),
            authority: &a.split.to_account_info(),
            new_owner: &a.treasury.to_account_info(),
            system_program: &a.system_program.to_account_info(),
        }
        .invoke(&[seeds])
    })
}

/// A Card reaches a split after its reimbursement only to go to Kasor's Treasury.
pub(crate) fn check_late(split: &PackSplit) -> Result<()> {
    check!(
        split.state == SplitState::Reimbursed,
        KasorError::NoLateCard
    );
    Ok(())
}

#[derive(Accounts)]
pub struct CloseSplit<'info> {
    pub caller: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()],
        bump = split.bump,
        has_one = opener,
        close = opener,
    )]
    pub split: Box<Account<'info, PackSplit>>,
    /// CHECK: receives the rent; named by the split.
    #[account(mut)]
    pub opener: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&split.key(), &config.usdc_mint))]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [SPLIT_RESERVE_SEED, split.key().as_ref()], bump)]
    pub reserve: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = get_associated_token_address(&opener.key(), &config.usdc_mint))]
    pub opener_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = reimburse_pool_address(&config.usdc_mint))]
    pub reimburse_pool: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ KasorError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

pub fn close_split_handler(ctx: Context<CloseSplit>) -> Result<()> {
    let split = &ctx.accounts.split;
    let all_refunded = split.held().all(|a| a.refunded);
    let done = match split.state {
        SplitState::Done => true,
        SplitState::Cancelled | SplitState::Refunding => all_refunded,
        _ => false,
    };
    check!(done, KasorError::SplitNotClosable);
    let a = &ctx.accounts;
    if a.escrow.amount > 0 {
        move_usdc(
            &a.token_program,
            &a.split,
            &a.escrow,
            &a.usdc_mint,
            &a.opener_token,
            a.escrow.amount,
        )?;
    }
    if a.reserve.amount > 0 {
        move_usdc(
            &a.token_program,
            &a.split,
            &a.reserve,
            &a.usdc_mint,
            &a.reimburse_pool,
            a.reserve.amount,
        )?;
    }
    for account in [&a.escrow, &a.reserve] {
        split_signs(&a.split, |seeds| {
            crate::tokens::close_account(CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                CloseAccount {
                    account: account.to_account_info(),
                    destination: a.opener.to_account_info(),
                    authority: a.split.to_account_info(),
                },
                &[seeds],
            ))
        })?;
    }
    Ok(())
}
