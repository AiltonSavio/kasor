mod common;

use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

// ---------------------------------------------------------------- set_treasury

#[test]
fn the_treasury_is_set_once_with_the_admins_and_the_treasurys_signatures() {
    let mut w = initialized();
    assert_eq!(config(&w).treasury, Pubkey::default(), "unset at first");
    let treasury = Keypair::new();
    let ix = set_treasury_ix(&w.admin.pubkey(), &treasury.pubkey());
    let logs = w.h.send_logs(&w.admin, &[&treasury], &[ix]).unwrap();
    assert_eq!(config(&w).treasury, treasury.pubkey());
    let e = event_data(&logs, "TreasurySet").expect("a TreasurySet event");
    assert_eq!(&e[..32], treasury.pubkey().as_ref());

    let other = Keypair::new();
    let before = config_bytes(&w);
    let ix = set_treasury_ix(&w.admin.pubkey(), &other.pubkey());
    let error =
        w.h.send(&w.admin, &[&other], &[ix])
            .expect_err("second time");
    assert!(error.contains("TreasuryAlreadySet"), "{error}");
    assert_eq!(config_bytes(&w), before, "never changed");
}

#[test]
fn only_the_admin_can_set_the_treasury() {
    let mut w = initialized();
    let (stranger, _) = stranger(&mut w, 0);
    let treasury = Keypair::new();
    let before = config_bytes(&w);
    let ix = set_treasury_ix(&stranger.pubkey(), &treasury.pubkey());
    let error =
        w.h.send(&stranger, &[&treasury], &[ix])
            .expect_err("not the admin");
    assert!(error.contains("ConstraintHasOne"), "{error}");
    assert_eq!(config_bytes(&w), before);
}

#[test]
fn a_treasury_nobody_signed_for_is_refused() {
    let mut w = initialized();
    let treasury = Pubkey::new_unique();
    let before = config_bytes(&w);
    let mut ix = set_treasury_ix(&w.admin.pubkey(), &treasury);
    ix.accounts[1].is_signer = false;
    let error =
        w.h.send(&w.admin, &[], &[ix])
            .expect_err("no signature of the Treasury");
    assert!(error.contains("AccountNotSigner"), "{error}");
    assert_eq!(config_bytes(&w), before);
}

// ---------------------------------------------------------------- draw needs a Treasury

#[test]
fn a_draw_is_refused_while_the_treasury_is_unset_and_allowed_after() {
    let mut w = initialized();
    let admin = w.admin.pubkey();
    let ix = fund_pool_ix(&admin, &w.admin_token, 300 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    let player = Keypair::new();
    w.h.fund(&player.pubkey(), 1_000_000_000);
    w.h.place_card(&player.pubkey());
    let (card, collection) = (pk(CARD), pk(COLLECTION));
    let ix = deposit_card_ix(&player.pubkey(), &card, &collection);
    w.h.send(&player, &[], &[ix]).unwrap();
    let player_token = player_token_for(&mut w, &player.pubkey());
    let mut s = Setup {
        w,
        player,
        card,
        collection,
        custody: custody_address(&card),
        player_token,
    };
    let a = Attempt::valid(&s);
    let before = config_bytes(&s.w);
    let error = run(&mut s, &a).expect_err("no Treasury");
    assert!(error.contains("TreasuryNotSet"), "{error}");
    assert_eq!(config_bytes(&s.w), before);

    let treasury = Keypair::new();
    let ix = set_treasury_ix(&s.w.admin.pubkey(), &treasury.pubkey());
    s.w.h.send(&s.w.admin, &[&treasury], &[ix]).unwrap();
    let a = Attempt::valid(&s);
    run(&mut s, &a).unwrap();
}

// ---------------------------------------------------------------- the cap counts forfeited principal

fn try_draw(s: &mut Setup) -> Result<(), String> {
    let a = Attempt::valid(s);
    run(s, &a)
}

#[test]
fn forfeited_principal_counts_against_the_cap_until_it_is_paid_back() {
    // max_outstanding is 1,000 USDC and a Draw here is 30.
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 1_000 * USDC);
    let before = config_bytes(&s.w);
    let error = try_draw(&mut s).expect_err("the cap is used up by forfeited principal");
    assert!(error.contains("AboveTotalCap"), "{error}");
    assert_eq!(config_bytes(&s.w), before);

    let ix = repay_forfeited_now_ix(&s.w, 200 * USDC);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    assert_eq!(config(&s.w).forfeited_unpaid, 800 * USDC);
    try_draw(&mut s).expect("paying 200 back allows one more");
}

