//! The pure rules of a Settle: who may call at what price, and how the payout splits.
use crate::errors::CardMarginError;
use crate::state::{GRACE_SECS, STANDARD_WINDOW_SECS};
use anchor_lang::prelude::*;

/// The Loan's Player may Settle at any time at a price that covers the debt. Anyone else may from the Deadline on at
/// or above the Floor, and from `recovery_at` on at any price that covers the debt.
pub fn check_caller_and_price(
    caller_is_player: bool,
    now: i64,
    deadline: i64,
    recovery_at: i64,
    price: u64,
    debt: u64,
    floor: u64,
) -> Result<()> {
    if caller_is_player || now >= recovery_at {
        require!(price >= debt, CardMarginError::PriceBelowDebt);
    } else {
        require!(now >= deadline, CardMarginError::OnlyPlayerBeforeDeadline);
        require!(price >= floor, CardMarginError::PriceBelowFloor);
    }
    require!(price >= debt, CardMarginError::PriceDoesNotCoverDebt);
    Ok(())
}

/// How the Custody's USDC account is emptied after a sale.
pub struct Payout {
    pub to_pool: u64,
    /// Everything else in the account: the Quote's surplus over the debt and any balance that was there before.
    pub to_player_side: u64,
    pub prior_balance: u64,
}

/// The account went from `before` to `after`; the increase must be exactly `price`. The Pool gets the debt and the
/// Player's side gets the rest of the whole balance.
pub fn payout(before: u64, after: u64, price: u64, debt: u64) -> Result<Payout> {
    let increase = after
        .checked_sub(before)
        .ok_or(CardMarginError::PayoutMismatch)?;
    require!(increase == price, CardMarginError::PayoutMismatch);
    let to_player_side = after
        .checked_sub(debt)
        .ok_or(CardMarginError::PriceDoesNotCoverDebt)?;
    Ok(Payout {
        to_pool: debt,
        to_player_side,
        prior_balance: before,
    })
}

/// When a Loan can be forfeited: the Grace Period after the later of the Buyback Window's end and 72 hours after the
/// Draw, so on mainnet never earlier than ten days after the Draw, whatever window end the Attestor stated.
pub fn forfeit_start(window_end: i64, drawn_at: i64) -> Result<i64> {
    let standard_end = drawn_at
        .checked_add(STANDARD_WINDOW_SECS)
        .ok_or(CardMarginError::ForfeitNotOpen)?;
    window_end
        .max(standard_end)
        .checked_add(GRACE_SECS)
        .ok_or_else(|| error!(CardMarginError::ForfeitNotOpen))
}
