mod cases;

use kasor::rules::check_caller_and_price;

#[test]
fn check_caller_and_price_gives_every_shared_case_its_expected_answer() {
    let all = cases::read("settle_rule");
    assert!(!all.is_empty());
    for case in all {
        let g = &case.given;
        let got = check_caller_and_price(
            g["callerIsPlayer"].as_bool().expect("callerIsPlayer"),
            cases::int(g, "now"),
            cases::int(g, "deadline"),
            cases::int(g, "recoveryAt"),
            cases::int(g, "price"),
            cases::int(g, "debt"),
            cases::int(g, "floor"),
        );
        match case.expect["error"].as_str() {
            Some(expected) => {
                let error = got
                    .err()
                    .unwrap_or_else(|| panic!("{}: allowed", case.name));
                assert_eq!(cases::error_name(&error), expected, "{}", case.name);
            }
            None => {
                assert_eq!(case.expect["ok"].as_bool(), Some(true), "{}", case.name);
                got.unwrap_or_else(|e| panic!("{}: {e}", case.name));
            }
        }
    }
}
