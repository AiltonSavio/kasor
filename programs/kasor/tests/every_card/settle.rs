//! Settle's engine rules (`engine::check_settle`, `prepare_receipt`, `finish_settle`, `rules::check_caller_and_price`,
//! `rules::payout`): who may sell at what price and when, where the money goes, and what a refusal leaves.
use super::*;
use solana_sdk::instruction::{AccountMeta, Instruction};

fn deadline<C: CardUnderTest>(c: &C) -> i64 {
    c.loan().unwrap().deadline
}

/// The Settle is refused with `reason` and nothing moved: the Card is in the Custody, the Loan is Drawn, and no receipt
/// account was left behind.
fn settle_refused<C: CardUnderTest>(c: &mut C, sale: &CardSale, reason: &str) {
    let before = snapshot(c);
    let result = c.settle(sale);
    refused_and_unchanged(c, &before, result, reason);
    assert!(c.holds_card(&c.custody()), "{reason}: the Card stays");
    assert!(
        is_closed(c, &c.receipt()),
        "{reason}: no receipt account was left behind"
    );
}

/// p-token's refusal of a frozen account (`TokenError::AccountFrozen`).
const FROZEN: &str = "custom program error: 0x11";

fn token_of(owner: &Pubkey) -> Pubkey {
    anchor_spl::associated_token::get_associated_token_address(owner, &pk(USDC_MINT))
}