#[test]
fn the_cap_is_met_exactly_and_not_exceeded_by_one_base_unit() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 970 * USDC);
    try_draw(&mut s).expect("970 + 30 equals the cap");

    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 970 * USDC + 1);
    let error = try_draw(&mut s).expect_err("one base unit over");
    assert!(error.contains("AboveTotalCap"), "{error}");
}

#[test]
fn open_and_forfeited_principal_add_up_against_the_cap() {
    let mut s = setup();
    set_config(&mut s.w, |c| {
        c.outstanding_principal = 500 * USDC;
        c.forfeited_unpaid = 471 * USDC;
    });
    let error = try_draw(&mut s).expect_err("500 + 471 + 30 is above 1,000");
    assert!(error.contains("AboveTotalCap"), "{error}");
}

// ---------------------------------------------------------------- repay_forfeited

#[test]
fn repaying_moves_real_usdc_into_the_pool_lowers_the_forfeited_total_and_leaves_funded_alone() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 100 * USDC);
    let (pool, admin_balance, funded) = (
        s.w.h.token_balance(&pool_token()),
        s.w.h.token_balance(&s.w.admin_token),
        config(&s.w).funded,
    );
    let ix = repay_forfeited_now_ix(&s.w, 40 * USDC);
    let logs = s.w.h.send_logs(&s.w.admin, &[], &[ix]).unwrap();
    let e = event_data(&logs, "ForfeitedRepaid").expect("a ForfeitedRepaid event");
    assert_eq!(u64::from_le_bytes(e[..8].try_into().unwrap()), 40 * USDC);
    assert_eq!(u64::from_le_bytes(e[8..16].try_into().unwrap()), 60 * USDC);
    assert_eq!(s.w.h.token_balance(&pool_token()), pool + 40 * USDC);
    assert_eq!(
        s.w.h.token_balance(&s.w.admin_token),
        admin_balance - 40 * USDC
    );
    let c = config(&s.w);
    assert_eq!(c.forfeited_unpaid, 60 * USDC);
    assert_eq!(
        c.funded, funded,
        "funded replaces lent principal, it is not new funding"
    );
}

#[test]
fn a_repayment_of_nothing_or_of_more_than_is_unpaid_is_refused() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 100 * USDC);
    for (amount, reason) in [(0, "ZeroAmount"), (100 * USDC + 1, "AboveForfeitedUnpaid")] {
        let before = (config_bytes(&s.w), s.w.h.token_balance(&pool_token()));
        let ix = repay_forfeited_now_ix(&s.w, amount);
        let error = s.w.h.send(&s.w.admin, &[], &[ix]).expect_err(reason);
        assert!(error.contains(reason), "{reason}: {error}");
        assert_eq!(
            (config_bytes(&s.w), s.w.h.token_balance(&pool_token())),
            before
        );
    }
    let ix = repay_forfeited_now_ix(&s.w, 100 * USDC);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    assert_eq!(config(&s.w).forfeited_unpaid, 0);
}

