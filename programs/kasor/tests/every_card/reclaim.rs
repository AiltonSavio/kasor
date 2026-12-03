//! Reclaim's engine rules (`engine::repay` and the Reclaim checks): the debt is paid in full before the Card leaves, only
//! the Player reclaims, and neither time nor a pause stops it.
use super::*;

fn reclaim_refused<C: CardUnderTest>(
    c: &mut C,
    result: Result<Vec<String>, String>,
    before: &Snapshot,
    reason: &str,
) {
    refused_and_unchanged(c, before, result, reason);
    assert!(c.holds_card(&c.custody()), "{reason}: the Card stays");
    assert_eq!(config(c.world()).outstanding_principal, 30 * USDC);
}

for_every_standard! {
    fn paying_the_debt_returns_the_same_card_and_closes_the_loan<C>() {
        let mut c = C::drawn();
        let player = c.player().pubkey();
        let usdc = c.player_usdc();
        c.world_mut().h.set_token_amount(&usdc, DEBT);
        let pool_before = c.usdc(&pool_token());
        let logs = c.reclaim(1).unwrap();

        assert!(c.holds_card(&player), "the Card is the Player's again");
        assert_eq!(c.usdc(&pool_token()), pool_before + DEBT, "principal plus fee");
        assert_eq!(c.usdc(&usdc), 0);
        assert_eq!(config(c.world()).outstanding_principal, 0, "fallen by the principal");
        assert!(c.loan().is_none(), "the Loan is closed");
        let e = event(&logs, "Reclaimed");
        assert_eq!(u64_at(&e, 0), 1, "loan number");
        assert_eq!(&e[8..40], c.card().as_ref());
        assert_eq!(&e[40..72], player.as_ref());
        assert_eq!(u64_at(&e, 72), DEBT, "paid");
    }

    fn a_payment_short_of_the_debt_is_refused_and_nothing_changes<C>() {
        let mut c = C::drawn();
        let usdc = c.player_usdc();
        c.world_mut().h.set_token_amount(&usdc, DEBT - 1);
        let before = snapshot(&c);
        let result = c.reclaim(1);
        reclaim_refused(&mut c, result, &before, "insufficient funds");
        assert_eq!(c.usdc(&usdc), DEBT - 1);
    }

    fn only_the_loans_player_can_reclaim<C>() {
        let mut c = C::drawn();
        let usdc = c.player_usdc();
        c.world_mut().h.set_token_amount(&usdc, DEBT);
        let before = snapshot(&c);
        let thief = c.funded(1_000_000_000);
        let result = c.reclaim_as(&thief);
        reclaim_refused(&mut c, result, &before, "NotLoanPlayer");

        let mut c = C::deposited();
        let thief = c.funded(1_000_000_000);
        let before = snapshot(&c);
        let result = c.reclaim_as(&thief);
        refused_and_unchanged(&c, &before, result, "NotLoanPlayer");
        assert!(c.holds_card(&c.custody()), "an undrawn Loan's Card stays");
    }

    fn a_repayment_to_another_pool_account_is_refused<C>() {
        let mut c = C::drawn();
        let (player, usdc) = (c.player(), c.player_usdc());
        c.world_mut().h.set_token_amount(&usdc, DEBT);
        let elsewhere = Pubkey::new_unique();
        set_token_account(&mut c.world_mut().h.svm, &elsewhere, &pk(USDC_MINT), &player.pubkey(), 0);
        let mut ixs = c.reclaim_ixs(1, Some(usdc));
        replace_account(ixs.last_mut().unwrap(), &pool_token(), elsewhere);
        let before = snapshot(&c);
        let result = c.world_mut().h.send_logs(&player, &[], &ixs);
        reclaim_refused(&mut c, result, &before, "WrongPoolToken");
    }

    fn a_reclaim_works_after_the_deadline_and_after_the_buyback_window_ended<C>() {
        let mut c = C::drawn();
        let l = c.loan().unwrap();
        c.set_time(l.deadline.max(l.window_end) + 1);
        reclaim_paying(&mut c, 1).unwrap();
        assert!(c.holds_card(&c.player().pubkey()));
    }

    fn a_reclaim_is_not_blocked_by_a_pause<C>() {
        let mut c = C::drawn();
        c.pause();
        reclaim_paying(&mut c, 1).unwrap();
        assert!(c.holds_card(&c.player().pubkey()));
    }

    fn a_loan_with_no_debt_is_still_reclaimed_without_a_usdc_account<C>() {
        let mut c = C::deposited();
        c.reclaim(1).unwrap();
        assert!(c.holds_card(&c.player().pubkey()));
        assert!(c.loan().is_none());
    }

    fn a_reclaim_for_another_loan_number_is_refused_before_any_payment<C>() {
        let mut c = C::drawn();
        let usdc = c.player_usdc();
        c.world_mut().h.set_token_amount(&usdc, DEBT);
        let before = snapshot(&c);
        let result = c.reclaim(2);
        reclaim_refused(&mut c, result, &before, "LoanNumberMismatch");
        assert_eq!(c.usdc(&usdc), DEBT);
    }

    fn order_reclaim_checks_the_loans_version_before_the_loan_number<C>() {
        let mut c = C::drawn();
        c.patch_loan(VERSION_AT, 9);
        let error = reclaim_paying(&mut c, 2).expect_err("two faults");
        only_the_first_error(&error, "UnknownLoanVersion", "LoanNumberMismatch");
    }

    /// Each standard's Reclaim refuses a drawn Loan of another standard, and leaves the Card, the Loan and the totals
    /// alone; the Loan is reclaimed once its standard is its own again.
    fn a_loan_of_another_standard_is_not_reclaimed<C>() {
        for standard in other_standards::<C>() {
            let mut c = C::drawn();
            let usdc = c.player_usdc();
            c.world_mut().h.set_token_amount(&usdc, DEBT);
            c.patch_loan(STANDARD_AT, standard);
            let before = snapshot(&c);
            let result = c.reclaim(1);
            reclaim_refused(&mut c, result, &before, "WrongCardStandard");
            c.patch_loan(STANDARD_AT, C::STANDARD);
            c.reclaim(1).expect("the Loan is reclaimed through its own standard");
        }
    }

    fn a_drawn_loan_needs_the_repayment_accounts<C>() {
        let mut c = C::drawn();
        let usdc = c.player_usdc();
        c.world_mut().h.set_token_amount(&usdc, DEBT);
        let ixs = c.reclaim_ixs(1, None);
        let player = c.player();
        let before = snapshot(&c);
        let result = c.world_mut().h.send_logs(&player, &[], &ixs);
        reclaim_refused(&mut c, result, &before, "RepaymentAccountsMissing");
    }

    fn a_payment_from_another_players_account_is_refused<C>() {
        let mut c = C::drawn();
        let theirs = player_token_for(c.world_mut(), &Pubkey::new_unique());
        c.world_mut().h.set_token_amount(&theirs, DEBT);
        let ixs = c.reclaim_ixs(1, Some(theirs));
        let player = c.player();
        let before = snapshot(&c);
        let result = c.world_mut().h.send_logs(&player, &[], &ixs);
        reclaim_refused(&mut c, result, &before, "WrongPlayerToken");
        assert_eq!(c.usdc(&theirs), DEBT);
    }

    fn order_reclaim_checks_the_loan_number_before_the_repayment_accounts<C>() {
        let mut c = C::drawn();
        let ixs = c.reclaim_ixs(2, None);
        let player = c.player();
        let error = c.world_mut().h.send_logs(&player, &[], &ixs).expect_err("two faults");
        only_the_first_error(&error, "LoanNumberMismatch", "RepaymentAccountsMissing");
    }

    /// Ana signs a Reclaim for Loan 1; another transaction closes that Loan; she deposits the Card again and draws
    /// Loan 2. The first Reclaim, still valid, must not repay Loan 2.
    fn a_reclaim_signed_for_one_loan_cannot_repay_a_later_loan_on_the_same_card<C>() {
        let mut c = C::drawn();
        let (player, usdc) = (c.player(), c.player_usdc());
        c.world_mut().h.set_token_amount(&usdc, DEBT);
        let signed_for_loan_1 = c.reclaim_ixs(1, Some(usdc));
        c.reclaim(1).unwrap();
        assert!(c.loan().is_none());

        c.deposit().unwrap();
        c.draw(&CardDraw {
            principal: 40 * USDC,
            price: 80 * USDC,
            quote_id: 50,
            ..CardDraw::valid()
        })
        .unwrap();
        assert_eq!(c.loan().unwrap().loan_number, 2);

        c.world_mut().h.set_token_amount(&usdc, 100 * USDC);
        let error = c
            .world_mut()
            .h
            .send_logs(&player, &[], &signed_for_loan_1)
            .expect_err("the stale Reclaim");
        assert!(error.contains("LoanNumberMismatch"), "{error}");
        assert_eq!(c.loan().unwrap().state, LoanState::Drawn);
        assert!(c.holds_card(&c.custody()));
        assert_eq!(c.usdc(&usdc), 100 * USDC);
    }

    fn after_a_forfeiture_reclaim_finds_no_loan_and_the_card_stays_with_the_treasury<C>() {
        let mut c = C::drawn();
        let at = c.opening();
        c.set_time(at);
        let caller = c.funded(5_000_000_000);
        c.forfeit(&caller, 1).unwrap();
        let error = reclaim_paying(&mut c, 1).expect_err("Reclaim after forfeit");
        assert!(error.contains("AccountNotInitialized"), "{error}");
        assert!(c.holds_card(&c.world().treasury.pubkey()));
    }
}
