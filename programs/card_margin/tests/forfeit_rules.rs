use card_margin::rules::forfeit_start;

#[test]
fn a_loan_can_be_forfeited_seven_days_after_the_later_of_the_window_end_and_72_hours_after_the_draw(
) {
    let drawn = 1_000_000;
    assert_eq!(
        forfeit_start(drawn + 6 * 3_600, drawn).unwrap(),
        drawn + 10 * 86_400,
        "a short window: ten days after the draw"
    );
    assert_eq!(
        forfeit_start(drawn + 259_200, drawn).unwrap(),
        drawn + 10 * 86_400,
        "a window that ends exactly 72 hours after the draw"
    );
    assert_eq!(
        forfeit_start(drawn + 100 * 3_600, drawn).unwrap(),
        drawn + 100 * 3_600 + 604_800,
        "a longer window: seven days after it ends"
    );
    assert_eq!(
        forfeit_start(0, drawn).unwrap(),
        drawn + 10 * 86_400,
        "never earlier than ten days after the draw, whatever window end was stated"
    );
}

#[test]
fn the_opening_time_uses_checked_arithmetic() {
    let drawn = 1_000_000;
    let err_window = forfeit_start(i64::MAX, drawn)
        .expect_err("window_end overflow")
        .to_string();
    assert!(err_window.contains("ForfeitNotOpen"), "{err_window}");
    let err_drawn = forfeit_start(0, i64::MAX)
        .expect_err("drawn_at overflow")
        .to_string();
    assert!(err_drawn.contains("ForfeitNotOpen"), "{err_drawn}");
    assert_eq!(
        forfeit_start(i64::MAX - 604_800, drawn).unwrap(),
        i64::MAX,
        "the largest window end that does not overflow"
    );
}