#[test]
fn only_the_admin_can_repay_and_an_admin_without_the_usdc_changes_nothing() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 100 * USDC);
    let (stranger, stranger_token) = stranger(&mut s.w, 500 * USDC);
    let ix = repay_forfeited_ix(&stranger.pubkey(), &stranger_token, 10 * USDC, 100 * USDC);
    let error =
        s.w.h
            .send(&stranger, &[], &[ix])
            .expect_err("not the admin");
    assert!(error.contains("ConstraintHasOne"), "{error}");

    s.w.h.set_token_amount(&s.w.admin_token, 5 * USDC);
    let before = (config_bytes(&s.w), s.w.h.token_balance(&pool_token()));
    let ix = repay_forfeited_now_ix(&s.w, 10 * USDC);
    let error =
        s.w.h
            .send(&s.w.admin, &[], &[ix])
            .expect_err("not enough USDC");
    assert!(error.contains("insufficient funds"), "{error}");
    assert_eq!(
        (config_bytes(&s.w), s.w.h.token_balance(&pool_token())),
        before,
        "the total falls only when the USDC arrived"
    );
}

// ---------------------------------------------------------------- nothing else touches them

#[test]
fn update_config_cannot_touch_the_treasury_or_the_forfeited_total() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 55 * USDC);
    let before = config(&s.w);
    assert_ne!(before.treasury, Pubkey::default());
    let ix = update_config_ix(
        &s.w.admin.pubkey(),
        Pubkey::new_unique(),
        card_margin::state::Limits {
            fee_bps: 200,
            ..default_limits()
        },
    );
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let after = config(&s.w);
    assert_eq!(after.limits.fee_bps, 200);
    assert_eq!(
        (
            after.treasury,
            after.forfeited_unpaid,
            after.outstanding_principal,
            after.funded
        ),
        (
            before.treasury,
            before.forfeited_unpaid,
            before.outstanding_principal,
            before.funded
        )
    );
}

/// The whole path with no stand-in: a real forfeiture raises the forfeited total, the cap then refuses a Draw, and a real
/// repayment lets it through.
#[test]
fn a_real_forfeiture_uses_up_the_cap_until_the_admin_repays_it() {
    let mut s = setup();
    let ix = update_config_ix(
        &s.w.admin.pubkey(),
        s.w.attestor,
        card_margin::state::Limits {
            max_loan: 30 * USDC,
            max_outstanding: 30 * USDC,
            ..default_limits()
        },
    );
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let a = Attempt::valid(&s);
    run(&mut s, &a).unwrap();
    let l = loan(&s.w, &s.card).unwrap();
    s.w.h
        .set_time(l.window_end.max(l.drawn_at + 259_200) + 604_800);
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    let ix = forfeit_ix(
        &caller.pubkey(),
        &s.player.pubkey(),
        &s.card,
        &s.collection,
        &treasury,
        1,
    );
    s.w.h.send(&caller, &[], &[ix]).unwrap();
    assert_eq!(config(&s.w).forfeited_unpaid, 30 * USDC);

    // A second Card, deposited by the same Player.
    let second = Pubkey::new_unique();
    let player = s.player.pubkey();
    s.w.h.copy_card_to(&pk(CARD), second, &player);
    let ix = deposit_card_ix(&player, &second, &s.collection);
    s.w.h.send(&s.player, &[], &[ix]).unwrap();
    s.card = second;
    s.custody = custody_address(&second);
    let now =
        s.w.h
            .svm
            .get_sysvar::<solana_sdk::clock::Clock>()
            .unix_timestamp;
    let mut a = Attempt::valid(&s);
    a.window_end = now + 72 * 3_600;
    a.quote.expires_at = now + 600;
    a.signed.quote.expires_at = now + 600;
    a.quote.quote_id = 5;
    a.signed.quote.quote_id = 5;
    let error = run(&mut s, &a).expect_err("the forfeited principal fills the cap");
    assert!(error.contains("AboveTotalCap"), "{error}");

    let ix = repay_forfeited_now_ix(&s.w, 30 * USDC);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    run(&mut s, &a).expect("after the repayment the Draw fits");
}

// ---------------------------------------------------------------- compute units

fn consumed(logs: &[String]) -> u64 {
    logs.iter()
        .filter(|l| {
            l.starts_with(&format!("Program {}", card_margin::ID)) && l.contains("consumed")
        })
        .filter_map(|l| l.split("consumed ").nth(1)?.split(' ').next()?.parse().ok())
        .next_back()
        .expect("a compute unit line")
}

