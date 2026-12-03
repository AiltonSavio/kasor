use kasor::rules::payout;

const DEBT: u64 = 30_300_000;
const FLOOR: u64 = 50_000_000;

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
