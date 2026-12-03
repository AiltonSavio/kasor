//! Forfeit's engine rules (`engine::check_forfeit`, `sweep_receipt`, `finish_forfeit`, `rules::forfeit_start`): when it
//! opens, who may call, where the Card and the receipt's USDC go, and what a refusal leaves.
use super::*;

/// A drawn Loan at its opening time and a funded stranger to call `forfeit`.
fn at_opening<C: CardUnderTest>() -> (C, Keypair) {
    let mut c = C::drawn();
    let at = c.opening();
    c.set_time(at);
    let caller = c.funded(5_000_000_000);
    (c, caller)
}

fn forfeit_refused<C: CardUnderTest>(c: &mut C, caller: &Keypair, loan_number: u64, reason: &str) {
    let before = snapshot(c);
    let result = c.forfeit(caller, loan_number);
    refused_and_unchanged(c, &before, result, reason);
    assert!(c.holds_card(&c.custody()), "{reason}: the Card stays");
}

/// PATCHED: the Claim account is made unable to receive, one way or another.
fn damage_claim<C: CardUnderTest>(c: &mut C, how: &str) {
    let player = c.player().pubkey();
    let claim = claim_token_address(&player);
    let h = &mut c.world_mut().h;
    match how {
        "frozen" => h.freeze_token(&claim),
        "closed" => h.close_token(&claim),
        "another owner" => h.set_token_owner(&claim, &Pubkey::new_unique()),
        "wrong mint" => set_token_account(
            &mut h.svm,
            &claim,
            &Pubkey::new_unique(),
            &claim_authority_address(&player),
            0,
        ),
        _ => {}
    }
}

