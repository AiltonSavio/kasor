use crate::errors::{check, KasorError};
use crate::state::{GRACE_SECS, STANDARD_WINDOW_SECS};
use anchor_lang::prelude::*;

pub fn share_of(amount: u64, bps: u16) -> u128 {
    let (whole, rest) = split(amount, bps);
    whole.saturating_add(u128::from(rest / 10_000))
}

pub fn share_of_rounded_up(amount: u64, bps: u16) -> u128 {
    let (whole, rest) = split(amount, bps);
    whole.saturating_add(u128::from(rest.div_ceil(10_000)))
}

fn split(amount: u64, bps: u16) -> (u128, u64) {
    let whole = u128::from(amount / 10_000).saturating_mul(u128::from(bps));
    let rest = (amount % 10_000).saturating_mul(u64::from(bps));
    (whole, rest)
}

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
        check!(price >= debt, KasorError::PriceBelowDebt);
    } else {
        check!(now >= deadline, KasorError::OnlyPlayerBeforeDeadline);
        check!(price >= floor, KasorError::PriceBelowFloor);
    }
    check!(price >= debt, KasorError::PriceDoesNotCoverDebt);
    Ok(())
}

pub struct Payout {
    pub to_pool: u64,
    pub to_player_side: u64,
    pub prior_balance: u64,
}

pub fn payout(before: u64, after: u64, price: u64, debt: u64) -> Result<Payout> {
    payout_checked(before, after, price, debt).map_err(Into::into)
}

fn payout_checked(
    before: u64,
    after: u64,
    price: u64,
    debt: u64,
) -> std::result::Result<Payout, KasorError> {
    let increase = after
        .checked_sub(before)
        .ok_or(KasorError::PayoutMismatch)?;
    if increase != price {
        return Err(KasorError::PayoutMismatch);
    }
    let to_player_side = after
        .checked_sub(debt)
        .ok_or(KasorError::PriceDoesNotCoverDebt)?;
    Ok(Payout {
        to_pool: debt,
        to_player_side,
        prior_balance: before,
    })
}

pub fn forfeit_start(window_end: i64, drawn_at: i64) -> Result<i64> {
    forfeit_start_checked(window_end, drawn_at).map_err(Into::into)
}

fn forfeit_start_checked(window_end: i64, drawn_at: i64) -> std::result::Result<i64, KasorError> {
    let standard_end = drawn_at
        .checked_add(STANDARD_WINDOW_SECS)
        .ok_or(KasorError::ForfeitNotOpen)?;
    window_end
        .max(standard_end)
        .checked_add(GRACE_SECS)
        .ok_or(KasorError::ForfeitNotOpen)
}

#[cfg(kani)]
mod kani_proofs {
    use super::*;

    #[kani::proof]
    fn proof_payout_conservation() {
        let before: u64 = kani::any();
        let after: u64 = kani::any();
        let price: u64 = kani::any();
        let debt: u64 = kani::any();
        if let Ok(paid) = payout_checked(before, after, price, debt) {
            assert_eq!(paid.to_pool, debt);
            assert_eq!(paid.prior_balance, before);
            assert_eq!(after.checked_sub(before), Some(price));
            assert_eq!(paid.to_pool.checked_add(paid.to_player_side), Some(after));
        }
    }

    #[kani::proof]
    fn proof_forfeit_start_bounds() {
        let window_end: i64 = kani::any();
        let drawn_at: i64 = kani::any();
        if let Ok(start) = forfeit_start_checked(window_end, drawn_at) {
            let min_from_draw = drawn_at
                .checked_add(STANDARD_WINDOW_SECS)
                .and_then(|t| t.checked_add(GRACE_SECS));
            let min_from_window = window_end.checked_add(GRACE_SECS);
            assert!(min_from_draw.is_some_and(|m| start >= m));
            assert!(min_from_window.is_some_and(|m| start >= m));
        }
    }

    #[kani::proof]
    fn proof_check_caller_and_price_safety() {
        let caller_is_player: bool = kani::any();
        let now: i64 = kani::any();
        let deadline: i64 = kani::any();
        let recovery_at: i64 = kani::any();
        let price: u64 = kani::any();
        let debt: u64 = kani::any();
        let floor: u64 = kani::any();
        if check_caller_and_price(
            caller_is_player,
            now,
            deadline,
            recovery_at,
            price,
            debt,
            floor,
        )
        .is_ok()
        {
            assert!(price >= debt);
            if !caller_is_player && now < recovery_at {
                assert!(now >= deadline);
                assert!(price >= floor);
            }
        }
    }
}
