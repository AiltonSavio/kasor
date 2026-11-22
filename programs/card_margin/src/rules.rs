//! The pure rules of a Settle: who may call at what price, and how the payout splits.
use crate::errors::CardMarginError;
use anchor_lang::prelude::*;

/// The Loan's Player may Settle at any time at a price that covers the debt; anyone else only from the
/// Deadline on, and at a price at or above the Floor.
pub fn check_caller_and_price(
    caller_is_player: bool,
    now: i64,
    deadline: i64,
    price: u64,
    debt: u64,
    floor: u64,
) -> Result<()> {
    if caller_is_player {
        require!(price >= debt, CardMarginError::PriceBelowDebt);
    } else {
        require!(now >= deadline, CardMarginError::OnlyPlayerBeforeDeadline);
        require!(price >= floor, CardMarginError::PriceBelowFloor);
    }
    require!(price >= debt, CardMarginError::PriceDoesNotCoverDebt);
    Ok(())
}

/// What the Pool and the Player receive from a payout that raised the Custody's USDC account from
/// `before` to `after`. The increase must be exactly `price`.
pub fn split_payout(before: u64, after: u64, price: u64, debt: u64) -> Result<(u64, u64)> {
    let increase = after
        .checked_sub(before)
        .ok_or(CardMarginError::PayoutMismatch)?;
    require!(increase == price, CardMarginError::PayoutMismatch);
    let to_player = price
        .checked_sub(debt)
        .ok_or(CardMarginError::PriceDoesNotCoverDebt)?;
    Ok((debt, to_player))
}