for_every_standard! {
    fn forfeit_is_refused_one_second_before_the_opening_time_and_allowed_at_it<C>() {
        for (window_end, opening_at) in [
            (NOW + 72 * HOUR, NOW + 10 * DAY),
            (NOW + 6 * HOUR, NOW + 10 * DAY),
            (NOW + 100 * HOUR, NOW + 100 * HOUR + 7 * DAY),
        ] {
            let mut c = C::deposited();
            let w = c.world_mut();
            let ix = update_config_ix(
                &w.admin.pubkey(),
                w.attestor,
                kasor::state::Limits {
                    max_window_secs: 31 * DAY,
                    ..default_limits()
                },
            );
            let admin = copy_keypair(&w.admin);
            w.h.send(&admin, &[], &[ix]).unwrap();
            c.draw(&CardDraw {
                window_end,
                ..CardDraw::valid()
            })
            .unwrap();
            let caller = c.funded(5_000_000_000);
            c.set_time(opening_at - 1);
            forfeit_refused(&mut c, &caller, 1, "ForfeitNotOpen");
            c.set_time(opening_at);
            c.forfeit(&caller, 1)
                .unwrap_or_else(|e| panic!("window end {window_end}: {e}"));
            assert!(c.loan().is_none());
        }
    }

    fn a_loan_never_drawn_a_version_1_loan_and_an_unknown_version_cannot_be_forfeited<C>() {
        let mut c = C::deposited();
        c.set_time(NOW + 100 * DAY);
        let caller = c.funded(5_000_000_000);
        let before = snapshot(&c);
        let result = c.forfeit(&caller, 1);
        refused_and_unchanged(&c, &before, result, "LoanNotDrawn");

        for (version, reason) in [
            (1u8, "ForfeitNeedsVersion3"),
            (0, "UnknownLoanVersion"),
            (2, "UnknownLoanVersion"),
            (4, "UnknownLoanVersion"),
        ] {
            let (mut c, caller) = at_opening::<C>();
            c.patch_loan(VERSION_AT, version);
            forfeit_refused(&mut c, &caller, 1, reason);
        }
    }

    fn an_opening_time_that_does_not_fit_a_clock_is_never_reached<C>() {
        let (mut c, caller) = at_opening::<C>();
        let mut l = c.loan().unwrap();
        l.window_end = i64::MAX;
        let address = loan_address(&c.card());
        c.world_mut().h.patch(&address, |d| {
            anchor_lang::AccountSerialize::try_serialize(&l, &mut &mut d[..]).unwrap()
        });
        c.set_time(i64::MAX);
        forfeit_refused(&mut c, &caller, 1, "ForfeitNotOpen");
    }

    fn a_wrong_loan_number_is_refused<C>() {
        let (mut c, caller) = at_opening::<C>();
        forfeit_refused(&mut c, &caller, 2, "LoanNumberMismatch");
        forfeit_refused(&mut c, &caller, 0, "LoanNumberMismatch");
        c.forfeit(&caller, 1).unwrap();
    }

    /// A Drawn version 3 Loan next to a Config with no Treasury (written straight into the account, since `draw` would
    /// refuse): `forfeit` must not send the Card to the all-zero address.
    fn a_forfeiture_is_refused_while_the_treasury_is_unset<C>() {
        let (mut c, caller) = at_opening::<C>();
        set_config(c.world_mut(), |config| config.treasury = Pubkey::default());
        let before = snapshot(&c);
        let result = c.forfeit_to(&caller, &Pubkey::default(), 1);
        refused_and_unchanged(&c, &before, result, "TreasuryNotSet");
        assert!(c.holds_card(&c.custody()));
    }

    fn only_the_treasury_named_in_the_config_can_receive_the_card<C>() {
        let (mut c, caller) = at_opening::<C>();
        for recipient in [Pubkey::new_unique(), caller.pubkey()] {
            let before = snapshot(&c);
            let result = c.forfeit_to(&caller, &recipient, 1);
            refused_and_unchanged(&c, &before, result, "WrongTreasury");
            assert!(c.holds_card(&c.custody()));
        }
    }

    fn order_forfeit_checks_the_version_before_the_treasury_and_the_time<C>() {
        let mut c = C::drawn();
        c.patch_loan(VERSION_AT, 1);
        set_config(c.world_mut(), |config| config.treasury = Pubkey::default());
        let caller = c.funded(5_000_000_000);
        let error = c.forfeit_to(&caller, &Pubkey::default(), 1).expect_err("three faults");
        only_the_first_error(&error, "ForfeitNeedsVersion3", "TreasuryNotSet");
        assert!(!error.contains("ForfeitNotOpen"), "{error}");
    }

    fn order_forfeit_checks_the_treasury_before_the_time<C>() {
        let mut c = C::drawn();
        set_config(c.world_mut(), |config| config.treasury = Pubkey::default());
        let caller = c.funded(5_000_000_000);
        let error = c.forfeit_to(&caller, &Pubkey::default(), 1).expect_err("two faults");
        only_the_first_error(&error, "TreasuryNotSet", "ForfeitNotOpen");
    }

    fn a_forfeiture_gives_the_card_to_the_treasury_moves_the_totals_and_closes_the_loan<C>() {
        let mut c = C::drawn();
        let at = c.opening() + 3 * DAY;
        c.set_time(at);
        let caller = c.funded(5_000_000_000);
        let l = c.loan().unwrap();
        let (player, treasury) = (c.player().pubkey(), c.world().treasury.pubkey());
        let (pool, claim) = (c.usdc(&pool_token()), c.claim_balance());
        let config_before = config(c.world());
        assert_eq!(config_before.outstanding_principal, l.principal);
        assert_eq!(config_before.forfeited_unpaid, 0);
        let (player_lamports, rent) = (c.lamports(&player), c.lamports(&loan_address(&c.card())));
        let logs = c.forfeit(&caller, 1).unwrap();

        assert!(c.holds_card(&treasury), "the Treasury holds the Card");
        assert_eq!(c.usdc(&pool_token()), pool, "no USDC moved to the Pool");
        assert_eq!(c.claim_balance(), claim, "nothing went to the Claim account");
        assert!(c.loan().is_none(), "the Loan is closed");
        let after = config(c.world());
        assert_eq!(after.outstanding_principal, 0, "the open total fell by the principal");
        assert_eq!(after.forfeited_unpaid, l.principal, "the forfeited total rose by it");
        assert_eq!(after.funded, config_before.funded, "funded is unchanged");
        assert_eq!(
            c.lamports(&player),
            player_lamports + rent,
            "the Loan's rent goes to the Player"
        );
        let e = event(&logs, "Forfeited");
        assert_eq!(u64_at(&e, 0), 1);
        assert_eq!(&e[8..40], c.card().as_ref());
        assert_eq!(&e[40..72], player.as_ref());
        assert_eq!(&e[72..104], caller.pubkey().as_ref());
        assert_eq!(&e[104..136], treasury.as_ref());
        assert_eq!(u64_at(&e, 136), l.principal);
        assert_eq!(u64_at(&e, 144), l.fee);
        assert_eq!(u64_at(&e, 152), 0, "no receipt balance");
        assert_eq!(u64_at(&e, 160), 0, "nothing swept");
    }

    fn the_card_arrives_at_the_treasury_whoever_calls<C>() {
        for who in ["a stranger", "the Player", "the Treasury"] {
            let (mut c, stranger) = at_opening::<C>();
            let treasury = copy_keypair(&c.world().treasury);
            c.world_mut().h.fund(&treasury.pubkey(), 5_000_000_000);
            let caller = match who {
                "a stranger" => stranger,
                "the Player" => c.player(),
                _ => copy_keypair(&treasury),
            };
            c.forfeit(&caller, 1).unwrap_or_else(|e| panic!("{who}: {e}"));
            assert!(c.holds_card(&treasury.pubkey()), "{who} called");
        }
    }

    fn a_forfeiture_is_not_blocked_by_a_pause<C>() {
        let (mut c, caller) = at_opening::<C>();
        c.pause();
        c.forfeit(&caller, 1).unwrap();
        assert!(c.loan().is_none());
    }

    /// A Loan of a version that is not on the list has no Reclaim either: version 2 was the Default Sale's and is
    /// retired.
    fn a_loan_of_a_retired_or_unknown_version_cannot_be_reclaimed_or_forfeited<C>() {
        for version in [0u8, 2, 4, 255] {
            let (mut c, caller) = at_opening::<C>();
            c.patch_loan(VERSION_AT, version);
            let error = reclaim_paying(&mut c, 1).expect_err("Reclaim");
            assert!(error.contains("UnknownLoanVersion"), "version {version}: {error}");
            forfeit_refused(&mut c, &caller, 1, "UnknownLoanVersion");
        }
    }

    fn a_reclaim_that_lands_first_keeps_the_card_with_the_player_and_forfeit_then_finds_no_loan<C>() {
        for offset in [-1, 0, 3 * DAY] {
            let mut c = C::drawn();
            let opening = c.opening();
            c.set_time(opening + offset);
            reclaim_paying(&mut c, 1).unwrap_or_else(|e| panic!("at {offset}: {e}"));
            let player = c.player().pubkey();
            assert!(c.holds_card(&player));
            c.set_time(opening + 3 * DAY);
            let caller = c.funded(5_000_000_000);
            let error = c.forfeit(&caller, 1).expect_err("forfeit after Reclaim");
            assert!(error.contains("AccountNotInitialized"), "at {offset}: {error}");
            assert!(c.holds_card(&player));
            assert_eq!(config(c.world()).forfeited_unpaid, 0);
        }
    }

    /// A forfeit signed for Loan 1 must not forfeit Loan 2 of the same Card: the signed bytes are sent after Loan 2
    /// opens.
    fn a_forfeit_signed_for_one_loan_is_refused_after_the_card_is_reclaimed_and_deposited_again<C>() {
        let (mut c, caller) = at_opening::<C>();
        let treasury = c.world().treasury.pubkey();
        let ixs = c.forfeit_ixs(&caller.pubkey(), &treasury, 1);
        let stale = c.world_mut().h.sign_for_later(&caller, &[], &ixs);
        reclaim_paying(&mut c, 1).unwrap();
        c.deposit().unwrap();
        let now = c.world().h.svm.get_sysvar::<solana_sdk::clock::Clock>().unix_timestamp;
        c.draw(&CardDraw {
            window_end: now + 72 * HOUR,
            expires_at: Some(now + 600),
            quote_id: 91,
            ..CardDraw::valid()
        })
        .unwrap();
        assert_eq!(c.loan().unwrap().loan_number, 2);
        let at = c.opening();
        c.set_time(at);

        let before = snapshot(&c);
        let result = c.world_mut().h.send_signed(stale);
        refused_and_unchanged(&c, &before, result, "LoanNumberMismatch");
        assert_eq!(c.loan().unwrap().loan_number, 2);
    }

    fn an_absent_receipt_account_is_not_created<C>() {
        let (mut c, caller) = at_opening::<C>();
        let token = c.receipt();
        assert!(c.world().h.svm.get_account(&token).is_none());
        c.forfeit(&caller, 1).unwrap();
        assert!(is_closed(&c, &token));
    }

    fn a_receipt_balance_goes_to_the_players_claim_account_and_the_account_closes_to_the_caller<C>() {
        let (mut c, caller) = at_opening::<C>();
        let token = put_receipt(&mut c, 7);
        let player = c.player().pubkey();
        let (claim, player_before) = (c.claim_balance(), c.lamports(&player));
        let (loan_rent, receipt_rent) = (c.lamports(&loan_address(&c.card())), c.lamports(&token));
        let without_receipt = forfeit_cost_to_caller::<C>(None);
        let caller_before = c.lamports(&caller.pubkey());
        let logs = c.forfeit(&caller, 1).unwrap();
        assert_eq!(c.claim_balance(), claim + 7);
        assert!(is_closed(&c, &token), "closed");
        assert_eq!(c.lamports(&player), player_before + loan_rent, "the Loan's rent goes to the Player");
        assert_eq!(
            c.lamports(&caller.pubkey()) as i128 - caller_before as i128,
            without_receipt + receipt_rent as i128,
            "the receipt account's rent goes to the caller"
        );
        let e = event(&logs, "Forfeited");
        assert_eq!(u64_at(&e, 152), 7, "receipt balance");
        assert_eq!(u64_at(&e, 160), 7, "swept");
    }

    fn a_frozen_receipt_account_does_not_stop_the_forfeiture_and_is_left_alone<C>() {
        let (mut c, caller) = at_opening::<C>();
        let token = put_receipt(&mut c, 7);
        c.world_mut().h.freeze_token(&token);
        let claim = c.claim_balance();
        c.forfeit(&caller, 1).unwrap();
        assert_eq!(c.usdc(&token), 7, "untouched");
        assert_eq!(c.claim_balance(), claim);
        assert!(c.loan().is_none());
    }

    /// Every Claim state with every receipt state: the Card always reaches the Treasury and the Loan always closes; an
    /// empty receipt always closes; a balance moves only into a Claim account that can receive it.
    fn every_claim_and_receipt_state_forfeits_whole_and_pays_the_right_party<C>() {
        for claim_state in ["healthy", "frozen", "closed", "another owner", "wrong mint"] {
            for receipt_state in ["absent", "empty", "balance", "frozen"] {
                let label = format!("Claim {claim_state}, receipt {receipt_state}");
                let (mut c, caller) = at_opening::<C>();
                let token = c.receipt();
                match receipt_state {
                    "empty" => {
                        put_receipt(&mut c, 0);
                    }
                    "balance" => {
                        put_receipt(&mut c, 7);
                    }
                    "frozen" => {
                        put_receipt(&mut c, 7);
                        c.world_mut().h.freeze_token(&token);
                    }
                    _ => {}
                }
                damage_claim(&mut c, claim_state);
                let claim = claim_token_address(&c.player().pubkey());
                let claim_before = c.usdc(&claim);
                let receipt_before = c.world().h.svm.get_account(&token);
                let logs = c.forfeit(&caller, 1).unwrap_or_else(|e| panic!("{label}: {e}"));
                let healthy = claim_state == "healthy";
                let swept = if healthy && receipt_state == "balance" { 7 } else { 0 };
                assert!(c.holds_card(&c.world().treasury.pubkey()), "{label}: Card");
                assert!(c.loan().is_none(), "{label}: Loan closed");
                assert_eq!(config(c.world()).outstanding_principal, 0, "{label}: open total");
                if healthy {
                    assert_eq!(c.usdc(&claim), claim_before + swept, "{label}: Claim");
                }
                let after = c.world().h.svm.get_account(&token);
                let closed = after.as_ref().is_none_or(|a| a.data.is_empty());
                match (healthy, receipt_state) {
                    (_, "absent") => assert!(closed, "{label}: not created"),
                    (_, "empty") => assert!(closed, "{label}: empty, closed"),
                    (true, "balance") => assert!(closed, "{label}: swept and closed"),
                    _ => assert_eq!(
                        after.map(|a| a.data),
                        receipt_before.map(|a| a.data),
                        "{label}: receipt untouched"
                    ),
                }
                let e = event(&logs, "Forfeited");
                let held = if matches!(receipt_state, "balance" | "frozen") { 7 } else { 0 };
                assert_eq!(u64_at(&e, 152), held, "{label}: event receipt balance");
                assert_eq!(u64_at(&e, 160), swept, "{label}: event receipt swept");
            }
        }
    }

    /// An empty receipt account closes to the caller even when the Claim account cannot receive; the Player's lamports
    /// rise by exactly the Loan's rent.
    fn an_empty_receipt_account_closes_to_the_caller_even_when_the_claim_account_cannot_receive<C>() {
        for how in ["frozen", "closed", "another owner"] {
            let (mut c, caller) = at_opening::<C>();
            let token = put_receipt(&mut c, 0);
            damage_claim(&mut c, how);
            let player = c.player().pubkey();
            let (player_before, loan_rent, receipt_rent) = (
                c.lamports(&player),
                c.lamports(&loan_address(&c.card())),
                c.lamports(&token),
            );
            let without_receipt = forfeit_cost_to_caller::<C>(None);
            let caller_before = c.lamports(&caller.pubkey());
            c.forfeit(&caller, 1).unwrap_or_else(|e| panic!("{how}: {e}"));
            assert!(is_closed(&c, &token), "{how}: the empty receipt account is closed");
            assert_eq!(c.lamports(&player), player_before + loan_rent, "{how}: the Player gets exactly the Loan's rent");
            assert_eq!(
                c.lamports(&caller.pubkey()) as i128 - caller_before as i128,
                without_receipt + receipt_rent as i128,
                "{how}: the caller gets the receipt account's rent"
            );
        }
    }

    /// An executable Player account does not stop a forfeiture (SIMD-0162 removed the runtime's executable-account
    /// lamport checks), with no receipt account, an empty one or a funded one: only the Loan's rent reaches the Player.
    fn an_executable_player_is_credited_only_the_loans_rent_at_a_forfeiture<C>() {
        for amount in [None, Some(0), Some(7)] {
            let (mut c, caller) = at_opening::<C>();
            let player = c.player().pubkey();
            make_executable(&mut c, &player);
            let account = c.world().h.svm.get_account(&player).unwrap();
            assert!(account.executable, "the Player's account is executable");
            assert_eq!(account.owner, solana_sdk::bpf_loader_upgradeable::id());
            let token = amount.map(|a| put_receipt(&mut c, a));
            let receipt_rent = token.map_or(0, |t| c.lamports(&t));
            let without_receipt = forfeit_cost_to_caller::<C>(None);
            let caller_before = c.lamports(&caller.pubkey());
            let (before, loan_rent, claim) = (
                c.lamports(&player),
                c.lamports(&loan_address(&c.card())),
                c.claim_balance(),
            );
            c.forfeit(&caller, 1)
                .unwrap_or_else(|e| panic!("receipt {amount:?}: {e}"));
            if let Some(token) = token {
                assert!(is_closed(&c, &token), "{amount:?}: the receipt account is closed");
            }
            assert!(c.loan().is_none());
            assert!(c.holds_card(&c.world().treasury.pubkey()));
            assert_eq!(c.claim_balance(), claim + amount.unwrap_or(0), "{amount:?}: Claim");
            assert_eq!(
                c.lamports(&player),
                before + loan_rent,
                "{amount:?}: the Player is exactly the Loan's rent higher"
            );
            assert_eq!(
                c.lamports(&caller.pubkey()) as i128 - caller_before as i128,
                without_receipt + receipt_rent as i128,
                "{amount:?}: the caller gets the receipt account's rent"
            );
        }
    }

    /// A token account at the canonical receipt address that is not a USDC account of the Custody is refused, whichever
    /// way it is wrong, and nothing changes.
    fn a_receipt_account_of_the_wrong_mint_or_the_wrong_authority_is_refused<C>() {
        for (what, wrong_mint) in [("wrong mint", true), ("wrong authority", false)] {
            let (mut c, caller) = at_opening::<C>();
            let token = c.receipt();
            let (mint, owner) = if wrong_mint {
                (Pubkey::new_unique(), c.custody())
            } else {
                (pk(USDC_MINT), Pubkey::new_unique())
            };
            set_token_account(&mut c.world_mut().h.svm, &token, &mint, &owner, 7);
            let before = snapshot(&c);
            let error = c.forfeit(&caller, 1).expect_err(what);
            assert!(error.contains("WrongCustodyToken"), "{what}: {error}");
            assert_eq!(snapshot(&c), before, "{what}");
        }
    }

    /// Removing `has_one = player` would pass every other test: a stranger's account named as the Player is refused,
    /// while the Claim account is still the real Player's.
    fn another_account_named_as_the_player_is_refused<C>() {
        let (mut c, caller) = at_opening::<C>();
        let treasury = c.world().treasury.pubkey();
        let mut ixs = c.forfeit_ixs(&caller.pubkey(), &treasury, 1);
        let player = c.player().pubkey();
        replace_account(ixs.last_mut().unwrap(), &player, Pubkey::new_unique());
        let before = snapshot(&c);
        let result = c.world_mut().h.send_logs(&caller, &[], &ixs);
        refused_and_unchanged(&c, &before, result, "ConstraintHasOne");
        assert!(c.holds_card(&c.custody()));
    }

    fn the_claim_and_receipt_accounts_must_be_the_canonical_ones<C>() {
        for (what, reason) in [("claim", "WrongClaimToken"), ("receipt", "WrongCustodyToken")] {
            let (mut c, caller) = at_opening::<C>();
            let player = c.player().pubkey();
            let (key, authority) = match what {
                "claim" => (claim_token_address(&player), claim_authority_address(&player)),
                _ => (c.receipt(), c.custody()),
            };
            let stranger = Pubkey::new_unique();
            set_token_account(&mut c.world_mut().h.svm, &stranger, &pk(USDC_MINT), &authority, 0);
            let treasury = c.world().treasury.pubkey();
            let mut ixs = c.forfeit_ixs(&caller.pubkey(), &treasury, 1);
            replace_account(ixs.last_mut().unwrap(), &key, stranger);
            let before = snapshot(&c);
            let result = c.world_mut().h.send_logs(&caller, &[], &ixs);
            refused_and_unchanged(&c, &before, result, reason);
        }
    }

    fn order_forfeit_checks_the_loan_number_before_the_state_and_the_version<C>() {
        let mut c = C::deposited();
        c.patch_loan(VERSION_AT, 9);
        let caller = c.funded(5_000_000_000);
        let error = c.forfeit(&caller, 2).expect_err("three faults");
        only_the_first_error(&error, "LoanNumberMismatch", "LoanNotDrawn");
        assert!(!error.contains("UnknownLoanVersion"), "{error}");
    }

    fn order_forfeit_checks_the_state_before_the_version<C>() {
        let mut c = C::deposited();
        c.patch_loan(VERSION_AT, 9);
        let caller = c.funded(5_000_000_000);
        let error = c.forfeit(&caller, 1).expect_err("two faults");
        only_the_first_error(&error, "LoanNotDrawn", "UnknownLoanVersion");
    }

    /// Each standard's forfeiture refuses a Loan of another standard even past its opening time; the Card stays in the
    /// Custody, and the Loan is forfeited once its standard is its own again.
    fn a_loan_of_another_standard_is_not_forfeited<C>() {
        for standard in other_standards::<C>() {
            let (mut c, caller) = at_opening::<C>();
            c.patch_loan(STANDARD_AT, standard);
            forfeit_refused(&mut c, &caller, 1, "WrongCardStandard");
            c.patch_loan(STANDARD_AT, C::STANDARD);
            c.forfeit(&caller, 1).expect("the Loan is forfeited through its own standard");
        }
    }
}

/// What the caller's lamports change by in a plain forfeiture of a fresh Loan of this standard (fee, and any account the
/// standard's transfer creates or closes), with the receipt account in `receipt`'s state: the baseline a receipt's rent is
/// measured against.
fn forfeit_cost_to_caller<C: CardUnderTest>(receipt: Option<u64>) -> i128 {
    let (mut c, caller) = at_opening::<C>();
    if let Some(amount) = receipt {
        put_receipt(&mut c, amount);
    }
    let before = c.lamports(&caller.pubkey());
    c.forfeit(&caller, 1).unwrap();
    c.lamports(&caller.pubkey()) as i128 - before as i128
}
