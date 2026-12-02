//! A Pack Split after its pack is paid for (ticket 77, ADR 0007): Kasor's server confirms the Card the pack delivered and
//! the answer it makes true, and the Card goes to that answer's holder in the same instruction; a value question is also
//! checked against Collector Crypt's signed Quote. When no Card is confirmed in time, each stake is paid back from the
//! split's reserve; a Card that arrives after that goes to Kasor's Treasury. A finished split closes, its rent to the opener.
use crate::core_asset::{read_card, Transfer, CORE_PROGRAM};
use crate::engine::verify_quote;
use crate::errors::CardMarginError;
use crate::quote::QuoteArgs;
use crate::state::{
    Config, PackSplit, SplitConfig, SplitState, CONFIG_SEED, PACK_SPLIT_SEED, QUESTION_VALUE,
    REIMBURSE_SEED, SPLIT_CONFIG_SEED, SPLIT_RESERVE_SEED,
};
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{CloseAccount, Mint, Token, TokenAccount, TransferChecked};

fn reimburse_pool_address(mint: &Pubkey) -> Pubkey {
    get_associated_token_address(
        &Pubkey::find_program_address(&[REIMBURSE_SEED], &crate::ID).0,
        mint,
    )
}

/// Whether a Quote price puts the Card in `answer` of a value question: the answer's bound and the next one, scaled by the
/// machine's buyback rate, compared in integers; the lower bound is inclusive, as in the machine's tier ranges.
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

fn split_signs<R>(split: &PackSplit, f: impl FnOnce(&[&[u8]]) -> Result<R>) -> Result<R> {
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

// ---------------------------------------------------------------- confirm and send

#[derive(Accounts)]
pub struct ConfirmDelivery<'info> {
    /// Kasor's server; it also pays for the Card's transfer.
    #[account(mut, address = split.server @ CardMarginError::NotSplitServer)]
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
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the Core program, pinned by its address.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// `delivery_signature` names the finalized transaction in which Collector Crypt sent this Card with the split's memo. The
/// program cannot read it; it is carried in the server-signed instruction so anyone can check, from the transaction
/// history, which delivery the server confirmed.
pub fn confirm_delivery_handler(
    ctx: Context<ConfirmDelivery>,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
    _delivery_signature: [u8; 64],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let split_key = ctx.accounts.split.key();
    let split = &ctx.accounts.split;
    require_keys_eq!(
        split.server,
        ctx.accounts.split_config.server,
        CardMarginError::NotSplitServer
    );
    require!(
        split.state == SplitState::Paid,
        CardMarginError::SplitNotPaid
    );
    require!(now <= split.decide_deadline, CardMarginError::DecideClosed);
    require!(answer < split.answer_count, CardMarginError::NoSuchAnswer);
    let holder = split
        .answers
        .get(usize::from(answer))
        .map(|a| a.holder)
        .ok_or(CardMarginError::NoSuchAnswer)?;
    require_keys_eq!(
        holder,
        ctx.accounts.winner.key(),
        CardMarginError::NotTheHolder
    );

    let card = read_card(&ctx.accounts.card)?;
    require_keys_eq!(card.owner, split_key, CardMarginError::CardNotHeldBySplit);
    require_keys_eq!(
        card.collection,
        ctx.accounts.collection.key(),
        CardMarginError::CollectionMismatch
    );

    if split.question_kind == QUESTION_VALUE {
        let quote = quote.ok_or(CardMarginError::QuoteRequired)?;
        require!(quote.expires_at > now, CardMarginError::QuoteExpired);
        verify_quote(
            &ctx.accounts.config,
            &ctx.accounts.cc_policy,
            &ctx.accounts.instructions,
            ed25519_ix_index,
            &split_key,
            &ctx.accounts.card.key(),
            &quote,
        )?;
        require!(
            price_in_answer(split, answer, quote.price),
            CardMarginError::AnswerOutOfRange
        );
    }

    let a = &ctx.accounts;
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
    // the Card is out, so the pot's backing goes back to Kasor's pool
    move_usdc(
        &a.token_program,
        &a.split,
        &a.reserve,
        &a.usdc_mint,
        &a.reimburse_pool,
        a.reserve.amount,
    )?;

    let pot = a.split.pot;
    let config = &mut ctx.accounts.split_config;
    config.in_flight = config
        .in_flight
        .checked_sub(pot)
        .ok_or(CardMarginError::InFlightCapReached)?;
    let card_key = ctx.accounts.card.key();
    let split = &mut ctx.accounts.split;
    split.card = card_key;
    split.true_answer = answer;
    split.state = SplitState::Done;
    Ok(())
}

// ---------------------------------------------------------------- reimbursement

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
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// One stake back from the split's reserve, by anyone, once the Card was not confirmed by the deadline. The last one ends
/// the pack's time in flight, closes the escrow and the reserve (their rent to the opener) and leaves the split as the
/// receipt for a Card that arrives later.
pub fn reimburse_stake_handler(ctx: Context<ReimburseStake>, answer: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let split = &ctx.accounts.split;
    require!(
        split.state == SplitState::Paid && now > split.decide_deadline,
        CardMarginError::ReimburseNotOpen
    );
    let slot = *ctx.accounts.split.answer_mut(answer)?;
    require!(
        slot.holder != Pubkey::default(),
        CardMarginError::AnswerNotHeld
    );
    require_keys_eq!(
        slot.holder,
        ctx.accounts.holder.key(),
        CardMarginError::NotTheHolder
    );
    require!(!slot.refunded, CardMarginError::AlreadyRefunded);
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

    // the last stake: anything someone sent the reserve goes back to Kasor's pool and anything sent the escrow to the
    // opener, then both token accounts close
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
        .ok_or(CardMarginError::InFlightCapReached)?;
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
    #[account(address = config.treasury @ CardMarginError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the Core program, pinned by its address.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// A Card that reaches a split after every stake was reimbursed goes to Kasor's Treasury, by anyone. Any eligible Card the
/// split holds may go, so a stray Card sent there first cannot block the pack's own.
pub fn release_late_card_handler(ctx: Context<ReleaseLateCard>) -> Result<()> {
    let split = &ctx.accounts.split;
    require!(
        split.state == SplitState::Reimbursed,
        CardMarginError::NoLateCard
    );
    let card = read_card(&ctx.accounts.card)?;
    require_keys_eq!(card.owner, split.key(), CardMarginError::CardNotHeldBySplit);
    require_keys_eq!(
        card.collection,
        ctx.accounts.collection.key(),
        CardMarginError::CollectionMismatch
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

// ---------------------------------------------------------------- close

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
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// Closes a split that owes nothing and holds no Card it must still send (a reimbursed split stays as its receipt): anything someone sent its escrow goes to the
/// opener, anything left in its reserve to Kasor's pool, and all rent to the opener.
pub fn close_split_handler(ctx: Context<CloseSplit>) -> Result<()> {
    let split = &ctx.accounts.split;
    let all_refunded = split.held().all(|a| a.refunded);
    let done = match split.state {
        SplitState::Done => true,
        SplitState::Cancelled | SplitState::Refunding => all_refunded,
        _ => false,
    };
    require!(done, CardMarginError::SplitNotClosable);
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
