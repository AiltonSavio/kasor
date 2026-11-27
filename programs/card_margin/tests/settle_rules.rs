use card_margin::rules::{check_caller_and_price, payout};

const DEBT: u64 = 30_300_000;
const FLOOR: u64 = 50_000_000;
const DEADLINE: i64 = 1_000;
const RECOVERY: i64 = 5_000;

fn caller_and_price(player: bool, now: i64, price: u64) -> Result<(), String> {
    check_caller_and_price(player, now, DEADLINE, RECOVERY, price, DEBT, FLOOR)
        .map_err(|e| e.to_string())
}

#[test]
fn the_player_needs_a_price_that_covers_the_debt_at_any_time() {
    for now in [0, 999, 1_000, 4_999, 5_000, 9_000] {
        assert!(caller_and_price(true, now, DEBT).is_ok());
        assert!(caller_and_price(true, now, DEBT - 1)
            .unwrap_err()
            .contains("PriceBelowDebt"));
    }
}

#[test]
fn a_stranger_needs_the_deadline_and_the_floor_until_the_recovery_interval() {
    assert!(caller_and_price(false, 999, FLOOR)
        .unwrap_err()
        .contains("OnlyPlayerBeforeDeadline"));
    assert!(caller_and_price(false, 1_000, FLOOR).is_ok());
    assert!(caller_and_price(false, 4_999, FLOOR - 1)
        .unwrap_err()
        .contains("PriceBelowFloor"));
    assert!(caller_and_price(false, 4_999, FLOOR + 1).is_ok());
}

#[test]
fn from_the_recovery_interval_a_stranger_needs_only_the_debt() {
    assert!(caller_and_price(false, 5_000, DEBT).is_ok());
    assert!(caller_and_price(false, 5_000, DEBT - 1)
        .unwrap_err()
        .contains("PriceBelowDebt"));
    assert!(caller_and_price(false, 50_000, DEBT).is_ok());
}

#[test]
fn a_price_that_would_not_cover_the_debt_is_refused_even_at_the_floor() {
    let result = check_caller_and_price(false, 1_000, DEADLINE, RECOVERY, 10, DEBT, 5);
    assert!(result
        .unwrap_err()
        .to_string()
        .contains("PriceDoesNotCoverDebt"));
}

#[test]
fn the_payout_requires_an_increase_of_exactly_the_price_and_sweeps_what_was_there() {
    let p = payout(7, 7 + FLOOR, FLOOR, DEBT).unwrap();
    assert_eq!(
        (p.to_pool, p.to_player_side, p.prior_balance),
        (DEBT, FLOOR - DEBT + 7, 7)
    );
    for after in [7 + FLOOR - 1, 7 + FLOOR + 1, 6] {
        let error = payout(7, after, FLOOR, DEBT).err().unwrap().to_string();
        assert!(error.contains("PayoutMismatch"), "{after}: {error}");
    }
}

#[test]
fn the_payout_never_pays_the_pool_less_than_the_debt() {
    let p = payout(0, DEBT, DEBT, DEBT).unwrap();
    assert_eq!((p.to_pool, p.to_player_side), (DEBT, 0));
    let error = payout(0, DEBT - 1, DEBT - 1, DEBT)
        .err()
        .expect("price below debt")
        .to_string();
    assert!(error.contains("PriceDoesNotCoverDebt"), "{error}");
}