/// Prints the compute units of the new instructions (run with `--nocapture`) and keeps them under a loose bound.
#[test]
fn the_new_instructions_stay_within_a_modest_compute_budget() {
    let mut w = initialized();
    let admin = w.admin.pubkey();
    let treasury = Keypair::from_bytes(&w.treasury.to_bytes()).unwrap();
    let ix = set_treasury_ix(&admin, &treasury.pubkey());
    let logs = w.h.send_logs(&w.admin, &[&treasury], &[ix]).unwrap();
    println!("CU set_treasury: {}", consumed(&logs));
    assert!(consumed(&logs) < 20_000);
    let ix = migrate_config_ix(&admin);
    let logs = w.h.send_logs(&w.admin, &[], &[ix]).unwrap();
    println!("CU migrate_config (version 2, no-op): {}", consumed(&logs));

    set_config(&mut w, |c| c.forfeited_unpaid = 100 * USDC);
    let ix = repay_forfeited_now_ix(&w, 40 * USDC);
    let logs = w.h.send_logs(&w.admin, &[], &[ix]).unwrap();
    println!("CU repay_forfeited: {}", consumed(&logs));
    assert!(consumed(&logs) < 40_000);
}

/// The acceptance criterion as written: five forfeited Loans of the largest size (200 USDC) fill the cap of 1,000 USDC,
/// no new Draw fits, and one repayment of 200 admits exactly one more Draw. No total is written by hand.
#[test]
fn five_real_forfeitures_of_the_largest_loan_fill_the_cap_and_one_repayment_admits_one_more_draw() {
    let mut s = setup();
    s.w.h.set_token_amount(&s.w.admin_token, 2_000 * USDC);
    let admin = s.w.admin.pubkey();
    let ix = fund_pool_ix(&admin, &s.w.admin_token, 1_500 * USDC);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let player = s.player.pubkey();
    let first_card = s.card;
    let mut cards = vec![];
    for n in 0..6u64 {
        let card = if n == 0 {
            first_card
        } else {
            let card = Pubkey::new_unique();
            s.w.h.copy_card_to(&pk(CARD), card, &player);
            let ix = deposit_card_ix(&player, &card, &s.collection);
            s.w.h.send(&s.player, &[], &[ix]).unwrap();
            card
        };
        cards.push(card);
    }
    let draw_largest = |s: &mut Setup, card: Pubkey, quote_id: u64| -> Result<(), String> {
        s.card = card;
        s.custody = custody_address(&card);
        let now =
            s.w.h
                .svm
                .get_sysvar::<solana_sdk::clock::Clock>()
                .unix_timestamp;
        let mut a = Attempt::valid(s).priced(300 * USDC);
        a.principal = 200 * USDC;
        a.window_end = now + 72 * 3_600;
        a.quote.expires_at = now + 600;
        a.signed.quote.expires_at = now + 600;
        a.quote.quote_id = quote_id;
        a.signed.quote.quote_id = quote_id;
        run(s, &a)
    };
    for (n, card) in cards.iter().take(5).enumerate() {
        draw_largest(&mut s, *card, 10 + n as u64).unwrap_or_else(|e| panic!("Loan {n}: {e}"));
    }
    assert_eq!(config(&s.w).outstanding_principal, 1_000 * USDC);

    let l = loan(&s.w, &cards[0]).unwrap();
    s.w.h
        .set_time(l.window_end.max(l.drawn_at + 259_200) + 604_800);
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    for (n, card) in cards.iter().take(5).enumerate() {
        let ix = forfeit_ix(
            &caller.pubkey(),
            &player,
            card,
            &s.collection,
            &treasury,
            n as u64 + 1,
        );
        s.w.h
            .send(&caller, &[], &[ix])
            .unwrap_or_else(|e| panic!("forfeit {n}: {e}"));
    }
    let c = config(&s.w);
    assert_eq!(
        (c.outstanding_principal, c.forfeited_unpaid),
        (0, 1_000 * USDC)
    );

    let error =
        draw_largest(&mut s, cards[5], 30).expect_err("the cap is full of forfeited principal");
    assert!(error.contains("AboveTotalCap"), "{error}");
    let ix = repay_forfeited_now_ix(&s.w, 200 * USDC);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    draw_largest(&mut s, cards[5], 31).expect("one repayment admits one more Draw");
    assert_eq!(config(&s.w).forfeited_unpaid, 800 * USDC);
    assert_eq!(config(&s.w).outstanding_principal, 200 * USDC);
}

