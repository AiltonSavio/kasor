use card_margin::rules::{sale_price, sale_start};

const H: i64 = 172_800;
const DEBT: u64 = 30_300_000;
const FLOOR: u64 = 51_000_000;

fn price(t: i64) -> u128 {
    sale_price(FLOOR, DEBT, t)
}

#[test]
fn the_price_starts_at_four_times_the_floor_and_halves_every_two_days() {
    assert_eq!(price(0), 204_000_000, "first second");
    assert_eq!(price(H), 102_000_000, "first halving");
    assert_eq!(price(2 * H), 51_000_000, "second halving");
    assert_eq!(
        price(3 * H),
        u128::from(DEBT),
        "25.50 would be below the debt"
    );
}

#[test]
fn between_two_halvings_the_price_falls_in_a_straight_line() {
    assert_eq!(price(H / 2), 153_000_000);
    assert_eq!(price(H + H / 2), 76_500_000);
    assert_eq!(price(2 * H + H / 2), 38_250_000);
    assert_eq!(
        price(1),
        204_000_000 - 102_000_000 / H as u128,
        "one second in"
    );
}

#[test]
fn the_price_reaches_the_debt_at_one_second_and_stays_there() {
    let first = (0..=3 * H)
        .find(|t| price(*t) == u128::from(DEBT))
        .expect("it reaches the debt");
    assert!(
        first > 2 * H && first < 3 * H,
        "during the third two-day stretch: {first}"
    );
    assert_eq!(first, 485_873, "the first second at the debt, by hand");
    assert!(price(first - 1) > u128::from(DEBT));
    for t in [first, first + 1, 3 * H, 10 * H, 1_000 * H, i64::MAX] {
        assert_eq!(price(t), u128::from(DEBT), "at {t}");
    }
}

#[test]
fn the_price_never_rises_and_never_falls_below_the_debt() {
    let mut last = u128::MAX;
    for t in (0..=4 * H).step_by(997) {
        let p = price(t);
        assert!(p <= last, "rose at {t}");
        assert!(p >= u128::from(DEBT), "below the debt at {t}");
        last = p;
    }
}

#[test]
fn time_before_the_start_is_treated_as_the_start() {
    assert_eq!(price(-5), price(0));
    assert_eq!(price(i64::MIN), price(0));
}

#[test]
fn a_floor_near_the_largest_u64_does_not_overflow() {
    let p = sale_price(u64::MAX, DEBT, 0);
    assert_eq!(p, 4 * u128::from(u64::MAX));
    assert!(
        p > u128::from(u64::MAX),
        "such a price can never fit a max_price"
    );
    assert_eq!(sale_price(u64::MAX, DEBT, H), 2 * u128::from(u64::MAX));
    assert_eq!(sale_price(u64::MAX, DEBT, 200 * H), u128::from(DEBT));
    assert_eq!(sale_price(u64::MAX, DEBT, i64::MAX), u128::from(DEBT));
    assert_eq!(sale_price(u64::MAX, u64::MAX, 0), 4 * u128::from(u64::MAX));
}

#[test]
fn the_sale_opens_seven_days_after_the_later_of_the_window_end_and_72_hours_after_the_draw() {
    let drawn = 1_000_000;
    let grace = 604_800;
    assert_eq!(
        sale_start(drawn + 6 * 3_600, drawn).unwrap(),
        drawn + 259_200 + grace,
        "early window end"
    );
    assert_eq!(
        sale_start(drawn + 259_200, drawn).unwrap(),
        drawn + 259_200 + grace,
        "equal"
    );
    assert_eq!(
        sale_start(drawn + 100 * 3_600, drawn).unwrap(),
        drawn + 100 * 3_600 + grace,
        "late window end"
    );
    assert_eq!(
        sale_start(0, drawn).unwrap(),
        drawn + 259_200 + grace,
        "a window end before the draw"
    );
    assert!(sale_start(i64::MAX, drawn).is_err(), "checked addition");
    assert!(sale_start(0, i64::MAX).is_err(), "checked addition");
}

/// Audit (Astra, finding 4): halvings are integer shifts, so an odd amount loses its half unit at each halving, and
/// between two halvings the decrease rounds down. The SDK test asserts the same numbers.
#[test]
fn an_odd_floor_follows_the_integer_shift_rule() {
    let (floor, debt) = (51_000_001, 10_100_000);
    assert_eq!(sale_price(floor, debt, 0), 204_000_004);
    assert_eq!(sale_price(floor, debt, H), 102_000_002);
    assert_eq!(sale_price(floor, debt, 2 * H), 51_000_001);
    assert_eq!(
        sale_price(floor, debt, 3 * H),
        25_500_000,
        "25,500,000.5 loses its half unit"
    );
    assert_eq!(
        sale_price(floor, debt, 2 * H + H / 2),
        38_250_001,
        "51,000,001 - floor(25,500,001 / 2)"
    );
}
