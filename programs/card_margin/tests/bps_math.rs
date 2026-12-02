//! `rules::share_of` and `rules::share_of_rounded_up` replaced the Draw's 128-bit divisions. They must give what the
//! divisions gave, for every amount and every share: `price * max_draw_bps / 10_000` rounded down for the share limit,
//! `principal * fee_bps / 10_000` rounded up for the fee.
use card_margin::rules::{share_of, share_of_rounded_up};
use proptest::prelude::*;

fn floor_by_division(amount: u64, bps: u16) -> u128 {
    u128::from(amount) * u128::from(bps) / 10_000
}

fn ceil_by_division(amount: u64, bps: u16) -> u128 {
    (u128::from(amount) * u128::from(bps)).div_ceil(10_000)
}

fn edge_amounts() -> Vec<u64> {
    let mut amounts = vec![0, 1, 2, u64::MAX, u64::MAX - 1, u64::MAX / 2];
    for base in [
        10_000u64,
        1_000_000,
        500_000_000,
        5_000_000_000,
        1 << 32,
        1 << 48,
        1 << 63,
    ] {
        for offset in [-2i64, -1, 0, 1, 2, 9_999, 10_001] {
            amounts.push(base.wrapping_add_signed(offset));
        }
    }
    amounts
}

#[test]
fn every_share_of_the_edge_amounts_matches_the_division() {
    for amount in edge_amounts() {
        for bps in 0..=u16::MAX {
            assert_eq!(
                share_of(amount, bps),
                floor_by_division(amount, bps),
                "{amount} {bps}"
            );
            assert_eq!(
                share_of_rounded_up(amount, bps),
                ceil_by_division(amount, bps),
                "{amount} {bps}"
            );
        }
    }
}

#[test]
fn every_amount_up_to_a_few_multiples_of_the_divisor_matches_at_the_shares_in_use() {
    for amount in 0..=40_000u64 {
        for bps in [
            0u16,
            1,
            100,
            500,
            7_500,
            9_000,
            9_500,
            9_600,
            9_999,
            10_000,
            10_001,
            u16::MAX,
        ] {
            assert_eq!(
                share_of(amount, bps),
                floor_by_division(amount, bps),
                "{amount} {bps}"
            );
            assert_eq!(
                share_of_rounded_up(amount, bps),
                ceil_by_division(amount, bps),
                "{amount} {bps}"
            );
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(200_000))]

    #[test]
    fn any_amount_and_share_matches_the_division(amount in any::<u64>(), bps in any::<u16>()) {
        prop_assert_eq!(share_of(amount, bps), floor_by_division(amount, bps));
        prop_assert_eq!(share_of_rounded_up(amount, bps), ceil_by_division(amount, bps));
    }
}