for_every_standard! {
    /// USDC base units. 105 bps is the largest fee the Config takes at a 95% share. At 21 the share rounds down; at 20
    /// and at 2 the fee rounds up to the entire remainder.
    fn maximum_draw_settles_the_signed_price_including_the_rounded_fee<C>() {
        for (price, principal, fee_bps, fee, remainder) in [
            (50 * USDC, 47_500_000, 0, 0, 2_500_000),
            (50 * USDC, 47_500_000, 100, 475_000, 2_025_000),
            (50 * USDC, 47_500_000, 105, 498_750, 2_001_250),
            (21, 19, 100, 1, 1),
            (20, 19, 105, 1, 0),
            (2, 1, 105, 1, 0),
        ] {
            let mut c = C::deposited();
            let w = c.world_mut();
            let limits = kasor::state::Limits {
                max_draw_bps: 9_500,
                fee_bps,
                min_draw: 1,
                ..default_limits()
            };
            let ix = update_config_ix(&w.admin.pubkey(), w.attestor, limits);
            let admin = copy_keypair(&w.admin);
            w.h.send(&admin, &[], &[ix]).unwrap();
            let mut d = CardDraw {
                principal: principal + 1,
                price,
                max_fee: Some(fee),
                ..CardDraw::valid()
            };
            let error = c.draw(&d).expect_err("one base unit above the share");
            assert!(error.contains("AboveShareLimit"), "{price}: {error}");
            d.principal = principal;
            c.draw(&d).expect("a Draw of the whole share");
            let l = c.loan().unwrap();
            assert_eq!((l.principal, l.fee), (principal, fee));
            assert_eq!(c.usdc(&c.player_usdc()), principal);
            let pool = c.usdc(&pool_token());
            let sale = c.sale_by_player(price);
            c.settle(&sale).expect("the Player's Settle");
            assert_eq!(c.usdc(&pool_token()) - pool, principal + fee, "{price}");
            assert_eq!(c.usdc(&c.player_usdc()) - principal, remainder, "{price}");
            assert!(c.loan().is_none());
            assert_eq!(config(c.world()).outstanding_principal, 0);
        }
    }

    fn the_player_settles_before_the_deadline_and_is_paid_directly<C>() {
        let mut c = C::drawn();
        let player = c.player().pubkey();
        let (pool_before, player_before) = (c.usdc(&pool_token()), c.usdc(&c.player_usdc()));
        let sale = c.sale_by_player(FLOOR);
        let logs = c.settle(&sale).unwrap();

        assert_eq!(c.usdc(&pool_token()), pool_before + DEBT);
        assert_eq!(
            c.usdc(&c.player_usdc()),
            player_before + FLOOR - DEBT,
            "the rest goes to the account the Player passed"
        );
        assert_eq!(c.claim_balance(), 0, "the Claim account is not used");
        assert!(c.holds_card(&c.destination()), "the Card is at the Quote's destination");
        assert!(is_closed(&c, &c.receipt()), "the receipt account is closed");
        assert!(c.loan().is_none());
        assert_eq!(config(c.world()).outstanding_principal, 0);

        let e = event(&logs, "Settled");
        assert_eq!(u64_at(&e, 0), 1, "loan number");
        assert_eq!(&e[8..40], c.card().as_ref());
        assert_eq!(&e[40..72], player.as_ref());
        assert_eq!(&e[72..104], player.as_ref(), "the caller");
        assert_eq!(u64_at(&e, 104), FLOOR, "price");
        assert_eq!(u64_at(&e, 112), DEBT, "to the Pool");
        assert_eq!(u64_at(&e, 120), FLOOR - DEBT, "to the Player's side");
        assert_eq!(u64_at(&e, 128), 0, "prior balance");
        assert_eq!(e[136], 0, "not paid to the Claim account");
    }

    fn the_player_settles_at_exactly_the_debt_and_not_below_it<C>() {
        let mut c = C::drawn();
        let sale = c.sale_by_player(DEBT - 1);
        settle_refused(&mut c, &sale, "PriceBelowDebt");
        let sale = c.sale_by_player(DEBT);
        let player_before = c.usdc(&c.player_usdc());
        c.settle(&sale).unwrap();
        assert_eq!(c.usdc(&c.player_usdc()), player_before);
        assert!(c.loan().is_none());
    }

    fn a_stranger_cannot_settle_before_the_deadline<C>() {
        let mut c = C::drawn();
        let sale = c.sale_by_stranger_now(PRICE_BIG);
        settle_refused(&mut c, &sale, "OnlyPlayerBeforeDeadline");
        let at = deadline(&c) - 1;
        c.set_time(at);
        let sale = c.sale_by_stranger_now(PRICE_BIG);
        settle_refused(&mut c, &sale, "OnlyPlayerBeforeDeadline");
    }

    fn after_the_deadline_a_stranger_settles_at_or_above_the_floor_and_the_surplus_is_credited_to_the_claim_account<C>() {
        for (price, ok) in [(FLOOR - 1, false), (FLOOR, true), (PRICE_BIG, true)] {
            let mut c = C::drawn();
            let player = c.player().pubkey();
            let sale = c.sale_by_stranger(price);
            if !ok {
                settle_refused(&mut c, &sale, "PriceBelowFloor");
                continue;
            }
            let (pool_before, usdc_before) = (c.usdc(&pool_token()), c.usdc(&c.player_usdc()));
            let (loan_rent, player_before) = (c.lamports(&loan_address(&c.card())), c.lamports(&player));
            let logs = c.settle(&sale).unwrap();
            assert_eq!(c.usdc(&pool_token()), pool_before + DEBT, "{price}: the Pool is repaid first");
            assert_eq!(c.claim_balance(), price - DEBT, "{price}: credited to the Claim account");
            assert_eq!(
                c.usdc(&c.player_usdc()),
                usdc_before,
                "{price}: the Player's own account is not touched"
            );
            assert!(c.holds_card(&c.destination()), "{price}");
            assert_eq!(
                c.lamports(&player),
                player_before + loan_rent,
                "{price}: the Player is credited the Loan's rent only"
            );
            let e = event(&logs, "Settled");
            assert_eq!(&e[72..104], sale.caller.pubkey().as_ref(), "the caller");
            assert_eq!(u64_at(&e, 120), price - DEBT);
            assert_eq!(e[136], 1, "paid to the Claim account");
        }
    }

    fn a_stranger_settles_whatever_the_player_does_to_their_own_accounts<C>() {
        for what in ["owner reassigned", "closed", "frozen", "emptied of its mint"] {
            let mut c = C::drawn();
            let usdc = c.player_usdc();
            let h = &mut c.world_mut().h;
            match what {
                "owner reassigned" => h.set_token_owner(&usdc, &Pubkey::new_unique()),
                "closed" => h.close_token(&usdc),
                "frozen" => h.freeze_token(&usdc),
                _ => h.patch(&usdc, |d| d[0..32].copy_from_slice(&[7; 32])),
            }
            let sale = c.sale_by_stranger(FLOOR);
            c.settle(&sale).unwrap_or_else(|e| panic!("{what}: {e}"));
            assert_eq!(c.claim_balance(), FLOOR - DEBT, "{what}");
            assert!(c.holds_card(&c.destination()), "{what}");
        }
    }

    fn a_stranger_who_passes_the_players_own_account_still_pays_the_claim_account<C>() {
        let mut c = C::drawn();
        let usdc = c.player_usdc();
        c.world_mut().h.freeze_token(&usdc);
        let player_before = c.usdc(&usdc);
        let mut sale = c.sale_by_stranger(FLOOR);
        sale.player_destination = Some(Some(usdc));
        c.settle(&sale)
            .expect("the Player's account is ignored on a stranger's Settle");
        assert_eq!(c.claim_balance(), FLOOR - DEBT);
        assert_eq!(c.usdc(&usdc), player_before);
    }

    fn a_zero_surplus_never_touches_the_claim_account<C>() {
        let mut c = C::drawn();
        let claim = claim_token_address(&c.player().pubkey());
        c.world_mut().h.freeze_token(&claim);
        let recovery = c.loan().unwrap().recovery_at;
        c.set_time(recovery);
        let sale = c.sale_by_stranger_now(DEBT);
        c.settle(&sale).unwrap();
        assert_eq!(c.usdc(&claim), 0);
        assert!(c.loan().is_none());
    }

    fn the_recovery_interval_lets_anyone_settle_at_any_price_that_covers_the_debt<C>() {
        let mut c = C::drawn();
        let l = c.loan().unwrap();
        assert_eq!(l.recovery_at, l.window_end - 3_600);
        c.set_time(l.recovery_at - 1);
        let sale = c.sale_by_stranger_now(DEBT);
        settle_refused(&mut c, &sale, "PriceBelowFloor");

        c.set_time(l.recovery_at);
        let mut sale = c.sale_by_stranger_now(DEBT - 1);
        sale.quote_id = 101;
        settle_refused(&mut c, &sale, "PriceBelowDebt");
        let mut sale = c.sale_by_stranger_now(DEBT);
        sale.quote_id = 102;
        c.settle(&sale).unwrap();
        assert!(c.loan().is_none());
        assert_eq!(c.claim_balance(), 0);
    }

    fn a_quote_that_collector_crypt_still_honours_settles_after_the_window_end<C>() {
        let mut c = C::drawn();
        let at = c.loan().unwrap().window_end + 100;
        c.set_time(at);
        let sale = c.sale_by_stranger_now(DEBT + 5);
        c.settle(&sale).unwrap();
        assert_eq!(c.claim_balance(), 5);
    }

    fn the_player_settles_into_the_account_they_pass_and_only_a_good_one<C>() {
        for what in ["wrong owner", "wrong mint", "the Custody's own account", "not a token account"] {
            let mut c = C::drawn();
            let player = c.player().pubkey();
            let destination = match what {
                "wrong owner" => {
                    let t = token_of(&Pubkey::new_unique());
                    set_token_account(&mut c.world_mut().h.svm, &t, &pk(USDC_MINT), &Pubkey::new_unique(), 0);
                    t
                }
                "wrong mint" => {
                    let t = Pubkey::new_unique();
                    set_token_account(&mut c.world_mut().h.svm, &t, &Pubkey::new_unique(), &player, 0);
                    t
                }
                "the Custody's own account" => c.receipt(),
                _ => Pubkey::new_unique(),
            };
            let mut sale = c.sale_by_player(FLOOR);
            sale.player_destination = Some(Some(destination));
            settle_refused(&mut c, &sale, "WrongPlayerDestination");
        }
        let mut c = C::drawn();
        let mut sale = c.sale_by_player(FLOOR);
        sale.player_destination = Some(None);
        settle_refused(&mut c, &sale, "PlayerDestinationMissing");

        let mut c = C::drawn();
        let elsewhere = token_of(&Pubkey::new_unique());
        let player = c.player().pubkey();
        set_token_account(&mut c.world_mut().h.svm, &elsewhere, &pk(USDC_MINT), &player, 3);
        let mut sale = c.sale_by_player(FLOOR);
        sale.player_destination = Some(Some(elsewhere));
        c.settle(&sale).unwrap();
        assert_eq!(c.usdc(&elsewhere), 3 + FLOOR - DEBT);
    }

    fn a_quote_for_another_card_is_refused<C>() {
        let mut c = C::drawn();
        let mut sale = c.sale_by_player(FLOOR);
        sale.signed_asset = Some(Pubkey::new_unique());
        let before = snapshot(&c);
        c.settle(&sale).expect_err("a Quote signed for another Card");
        assert_eq!(snapshot(&c), before);
        assert!(c.holds_card(&c.custody()));
    }

    fn a_refused_buyback_changes_nothing_and_reclaim_still_works<C>() {
        // The Ed25519 check passes for a price one unit higher; `cc_buyback` refuses after the Card's move and the close
        // already ran inside this instruction.
        let mut c = C::drawn();
        let mut sale = c.sale_by_player(FLOOR);
        sale.signed_price = Some(FLOOR + 1);
        let before = snapshot(&c);
        c.settle(&sale).expect_err("a Quote signed for another price");
        assert_eq!(snapshot(&c), before, "nothing changed");
        assert!(c.holds_card(&c.custody()));
        reclaim_paying(&mut c, 1).expect("the Player can still Reclaim");
        assert!(c.holds_card(&c.player().pubkey()));
    }

    fn a_loan_that_was_never_drawn_cannot_be_settled<C>() {
        let mut c = C::deposited();
        let sale = c.sale_by_player(FLOOR);
        let error = c.settle(&sale).expect_err("not drawn");
        assert!(error.contains("LoanNotDrawn"), "{error}");
        assert!(c.holds_card(&c.custody()));
    }

    fn a_settle_for_another_loan_number_is_refused_before_anything_moves<C>() {
        let mut c = C::drawn();
        let mut sale = c.sale_by_player(FLOOR);
        sale.loan_number = Some(2);
        settle_refused(&mut c, &sale, "LoanNumberMismatch");
    }

    fn a_settle_is_not_blocked_by_a_pause<C>() {
        let mut c = C::drawn();
        c.pause();
        let sale = c.sale_by_player(FLOOR);
        c.settle(&sale).unwrap();
        assert!(c.loan().is_none());
    }

    /// What each USDC account a Settle touches may be, and whether Settle must still succeed. A frozen or non-empty
    /// account is an ordinary state of USDC; an account with another owner cannot exist at an associated address on
    /// chain, so those rows only show that the program fails closed.
    fn what_an_adversary_can_put_in_each_account_a_settle_touches<C>() {
        let mut wrong = vec![];
        for account in ["receipt", "claim", "pool", "player destination"] {
            for (state, refusal) in [
                ("exists and empty", None),
                ("holds a balance", None),
                (
                    "has another owner",
                    Some(match account {
                        // The associated token program refuses it while the receipt account is made idempotently.
                        "receipt" => "Associated token account owner does not match address derivation",
                        "claim" => "WrongClaimToken",
                        "pool" => "WrongPoolToken",
                        _ => "WrongPlayerDestination",
                    }),
                ),
                ("frozen", Some(FROZEN)),
            ] {
                let label = format!("{account} {state}");
                let mut c = C::drawn();
                let token = match account {
                    "receipt" => put_receipt(&mut c, 0),
                    "claim" => claim_token_address(&c.player().pubkey()),
                    "pool" => pool_token(),
                    _ => c.player_usdc(),
                };
                let h = &mut c.world_mut().h;
                match state {
                    "holds a balance" => {
                        let amount = h.token_balance(&token) + 7;
                        h.set_token_amount(&token, amount);
                    }
                    "has another owner" => h.set_token_owner(&token, &Pubkey::new_unique()),
                    "frozen" => h.freeze_token(&token),
                    _ => {}
                }
                let sale = if account == "player destination" {
                    c.sale_by_player(FLOOR)
                } else {
                    c.sale_by_stranger(FLOOR)
                };
                let result = c.settle(&sale);
                match (refusal, result) {
                    (None, Ok(_)) => {}
                    (Some(reason), Err(error)) if error.contains(reason) => {
                        assert!(c.loan().is_some_and(|l| l.state == LoanState::Drawn), "{label}");
                        assert!(c.holds_card(&c.custody()), "{label}");
                    }
                    (_, result) => wrong.push(format!(
                        "{label}: expected {refusal:?}, got {}",
                        result.err().map_or("success".into(), |e| e.lines().filter(|l| l.contains("failed") || l.contains("Error") || l.starts_with("Program log: ")).collect::<Vec<_>>().join(" | "))
                    )),
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    /// Anyone sends one base unit of USDC to the Custody's receipt account. The sale pays exactly the price, and the
    /// account used to be closed with the unit still in it, which SPL Token refuses.
    fn one_unit_of_usdc_in_the_receipt_account_does_not_block_a_settle<C>() {
        for by_player in [false, true] {
            let mut c = C::drawn();
            let (griefer, griefer_token) = stranger(c.world_mut(), 1);
            let (custody, receipt) = (c.custody(), c.receipt());
            c.world_mut()
                .h
                .send(
                    &griefer,
                    &[],
                    &[
                        create_usdc_account(&griefer.pubkey(), &custody),
                        spl_transfer(&griefer_token, &receipt, &griefer.pubkey(), 1),
                    ],
                )
                .expect("the ATA program and SPL Token let anyone do this");
            assert_eq!(c.usdc(&receipt), 1);

            let sale = if by_player {
                c.sale_by_player(FLOOR)
            } else {
                c.sale_by_stranger(FLOOR)
            };
            let (pool_before, player_before) = (c.usdc(&pool_token()), c.usdc(&c.player_usdc()));
            let logs = c.settle(&sale).expect("the stray unit does not block the Settle");
            assert_eq!(c.usdc(&pool_token()), pool_before + DEBT);
            let credited = if by_player {
                c.usdc(&c.player_usdc()) - player_before
            } else {
                c.claim_balance()
            };
            assert_eq!(credited, FLOOR - DEBT + 1, "the stray unit goes to the Player's side");
            assert!(c.loan().is_none());
            assert!(c.holds_card(&c.destination()));
            let e = event(&logs, "Settled");
            assert_eq!(u64_at(&e, 120), FLOOR - DEBT + 1);
            assert_eq!(u64_at(&e, 128), 1, "the prior balance is accounted for");
        }
    }

    /// The Player hands their USDC account to another key with SPL Token's `SetAuthority`, which made the Settle Bot's
    /// account creation fail. The Bot never touches that account; the Player claims later.
    fn a_player_who_reassigns_their_usdc_account_cannot_block_the_settle_bot_and_claims_later<C>() {
        let mut c = C::drawn();
        let player = c.player();
        let usdc = c.player_usdc();
        c.world_mut()
            .h
            .send(&player, &[], &[set_account_owner(&usdc, &player.pubkey(), &Pubkey::new_unique())])
            .expect("classic SPL Token lets a holder reassign an associated account");
        let sale = c.sale_by_stranger(FLOOR);
        c.settle(&sale).expect("the Bot settles");
        assert_eq!(c.claim_balance(), FLOOR - DEBT);

        let destination = token_of(&Pubkey::new_unique());
        set_token_account(&mut c.world_mut().h.svm, &destination, &pk(USDC_MINT), &player.pubkey(), 0);
        c.world_mut()
            .h
            .send(&player, &[], &[claim_ix(&player.pubkey(), &destination)])
            .unwrap();
        assert_eq!(c.usdc(&destination), FLOOR - DEBT);
    }

    fn an_executable_player_is_credited_only_the_loans_rent_at_a_strangers_settle<C>() {
        for receipt_exists in [false, true] {
            let mut c = C::drawn();
            let player = c.player().pubkey();
            if receipt_exists {
                put_receipt(&mut c, 0);
            }
            let sale = c.sale_by_stranger(FLOOR);
            make_executable(&mut c, &player);
            assert!(c.world().h.svm.get_account(&player).unwrap().executable);
            let (before, loan_rent) = (c.lamports(&player), c.lamports(&loan_address(&c.card())));
            c.settle(&sale)
                .expect("an executable Player does not stop a stranger's Settle");
            assert!(c.loan().is_none());
            assert_eq!(
                c.lamports(&player),
                before + loan_rent,
                "receipt {receipt_exists}: the executable Player's balance rose by exactly the Loan's rent"
            );
        }
    }

    /// A stranger's Settle still works once a forfeiture is allowed, as long as nobody has forfeited. If it lands
    /// first, a later forfeit finds no Loan and the Card stays with Collector Crypt's destination.
    fn a_stranger_settles_after_the_forfeiture_opened_and_a_later_forfeit_finds_no_loan<C>() {
        let mut c = C::drawn();
        let at = c.opening() + 2 * DAY;
        c.set_time(at);
        let sale = c.sale_by_stranger_now(FLOOR);
        c.settle(&sale).expect("Settle works once a forfeiture would be allowed");
        assert!(c.loan().is_none());
        assert_eq!(c.claim_balance(), FLOOR - DEBT);

        let caller = c.funded(5_000_000_000);
        let error = c.forfeit(&caller, 1).expect_err("forfeit after Settle");
        assert!(error.contains("AccountNotInitialized"), "{error}");
        assert!(c.holds_card(&c.destination()));
    }

    /// Once a forfeiture is allowed and nobody has forfeited, the Player can still Settle with a fresh Quote.
    fn the_player_settles_after_the_forfeiture_opened_while_nobody_has_forfeited<C>() {
        let mut c = C::drawn();
        let at = c.opening() + 2 * DAY;
        c.set_time(at);
        let sale = c.sale_by_player(FLOOR);
        let pool = c.usdc(&pool_token());
        c.settle(&sale).expect("Settle works once a forfeiture would be allowed");
        assert_eq!(c.usdc(&pool_token()), pool + DEBT);
        assert!(c.loan().is_none());
        assert!(c.holds_card(&c.destination()));
    }

    /// Reclaim and a valid Settle are both refused by name once a forfeiture has landed: the Loan no longer exists.
    fn after_a_forfeiture_neither_reclaim_nor_a_valid_settle_works<C>() {
        let mut c = C::drawn();
        let at = c.opening();
        c.set_time(at);
        let caller = c.funded(5_000_000_000);
        c.forfeit(&caller, 1).unwrap();

        let sale = c.sale_by_player(FLOOR);
        let error = c.settle(&sale).expect_err("Settle on a forfeited Loan");
        assert!(error.contains("AccountNotInitialized"), "{error}");
        let error = reclaim_paying(&mut c, 1).expect_err("Reclaim on a forfeited Loan");
        assert!(error.contains("AccountNotInitialized"), "{error}");
        assert!(c.holds_card(&c.world().treasury.pubkey()));
    }

    /// A version 1 Loan cannot be forfeited, so a Settle after the time a forfeiture would have opened still works, for
    /// its Player and for a stranger, and pays the Player the rest.
    fn a_version_1_loan_is_settled_by_its_player_or_after_the_time_its_forfeiture_would_have_opened<C>() {
        let mut c = C::drawn();
        c.patch_loan(VERSION_AT, 1);
        let sale = c.sale_by_player(FLOOR);
        c.settle(&sale).expect("a version 1 Loan settles");
        assert!(c.loan().is_none());

        for by_player in [true, false] {
            let mut c = C::drawn();
            c.patch_loan(VERSION_AT, 1);
            let at = c.opening() + 2 * DAY;
            c.set_time(at);
            let sale = if by_player {
                c.sale_by_player(FLOOR)
            } else {
                c.sale_by_stranger_now(FLOOR)
            };
            let player_before = c.usdc(&c.player_usdc());
            c.settle(&sale)
                .unwrap_or_else(|e| panic!("version 1 Settle (by player: {by_player}): {e}"));
            assert!(c.loan().is_none());
            if by_player {
                assert_eq!(c.usdc(&c.player_usdc()), player_before + FLOOR - DEBT);
            } else {
                assert_eq!(c.claim_balance(), FLOOR - DEBT);
            }
        }
    }

    /// Loans of version 1 and version 3 keep Reclaim and Settle. Which versions are supported is one list in
    /// `state.rs`, checked over every `u8` by its unit test; this test shows the two exits work on both listed versions.
    fn loans_of_version_1_and_3_keep_reclaim_and_settle<C>() {
        for version in [1u8, 3] {
            let mut c = C::drawn();
            c.patch_loan(VERSION_AT, version);
            reclaim_paying(&mut c, 1)
                .unwrap_or_else(|e| panic!("Reclaim of a version {version} Loan: {e}"));

            let mut c = C::drawn();
            c.patch_loan(VERSION_AT, version);
            let sale = c.sale_by_player(FLOOR);
            c.settle(&sale)
                .unwrap_or_else(|e| panic!("Settle of a version {version} Loan: {e}"));
        }
    }

    /// Found by a mutation check: removing the version check from Settle used to break no test.
    fn a_loan_with_an_unknown_version_cannot_be_settled<C>() {
        for version in [0u8, 2, 4, 255] {
            let mut c = C::drawn();
            c.patch_loan(VERSION_AT, version);
            let sale = c.sale_by_player(FLOOR);
            settle_refused(&mut c, &sale, "UnknownLoanVersion");
        }
    }

    /// Settle reads the Config too, so it fails on a Config nobody has migrated and changes nothing.
    fn a_settle_fails_on_a_config_that_has_not_been_migrated<C>() {
        let mut c = C::drawn();
        let mut account = c.world().h.svm.get_account(&config_address()).unwrap();
        account.data.truncate(257);
        account.data[8] = 1;
        let sale = c.sale_by_stranger(FLOOR);
        c.world_mut().h.svm.set_account(config_address(), account).unwrap();
        let before = snapshot(&c);
        let error = c.settle(&sale).expect_err("old layout");
        assert!(error.contains("AccountDidNotDeserialize"), "{error}");
        assert_eq!(snapshot(&c), before);
    }

    fn order_settle_checks_the_loan_number_before_the_loans_version<C>() {
        let mut c = C::drawn();
        c.patch_loan(VERSION_AT, 9);
        let mut sale = c.sale_by_player(FLOOR);
        sale.loan_number = Some(2);
        let error = c.settle(&sale).expect_err("two faults");
        only_the_first_error(&error, "LoanNumberMismatch", "UnknownLoanVersion");
    }

    fn order_settle_checks_the_loans_version_before_its_state<C>() {
        let mut c = C::deposited();
        c.patch_loan(VERSION_AT, 9);
        let sale = c.sale_by_player(FLOOR);
        let error = c.settle(&sale).expect_err("two faults");
        only_the_first_error(&error, "UnknownLoanVersion", "LoanNotDrawn");
    }

    /// Each account the payout runs through must be the one derived from the Loan, the Config or the program ids; a
    /// substitute is refused by name and nothing moves.
    fn payout_accounts_that_are_not_derived_from_the_loan_are_refused<C>() {
        for (what, reason) in [
            ("receipt", "WrongCustodyToken"),
            ("pool", "WrongPoolToken"),
            ("claim", "WrongClaimToken"),
            ("usdc mint", "WrongMint"),
            ("policy", "PolicyAddressMismatch"),
            ("cc_buyback", "WrongCcProgram"),
            ("memo program", "WrongMemoProgram"),
            ("instructions sysvar", "NotInstructionsSysvar"),
            ("destination owner", "WrongDestination"),
        ] {
            let mut c = C::drawn();
            let player = c.player().pubkey();
            let stranger_usdc = token_of(&Pubkey::new_unique());
            let (key, owner) = match what {
                "receipt" => (c.receipt(), c.custody()),
                "pool" => (pool_token(), pool_authority()),
                "claim" => (claim_token_address(&player), claim_authority_address(&player)),
                "usdc mint" => (pk(USDC_MINT), Pubkey::default()),
                "policy" => (pk(POLICY), Pubkey::default()),
                "cc_buyback" => (pk(CC_PROGRAM), Pubkey::default()),
                "memo program" => (pk(MEMO_PROGRAM), Pubkey::default()),
                "instructions sysvar" => (pk(SYSVAR_INSTRUCTIONS), Pubkey::default()),
                _ => (c.destination(), Pubkey::default()),
            };
            let replacement = if owner != Pubkey::default() {
                set_token_account(&mut c.world_mut().h.svm, &stranger_usdc, &pk(USDC_MINT), &owner, 0);
                stranger_usdc
            } else if what == "usdc mint" {
                let mint = c.world().h.svm.get_account(&pk(USDC_MINT)).unwrap();
                let elsewhere = Pubkey::new_unique();
                c.world_mut().h.svm.set_account(elsewhere, mint).unwrap();
                elsewhere
            } else {
                Pubkey::new_unique()
            };
            let sale = c.sale_by_player(FLOOR);
            let mut ixs = c.settle_ixs(&sale);
            replace_account(ixs.last_mut().unwrap(), &key, replacement);
            let before = snapshot(&c);
            let result = c.send_settle(&sale, &ixs);
            refused_and_unchanged(&c, &before, result, reason);
            assert!(c.holds_card(&c.custody()), "{what}");
        }
    }

    /// `cc_buyback` is replaced by a double that returns success but pays the wrong amount. Settle measures the
    /// receipt account itself and fails, so the whole transaction reverts.
    fn a_cc_buyback_that_pays_the_wrong_amount_is_caught_by_settle_after_its_cpi_succeeded<C>() {
        for prefix in ["short:", "long:", "none:", "debit:"] {
            for by_player in [true, false] {
                let mut c = C::drawn();
                c.world_mut().h.use_stub_cc();
                let mut sale = if by_player {
                    c.sale_by_player(FLOOR)
                } else {
                    c.sale_by_stranger(FLOOR)
                };
                sale.memo_prefix = prefix.to_string();
                let before = snapshot(&c);
                let result = c.settle(&sale);
                if let Err(error) = &result {
                    assert!(
                        error.contains(&format!("Program {CC_PROGRAM} success")),
                        "{prefix}: the CPI itself succeeded\n{error}"
                    );
                }
                refused_and_unchanged(&c, &before, result, "PayoutMismatch");
                assert!(c.holds_card(&c.custody()), "{prefix}: the Card stays");
            }
        }
    }

    fn the_same_double_paying_exactly_settles<C>() {
        let mut c = C::drawn();
        c.world_mut().h.use_stub_cc();
        let mut sale = c.sale_by_player(FLOOR);
        sale.memo_prefix = "exact:".to_string();
        c.settle(&sale).expect("the control case works");
        assert!(c.loan().is_none());
    }

    /// The Pool's account at its own address, but naming another owner, is refused by name.
    fn a_pool_account_at_the_right_address_but_owned_by_someone_else_is_refused<C>() {
        let mut c = C::drawn();
        c.world_mut().h.set_token_owner(&pool_token(), &Pubkey::new_unique());
        let sale = c.sale_by_player(FLOOR);
        settle_refused(&mut c, &sale, "WrongPoolToken");
    }

    /// A stranger who offers its own USDC account in the Claim account's place is refused, and nothing reaches it.
    fn a_stranger_cannot_send_the_players_share_to_an_account_that_is_not_the_claim_account<C>() {
        let mut c = C::drawn();
        let sale = c.sale_by_stranger(FLOOR);
        let own = token_of(&sale.caller.pubkey());
        set_token_account(&mut c.world_mut().h.svm, &own, &pk(USDC_MINT), &sale.caller.pubkey(), 0);
        let mut ixs = c.settle_ixs(&sale);
        let claim = claim_token_address(&c.player().pubkey());
        replace_account(ixs.last_mut().unwrap(), &claim, own);
        let before = snapshot(&c);
        let result = c.send_settle(&sale, &ixs);
        refused_and_unchanged(&c, &before, result, "WrongClaimToken");
        assert_eq!(c.usdc(&own), 0);
    }

    fn order_settle_checks_the_price_before_the_destination<C>() {
        let mut c = C::drawn();
        let sale = c.sale_by_player(DEBT - 1);
        let mut ixs = c.settle_ixs(&sale);
        let destination = c.destination();
        replace_account(ixs.last_mut().unwrap(), &destination, Pubkey::new_unique());
        let error = c.send_settle(&sale, &ixs).expect_err("two faults");
        only_the_first_error(&error, "PriceBelowDebt", "WrongDestination");
    }

    fn order_settle_checks_the_deadline_before_the_floor<C>() {
        let mut c = C::drawn();
        let sale = c.sale_by_stranger_now(FLOOR - 1);
        let error = c.settle(&sale).expect_err("two faults");
        only_the_first_error(&error, "OnlyPlayerBeforeDeadline", "PriceBelowFloor");
    }

    /// Each standard's Settle refuses a Loan of another standard, by the Player and by a stranger; the Card stays in
    /// the Custody and the Loan stays Drawn. The same Loan settles once its standard is its own again.
    fn a_loan_of_another_standard_is_not_settled<C>() {
        for standard in other_standards::<C>() {
            for by_player in [true, false] {
                let mut c = C::drawn();
                let sale = if by_player {
                    c.sale_by_player(FLOOR)
                } else {
                    c.sale_by_stranger(FLOOR)
                };
                c.patch_loan(STANDARD_AT, standard);
                settle_refused(&mut c, &sale, "WrongCardStandard");
                c.patch_loan(STANDARD_AT, C::STANDARD);
                c.settle(&sale).expect("the Loan settles through its own standard");
            }
        }
    }
}

fn create_usdc_account(payer: &Pubkey, wallet: &Pubkey) -> Instruction {
    Instruction {
        program_id: anchor_spl::associated_token::ID,
        accounts: vec![
            AccountMeta::new(*payer, true),
            AccountMeta::new(token_of(wallet), false),
            AccountMeta::new_readonly(*wallet, false),
            AccountMeta::new_readonly(pk(USDC_MINT), false),
            AccountMeta::new_readonly(solana_sdk::system_program::id(), false),
            AccountMeta::new_readonly(anchor_spl::token::ID, false),
        ],
        data: vec![1],
    }
}

fn spl_transfer(from: &Pubkey, to: &Pubkey, authority: &Pubkey, amount: u64) -> Instruction {
    let mut data = vec![3];
    data.extend_from_slice(&amount.to_le_bytes());
    Instruction {
        program_id: anchor_spl::token::ID,
        accounts: vec![
            AccountMeta::new(*from, false),
            AccountMeta::new(*to, false),
            AccountMeta::new_readonly(*authority, true),
        ],
        data,
    }
}

fn set_account_owner(account: &Pubkey, current: &Pubkey, new_owner: &Pubkey) -> Instruction {
    let mut data = vec![6, 2, 1];
    data.extend_from_slice(new_owner.as_ref());
    Instruction {
        program_id: anchor_spl::token::ID,
        accounts: vec![
            AccountMeta::new(*account, false),
            AccountMeta::new_readonly(*current, true),
        ],
        data,
    }
}
