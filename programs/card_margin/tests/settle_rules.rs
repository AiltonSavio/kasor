use card_margin::rules::{check_caller_and_price, split_payout};

const DEBT: u64 = 30_300_000;
const FLOOR: u64 = 50_000_000;

fn caller_and_price(player: bool, now: i64, price: u64) -> Result<(), String> {
    check_caller_and_price(player, now, 1_000, price, DEBT, FLOOR).map_err(|e| e.to_string())
}

#[test]
fn the_player_needs_a_price_that_covers_the_debt_at_any_time() {
    for now in [0, 999, 1_000, 5_000] {
        assert!(caller_and_price(true, now, DEBT).is_ok());
        assert!(caller_and_price(true, now, DEBT - 1)
            .unwrap_err()
            .contains("PriceBelowDebt"));
    }
}

#[test]
fn a_stranger_needs_the_deadline_and_the_floor() {
    assert!(caller_and_price(false, 999, FLOOR)
        .unwrap_err()
        .contains("OnlyPlayerBeforeDeadline"));
    assert!(caller_and_price(false, 1_000, FLOOR).is_ok());
    assert!(caller_and_price(false, 1_000, FLOOR - 1)
        .unwrap_err()
        .contains("PriceBelowFloor"));
    assert!(caller_and_price(false, 1_000, FLOOR + 1).is_ok());
}

#[test]
fn a_price_that_would_not_cover_the_debt_is_refused_even_at_the_floor() {
    let result = check_caller_and_price(false, 1_000, 1_000, 10, DEBT, 5);
    assert!(result
        .unwrap_err()
        .to_string()
        .contains("PriceDoesNotCoverDebt"));
}

#[test]
fn the_payout_split_requires_an_increase_of_exactly_the_price() {
    assert_eq!(
        split_payout(7, 7 + FLOOR, FLOOR, DEBT).unwrap(),
        (DEBT, FLOOR - DEBT)
    );
    for after in [7 + FLOOR - 1, 7 + FLOOR + 1, 6] {
        let error = split_payout(7, after, FLOOR, DEBT).unwrap_err().to_string();
        assert!(error.contains("PayoutMismatch"), "{after}: {error}");
    }
}

#[test]
fn the_split_never_pays_the_pool_less_than_the_debt() {
    let (to_pool, to_player) = split_payout(0, DEBT, DEBT, DEBT).unwrap();
    assert_eq!((to_pool, to_player), (DEBT, 0));
    assert!(split_payout(0, DEBT - 1, DEBT - 1, DEBT).is_err());
}