// ---------------------------------------------------------------- repay_forfeited names the total it expects

#[test]
fn a_repayment_that_expects_another_total_is_refused_and_changes_nothing() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 100 * USDC);
    let admin = s.w.admin.pubkey();
    for expected in [0, 100 * USDC - 1, 100 * USDC + 1] {
        let before = (
            config_bytes(&s.w),
            s.w.h.token_balance(&pool_token()),
            s.w.h.token_balance(&s.w.admin_token),
        );
        let ix = repay_forfeited_ix(&admin, &s.w.admin_token, 40 * USDC, expected);
        let error =
            s.w.h
                .send(&s.w.admin, &[], &[ix])
                .expect_err("wrong expected total");
        assert!(
            error.contains("ForfeitedTotalChanged"),
            "{expected}: {error}"
        );
        assert_eq!(
            (
                config_bytes(&s.w),
                s.w.h.token_balance(&pool_token()),
                s.w.h.token_balance(&s.w.admin_token)
            ),
            before,
            "{expected}: nothing changed"
        );
    }
}

/// Two payments built from the same intent (the same amount against the same expected total): the first lands, the second
/// finds a lower total and is refused, so one repayment can never become two whatever the client remembers.
#[test]
fn two_payments_built_against_the_same_total_pay_once() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 100 * USDC);
    let admin = s.w.admin.pubkey();
    let first = repay_forfeited_ix(&admin, &s.w.admin_token, 40 * USDC, 100 * USDC);
    let second = repay_forfeited_ix(&admin, &s.w.admin_token, 40 * USDC, 100 * USDC);
    let pool = s.w.h.token_balance(&pool_token());
    s.w.h.send(&s.w.admin, &[], &[first]).unwrap();
    let after_first = (config_bytes(&s.w), s.w.h.token_balance(&pool_token()));
    let error =
        s.w.h
            .send(&s.w.admin, &[], &[second])
            .expect_err("the same intent again");
    assert!(error.contains("ForfeitedTotalChanged"), "{error}");
    assert_eq!(
        (config_bytes(&s.w), s.w.h.token_balance(&pool_token())),
        after_first
    );
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool + 40 * USDC,
        "paid once"
    );
    assert_eq!(config(&s.w).forfeited_unpaid, 60 * USDC);
}

/// The one case the expected total does not stop: a repayment is retried after forfeitures, in between, have brought the
/// total back to the very figure the admin expected. The program cannot tell the retry from a new payment, so it pays
/// again, and what it pays is real forfeited principal. The README says to read the Config before any retry.
#[test]
fn a_retry_pays_again_when_forfeitures_bring_the_total_back_to_the_expected_figure() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 100 * USDC);
    let admin = s.w.admin.pubkey();
    let intent = |s: &Setup| repay_forfeited_ix(&admin, &s.w.admin_token, 40 * USDC, 100 * USDC);
    let pool = s.w.h.token_balance(&pool_token());
    s.w.h.send(&s.w.admin, &[], &[intent(&s)]).unwrap();
    assert_eq!(config(&s.w).forfeited_unpaid, 60 * USDC);
    // Forfeitures since then add 40 of principal (written into the Config here, instead of five real forfeitures).
    set_config(&mut s.w, |c| c.forfeited_unpaid += 40 * USDC);
    s.w.h
        .send(&s.w.admin, &[], &[intent(&s)])
        .expect("the retry matches the total again");
    assert_eq!(config(&s.w).forfeited_unpaid, 60 * USDC);
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool + 80 * USDC,
        "paid twice, both times against real forfeited principal"
    );
}
