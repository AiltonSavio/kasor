mod common;

use card_margin::quote::QuoteArgs;
use card_margin::state::{Limits, LoanState};
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

type Prepare = fn(&mut Setup, &Pubkey);
type Tweak = Box<dyn Fn(&mut solana_sdk::instruction::Instruction)>;

const FLOOR: u64 = 50 * USDC;
const PRICE_BIG: u64 = 60 * USDC;

struct Sale {
    caller: Keypair,
    card: Pubkey,
    price: u64,
    quote_id: u64,
    expires_at: i64,
    memo_prefix: String,
    signed_asset: Option<Pubkey>,
    loan_number: Option<u64>,
    destination: Option<Option<Pubkey>>,
    tweak: Option<Tweak>,
}

impl Sale {
    fn by(caller: &Keypair, s: &Setup, price: u64) -> Self {
        Sale {
            caller: Keypair::from_bytes(&caller.to_bytes()).unwrap(),
            card: s.card,
            price,
            quote_id: 100,
            expires_at: s
                .w
                .h
                .svm
                .get_sysvar::<solana_sdk::clock::Clock>()
                .unix_timestamp
                + 600,
            memo_prefix: String::new(),
            signed_asset: None,
            loan_number: None,
            destination: None,
            tweak: None,
        }
    }

    fn by_player(s: &Setup, price: u64) -> Self {
        Sale::by(&s.player, s, price)
    }

    fn by_stranger(s: &mut Setup, price: u64) -> Self {
        let stranger = Keypair::new();
        s.w.h.fund(&stranger.pubkey(), 1_000_000_000);
        Sale::by(&stranger, s, price)
    }
}

fn quote_for(sale: &Sale) -> QuoteArgs {
    QuoteArgs {
        price: sale.price,
        expires_at: sale.expires_at,
        quote_id: sale.quote_id,
        destination_owner: pk(DESTINATION_OWNER),
        memo: format!("{}settle-{}:buyback", sale.memo_prefix, sale.quote_id),
    }
}

fn settle(s: &mut Setup, sale: &Sale) -> Result<Vec<String>, String> {
    let quote = quote_for(sale);
    let custody = custody_address(&sale.card);
    let digest = quote_digest_for(
        &pk(CC_PROGRAM),
        &pk(USDC_MINT),
        &custody,
        &sale.signed_asset.unwrap_or(sale.card),
        &quote.destination_owner,
        quote.price,
        quote.expires_at,
        quote.quote_id,
        &quote.memo,
    );
    let signature: [u8; 64] =
        s.w.h
            .quote_signer
            .sign_message(&digest)
            .as_ref()
            .try_into()
            .unwrap();
    let verify = Ed25519Spec::standard(s.w.h.quote_signer.pubkey(), signature, digest.to_vec())
        .instruction();
    let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
    let by_player = sale.caller.pubkey() == s.player.pubkey();
    let player_destination = sale.destination.unwrap_or(if by_player {
        Some(s.player_token)
    } else {
        None
    });
    let loan_number = sale
        .loan_number
        .unwrap_or_else(|| loan(&s.w, &sale.card).map_or(1, |l| l.loan_number));
    let mut ix = settle_ix(
        &SettleAccounts {
            caller: sale.caller.pubkey(),
            player: s.player.pubkey(),
            card: sale.card,
            collection: s.collection,
            destination: pk(DESTINATION_OWNER),
            quote_marker: marker,
            player_destination,
        },
        loan_number,
        quote,
    );
    if let Some(tweak) = &sale.tweak {
        tweak(&mut ix);
    }
    s.w.h
        .send_logs(&sale.caller, &[], &[compute_budget_ix(400_000), verify, ix])
}

fn token_of(owner: &Pubkey) -> Pubkey {
    anchor_spl::associated_token::get_associated_token_address(owner, &pk(USDC_MINT))
}

fn account_index(name: &str) -> usize {
    let names = [
        "caller",
        "config",
        "loan",
        "player",
        "custody",
        "card",
        "collection",
        "custody_token",
        "pool_token",
        "player_destination",
        "claim_token",
        "usdc_mint",
        "cc_policy",
        "destination_owner",
        "treasury_token",
        "quote_marker",
        "rent_vault",
        "instructions",
        "memo_program",
        "cc_program",
        "core_program",
        "token_program",
        "associated_token_program",
        "system_program",
    ];
    names.iter().position(|n| *n == name).unwrap()
}

fn claim_balance(s: &Setup) -> u64 {
    s.w.h
        .token_balance_or_zero(&claim_token_address(&s.player.pubkey()))
}

fn snapshot(s: &Setup, card: &Pubkey) -> (Vec<u8>, u64, u64, u64, Pubkey, bool) {
    (
        config_bytes(&s.w),
        s.w.h.token_balance(&pool_token()),
        claim_balance(s),
        s.w.h.token_balance_or_zero(&s.player_token),
        s.w.h.card_owner_of(card),
        loan(&s.w, card).is_some_and(|l| l.state == LoanState::Drawn),
    )
}

fn unchanged_after(s: &mut Setup, sale: &Sale, reason: &str) {
    let before = snapshot(s, &sale.card);
    let error = settle(s, sale).expect_err(reason);
    assert!(error.contains(reason), "expected {reason}, got\n{error}");
    assert_eq!(snapshot(s, &sale.card), before, "{reason}: state unchanged");
    assert_eq!(s.w.h.card_owner_of(&sale.card), custody_address(&sale.card));
    assert!(
        s.w.h
            .svm
            .get_account(&custody_token_address(&sale.card))
            .is_none_or(|a| a.data.is_empty()),
        "{reason}: no receipt account was left behind"
    );
}

fn deadline(s: &Setup) -> i64 {
    loan(&s.w, &s.card).unwrap().deadline
}

fn event(logs: &[String], name: &str) -> Vec<u8> {
    event_data(logs, name).unwrap_or_else(|| panic!("a {name} event"))
}

fn u64_at(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}

#[test]
fn maximum_draw_settles_the_signed_price_including_the_rounded_fee() {
    // All amounts are USDC base units. 105 bps is the largest fee the Config takes at a 95% share. At 21 the share
    // rounds down; at 20 and at 2 the fee rounds up to the entire remainder.
    for (price, principal, fee_bps, fee, remainder) in [
        (50 * USDC, 47_500_000, 0, 0, 2_500_000),
        (50 * USDC, 47_500_000, 100, 475_000, 2_025_000),
        (50 * USDC, 47_500_000, 105, 498_750, 2_001_250),
        (21, 19, 100, 1, 1),
        (20, 19, 105, 1, 0),
        (2, 1, 105, 1, 0),
    ] {
        let mut s = setup();
        let limits = Limits {
            max_draw_bps: 9_500,
            fee_bps,
            min_draw: 1,
            ..default_limits()
        };
        let ix = update_config_ix(&s.w.admin.pubkey(), s.w.attestor, limits);
        s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
        let mut a = Attempt::valid(&s).priced(price);
        a.principal = principal + 1;
        refused(
            run(&mut s, &a),
            "AboveShareLimit",
            "one base unit above the share",
        );
        a.principal = principal;
        a.max_fee = Some(fee);
        run(&mut s, &a).unwrap();
        let l = loan(&s.w, &s.card).unwrap();
        assert_eq!((l.principal, l.fee), (principal, fee));
        assert_eq!(s.w.h.token_balance(&s.player_token), principal);
        let pool = s.w.h.token_balance(&pool_token());
        let sale = Sale::by_player(&s, price);
        settle(&mut s, &sale).unwrap();
        assert_eq!(s.w.h.token_balance(&pool_token()) - pool, principal + fee);
        assert_eq!(s.w.h.token_balance(&s.player_token) - principal, remainder);
        assert!(loan(&s.w, &s.card).is_none());
        assert_eq!(config(&s.w).outstanding_principal, 0);
    }
}

#[test]
fn the_player_settles_before_the_deadline_and_is_paid_directly() {
    let mut s = drawn();
    let (pool_before, player_before) = (
        s.w.h.token_balance(&pool_token()),
        s.w.h.token_balance(&s.player_token),
    );
    let sale = Sale::by_player(&s, FLOOR);
    let logs = settle(&mut s, &sale).unwrap();

    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before + DEBT);
    assert_eq!(
        s.w.h.token_balance(&s.player_token),
        player_before + FLOOR - DEBT,
        "the rest goes to the account the Player passed"
    );
    assert_eq!(claim_balance(&s), 0, "the Claim account is not used");
    assert_eq!(s.w.h.card_owner(), pk(DESTINATION_OWNER));
    assert!(s
        .w
        .h
        .svm
        .get_account(&custody_token_address(&s.card))
        .is_none_or(|a| a.data.is_empty()));
    assert!(loan(&s.w, &s.card).is_none());
    assert_eq!(config(&s.w).outstanding_principal, 0);

    let e = event(&logs, "Settled");
    assert_eq!(u64_at(&e, 0), 1, "loan number");
    assert_eq!(&e[8..40], s.card.as_ref());
    assert_eq!(&e[40..72], s.player.pubkey().as_ref());
    assert_eq!(&e[72..104], s.player.pubkey().as_ref(), "the caller");
    assert_eq!(u64_at(&e, 104), FLOOR, "price");
    assert_eq!(u64_at(&e, 112), DEBT, "to the Pool");
    assert_eq!(u64_at(&e, 120), FLOOR - DEBT, "to the Player's side");
    assert_eq!(u64_at(&e, 128), 0, "prior balance");
    assert_eq!(e[136], 0, "not paid to the Claim account");
}

#[test]
fn the_player_settles_at_exactly_the_debt_and_not_below_it() {
    let mut s = drawn();
    let sale = Sale::by_player(&s, DEBT - 1);
    unchanged_after(&mut s, &sale, "PriceBelowDebt");
    let sale = Sale::by_player(&s, DEBT);
    let player_before = s.w.h.token_balance(&s.player_token);
    settle(&mut s, &sale).unwrap();
    assert_eq!(s.w.h.token_balance(&s.player_token), player_before);
}

#[test]
fn a_stranger_cannot_settle_before_the_deadline() {
    let mut s = drawn();
    let sale = Sale::by_stranger(&mut s, PRICE_BIG);
    unchanged_after(&mut s, &sale, "OnlyPlayerBeforeDeadline");
    s.w.h.set_time(deadline(&s) - 1);
    let mut sale = Sale::by_stranger(&mut s, PRICE_BIG);
    sale.quote_id = 101;
    unchanged_after(&mut s, &sale, "OnlyPlayerBeforeDeadline");
}

#[test]
fn after_the_deadline_a_stranger_settles_at_or_above_the_floor_and_the_surplus_is_credited_to_the_claim_account(
) {
    for (price, ok) in [(FLOOR - 1, false), (FLOOR, true), (PRICE_BIG, true)] {
        let mut s = drawn();
        s.w.h.set_time(deadline(&s));
        let sale = Sale::by_stranger(&mut s, price);
        if !ok {
            unchanged_after(&mut s, &sale, "PriceBelowFloor");
            continue;
        }
        let player_before = s.w.h.token_balance(&s.player_token);
        let caller_before =
            s.w.h
                .svm
                .get_account(&sale.caller.pubkey())
                .unwrap()
                .lamports;
        let logs = settle(&mut s, &sale).unwrap();
        assert_eq!(
            claim_balance(&s),
            price - DEBT,
            "credited to the Claim account"
        );
        assert_eq!(
            s.w.h.token_balance(&s.player_token),
            player_before,
            "the Player's own account is not touched"
        );
        assert_eq!(s.w.h.card_owner(), pk(DESTINATION_OWNER));
        let caller_after =
            s.w.h
                .svm
                .get_account(&sale.caller.pubkey())
                .unwrap()
                .lamports;
        assert_eq!(
            caller_before - caller_after,
            10_000,
            "two signature fees; the receipt account's rent comes back"
        );
        let e = event(&logs, "Settled");
        assert_eq!(u64_at(&e, 120), price - DEBT);
        assert_eq!(e[136], 1, "paid to the Claim account");
    }
}

#[test]
fn two_loans_settle_independently_and_their_surpluses_add_up_in_one_claim_account() {
    let mut s = drawn();
    let second = open_second_loan(&mut s);
    assert_eq!(config(&s.w).outstanding_principal, 60 * USDC);
    let last = loan(&s.w, &second).unwrap().deadline.max(deadline(&s));
    s.w.h.set_time(last);

    let sale = Sale::by_stranger(&mut s, FLOOR);
    settle(&mut s, &sale).unwrap();
    assert_eq!(config(&s.w).outstanding_principal, 30 * USDC);
    assert!(loan(&s.w, &second).is_some());
    assert_eq!(s.w.h.card_owner_of(&second), custody_address(&second));
    assert_eq!(claim_balance(&s), FLOOR - DEBT);

    let mut sale = Sale::by_stranger(&mut s, FLOOR);
    sale.card = second;
    sale.quote_id = 101;
    settle(&mut s, &sale).unwrap();
    assert_eq!(config(&s.w).outstanding_principal, 0);
    assert!(loan(&s.w, &second).is_none());
    assert_eq!(claim_balance(&s), 2 * (FLOOR - DEBT));
}

#[test]
fn a_stranger_settles_whatever_the_player_does_to_their_own_accounts() {
    type Damage = (&'static str, fn(&mut Setup));
    let damages: [Damage; 4] = [
        ("owner reassigned", |s| {
            let other = Keypair::new();
            s.w.h.set_token_owner(&s.player_token, &other.pubkey());
        }),
        ("closed", |s| s.w.h.close_token(&s.player_token)),
        ("frozen", |s| s.w.h.freeze_token(&s.player_token)),
        ("emptied of its mint", |s| {
            s.w.h
                .patch(&s.player_token, |d| d[0..32].copy_from_slice(&[7; 32]));
        }),
    ];
    for (what, damage) in damages {
        let mut s = drawn();
        damage(&mut s);
        s.w.h.set_time(deadline(&s));
        let sale = Sale::by_stranger(&mut s, FLOOR);
        settle(&mut s, &sale).unwrap_or_else(|e| panic!("{what}: {e}"));
        assert_eq!(claim_balance(&s), FLOOR - DEBT, "{what}");
        assert_eq!(s.w.h.card_owner(), pk(DESTINATION_OWNER), "{what}");
    }
}

#[test]
fn a_zero_surplus_never_touches_the_claim_account() {
    let mut s = drawn();
    let claim = claim_token_address(&s.player.pubkey());
    s.w.h.freeze_token(&claim);
    let recovery = loan(&s.w, &s.card).unwrap().recovery_at;
    s.w.h.set_time(recovery);
    let sale = Sale::by_stranger(&mut s, DEBT);
    settle(&mut s, &sale).unwrap();
    assert_eq!(s.w.h.token_balance(&claim), 0);
    assert!(loan(&s.w, &s.card).is_none());
}

#[test]
fn the_recovery_interval_lets_anyone_settle_at_any_price_that_covers_the_debt() {
    let recovery_of = |s: &Setup| loan(&s.w, &s.card).unwrap().recovery_at;
    let window_end = |s: &Setup| loan(&s.w, &s.card).unwrap().window_end;
    {
        let s = drawn();
        assert_eq!(recovery_of(&s), window_end(&s) - 3_600);
    }
    let mut s = drawn();
    s.w.h.set_time(recovery_of(&s) - 1);
    let sale = Sale::by_stranger(&mut s, DEBT);
    unchanged_after(&mut s, &sale, "PriceBelowFloor");

    s.w.h.set_time(recovery_of(&s));
    let mut sale = Sale::by_stranger(&mut s, DEBT - 1);
    sale.quote_id = 101;
    unchanged_after(&mut s, &sale, "PriceBelowDebt");
    let mut sale = Sale::by_stranger(&mut s, DEBT);
    sale.quote_id = 102;
    settle(&mut s, &sale).unwrap();
    assert!(loan(&s.w, &s.card).is_none());
    assert_eq!(claim_balance(&s), 0);
}

#[test]
fn a_quote_that_collector_crypt_still_honours_settles_after_the_window_end() {
    let mut s = drawn();
    s.w.h
        .set_time(loan(&s.w, &s.card).unwrap().window_end + 100);
    let sale = Sale::by_stranger(&mut s, DEBT + 5);
    settle(&mut s, &sale).unwrap();
    assert_eq!(claim_balance(&s), 5);
}

#[test]
fn the_player_settles_into_the_account_they_pass_and_only_a_good_one() {
    let stranger = Keypair::new();
    let other_mint_token = Pubkey::new_unique();
    let cases: Vec<(&str, Pubkey, Option<Prepare>)> = vec![
        (
            "wrong owner",
            token_of(&stranger.pubkey()),
            Some(|s, t| {
                set_token_account(&mut s.w.h.svm, t, &pk(USDC_MINT), &Pubkey::new_unique(), 0)
            }),
        ),
        (
            "wrong mint",
            other_mint_token,
            Some(|s, t| {
                set_token_account(
                    &mut s.w.h.svm,
                    t,
                    &Pubkey::new_unique(),
                    &s.player.pubkey(),
                    0,
                )
            }),
        ),
        (
            "the Custody's own account",
            custody_token_address(&pk(CARD)),
            None,
        ),
        ("not a token account", Pubkey::new_unique(), None),
    ];
    for (what, destination, setup) in cases {
        let mut s = drawn();
        if let Some(setup) = setup {
            setup(&mut s, &destination);
        }
        let mut sale = Sale::by_player(&s, FLOOR);
        sale.destination = Some(Some(destination));
        unchanged_after(&mut s, &sale, "WrongPlayerDestination");
        let _ = what;
    }
    let mut s = drawn();
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.destination = Some(None);
    unchanged_after(&mut s, &sale, "PlayerDestinationMissing");

    let mut s = drawn();
    let elsewhere = token_of(&Pubkey::new_unique());
    set_token_account(
        &mut s.w.h.svm,
        &elsewhere,
        &pk(USDC_MINT),
        &s.player.pubkey(),
        3,
    );
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.destination = Some(Some(elsewhere));
    settle(&mut s, &sale).unwrap();
    assert_eq!(s.w.h.token_balance(&elsewhere), 3 + FLOOR - DEBT);
}

#[test]
fn payout_accounts_that_are_not_derived_from_the_loan_are_refused() {
    let stranger = Keypair::new();
    let stranger_token = token_of(&stranger.pubkey());
    let cases: Vec<(&str, &str, Pubkey)> = vec![
        ("custody_token", "WrongCustodyToken", stranger_token),
        ("pool_token", "WrongPoolToken", stranger_token),
        ("claim_token", "WrongClaimToken", stranger_token),
        ("usdc_mint", "WrongMint", Pubkey::new_unique()),
        ("cc_policy", "PolicyAddressMismatch", Pubkey::new_unique()),
        ("cc_program", "WrongCcProgram", Pubkey::new_unique()),
        ("core_program", "WrongCoreProgram", Pubkey::new_unique()),
        ("memo_program", "WrongMemoProgram", Pubkey::new_unique()),
        (
            "instructions",
            "NotInstructionsSysvar",
            Pubkey::new_unique(),
        ),
        (
            "destination_owner",
            "WrongDestination",
            Pubkey::new_unique(),
        ),
        ("token_program", "InvalidProgramId", Pubkey::new_unique()),
    ];
    for (account, reason, replacement) in cases {
        let mut s = drawn();
        set_token_account(
            &mut s.w.h.svm,
            &stranger_token,
            &pk(USDC_MINT),
            &stranger.pubkey(),
            0,
        );
        let mut sale = Sale::by_player(&s, FLOOR);
        if account == "usdc_mint" {
            let mint = s.w.h.svm.get_account(&pk(USDC_MINT)).unwrap();
            s.w.h.svm.set_account(replacement, mint).unwrap();
        }
        let index = account_index(account);
        sale.tweak = Some(Box::new(move |ix| ix.accounts[index].pubkey = replacement));
        unchanged_after(&mut s, &sale, reason);
    }
}

#[test]
fn a_substituted_treasury_is_refused_by_cc_buyback() {
    let mut s = drawn();
    let fake = Pubkey::new_unique();
    let mut treasury = s.w.h.svm.get_account(&pk(LANE_TREASURY)).unwrap();
    treasury.data[32..64].copy_from_slice(s.player.pubkey().as_ref());
    s.w.h.svm.set_account(fake, treasury).unwrap();
    let mut sale = Sale::by_player(&s, FLOOR);
    let index = account_index("treasury_token");
    sale.tweak = Some(Box::new(move |ix| ix.accounts[index].pubkey = fake));
    unchanged_after(&mut s, &sale, "WrongTreasury");
}

#[test]
fn when_cc_buyback_refuses_to_pay_nothing_changes_and_reclaim_still_works() {
    let mut s = drawn();
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.expires_at = NOW - 1;
    unchanged_after(&mut s, &sale, "QuoteExpired");

    let treasury = s.w.h.svm.get_account(&pk(LANE_TREASURY)).unwrap();
    s.w.h.set_token_amount(&pk(LANE_TREASURY), 0);
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.quote_id = 101;
    unchanged_after(&mut s, &sale, "InsufficientFloat");
    s.w.h.svm.set_account(pk(LANE_TREASURY), treasury).unwrap();

    s.w.h.set_token_amount(&s.player_token, DEBT);
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
    s.w.h.send(&player, &[], &[ix]).unwrap();
    assert_eq!(s.w.h.card_owner(), s.player.pubkey());
}

#[test]
fn a_quote_for_another_card_is_refused() {
    let mut s = drawn();
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.signed_asset = Some(Pubkey::new_unique());
    let error = settle(&mut s, &sale).expect_err("quote for another Card");
    assert!(
        error.contains("Error Code") || error.contains("custom program error"),
        "{error}"
    );
    assert_eq!(loan(&s.w, &s.card).unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.card_owner(), s.custody);
}

#[test]
fn a_loan_that_was_never_drawn_cannot_be_settled() {
    let mut s = setup();
    let sale = Sale::by_player(&s, FLOOR);
    let error = settle(&mut s, &sale).expect_err("not drawn");
    assert!(error.contains("LoanNotDrawn"), "{error}");
}

#[test]
fn a_settle_for_another_loan_number_is_refused_before_anything_moves() {
    let mut s = drawn();
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.loan_number = Some(2);
    unchanged_after(&mut s, &sale, "LoanNumberMismatch");
}

#[test]
fn a_settle_is_not_blocked_by_a_pause() {
    let mut s = drawn();
    let ix = set_paused_ix(&s.w.admin.pubkey(), true);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let sale = Sale::by_player(&s, FLOOR);
    settle(&mut s, &sale).unwrap();
}

/// Only the fixed SPL Token program ever receives the Pool authority's signature, and `cc_buyback` and Core never
/// receive that authority at all: it is in no account list of a Settle.
#[test]
fn the_pool_authority_is_in_no_account_list_of_a_settle() {
    let mut s = drawn();
    let sale = Sale::by_player(&s, FLOOR);
    let logs = settle(&mut s, &sale).unwrap();
    let pool_authority = pool_authority();
    assert!(!logs.iter().any(|l| l.contains(&pool_authority.to_string())));
    let ix = settle_ix(
        &SettleAccounts {
            caller: s.player.pubkey(),
            player: s.player.pubkey(),
            card: s.card,
            collection: s.collection,
            destination: pk(DESTINATION_OWNER),
            quote_marker: Pubkey::new_unique(),
            player_destination: Some(s.player_token),
        },
        1,
        quote_args(FLOOR),
    );
    assert!(ix.accounts.iter().all(|m| m.pubkey != pool_authority));
}

/// What each account a Settle touches may be, and whether Settle must still succeed. A frozen or non-empty
/// account is an ordinary state of USDC; an account with another owner cannot exist at an associated address on
/// chain, so those rows only show that the program fails closed.
#[test]
fn what_an_adversary_can_put_in_each_account_a_settle_touches() {
    struct Case {
        account: &'static str,
        state: &'static str,
        works: bool,
    }
    let cases = [
        Case {
            account: "custody_token",
            state: "exists and empty",
            works: true,
        },
        Case {
            account: "custody_token",
            state: "holds a balance",
            works: true,
        },
        Case {
            account: "custody_token",
            state: "has another owner",
            works: false,
        },
        Case {
            account: "custody_token",
            state: "frozen",
            works: false,
        },
        Case {
            account: "claim_token",
            state: "exists and empty",
            works: true,
        },
        Case {
            account: "claim_token",
            state: "holds a balance",
            works: true,
        },
        Case {
            account: "claim_token",
            state: "has another owner",
            works: false,
        },
        Case {
            account: "claim_token",
            state: "frozen",
            works: false,
        },
        Case {
            account: "pool_token",
            state: "exists and empty",
            works: true,
        },
        Case {
            account: "pool_token",
            state: "holds a balance",
            works: true,
        },
        Case {
            account: "pool_token",
            state: "has another owner",
            works: false,
        },
        Case {
            account: "pool_token",
            state: "frozen",
            works: false,
        },
        Case {
            account: "player_destination",
            state: "exists and empty",
            works: true,
        },
        Case {
            account: "player_destination",
            state: "holds a balance",
            works: true,
        },
        Case {
            account: "player_destination",
            state: "has another owner",
            works: false,
        },
        Case {
            account: "player_destination",
            state: "frozen",
            works: false,
        },
    ];
    for case in cases {
        let mut s = drawn();
        let token = match case.account {
            "custody_token" => custody_token_address(&s.card),
            "claim_token" => claim_token_address(&s.player.pubkey()),
            "pool_token" => pool_token(),
            _ => s.player_token,
        };
        if case.account == "custody_token" {
            let custody = custody_address(&s.card);
            set_token_account(&mut s.w.h.svm, &token, &pk(USDC_MINT), &custody, 0);
        }
        match case.state {
            "holds a balance" => {
                let amount = s.w.h.token_balance(&token) + 7;
                s.w.h.set_token_amount(&token, amount);
            }
            "has another owner" => s.w.h.set_token_owner(&token, &Pubkey::new_unique()),
            "frozen" => s.w.h.freeze_token(&token),
            _ => {}
        }
        let by_player = case.account == "player_destination";
        let sale = if by_player {
            Sale::by_player(&s, FLOOR)
        } else {
            s.w.h.set_time(deadline(&s));
            Sale::by_stranger(&mut s, FLOOR)
        };
        let result = settle(&mut s, &sale);
        let label = format!("{} {}", case.account, case.state);
        assert_eq!(result.is_ok(), case.works, "{label}: {result:?}");
        if !case.works {
            assert_eq!(
                loan(&s.w, &s.card).unwrap().state,
                LoanState::Drawn,
                "{label}"
            );
            assert_eq!(s.w.h.card_owner(), s.custody, "{label}");
        }
    }
}

fn create_usdc_account(payer: &Pubkey, wallet: &Pubkey) -> solana_sdk::instruction::Instruction {
    use solana_sdk::instruction::AccountMeta;
    solana_sdk::instruction::Instruction {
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

fn spl_transfer(
    from: &Pubkey,
    to: &Pubkey,
    authority: &Pubkey,
    amount: u64,
) -> solana_sdk::instruction::Instruction {
    use solana_sdk::instruction::AccountMeta;
    let mut data = vec![3];
    data.extend_from_slice(&amount.to_le_bytes());
    solana_sdk::instruction::Instruction {
        program_id: anchor_spl::token::ID,
        accounts: vec![
            AccountMeta::new(*from, false),
            AccountMeta::new(*to, false),
            AccountMeta::new_readonly(*authority, true),
        ],
        data,
    }
}

/// Anyone sends one base unit of USDC to the Custody's account. The sale pays
/// exactly the price and the account used to be closed with the unit still in it, which SPL Token refuses.
#[test]
fn one_unit_of_usdc_in_the_custody_account_does_not_block_a_settle() {
    for by_player in [false, true] {
        let mut s = drawn();
        let (griefer, griefer_token) = stranger(&mut s.w, 1);
        let custody = custody_address(&s.card);
        s.w.h
            .send(
                &griefer,
                &[],
                &[
                    create_usdc_account(&griefer.pubkey(), &custody),
                    spl_transfer(
                        &griefer_token,
                        &custody_token_address(&s.card),
                        &griefer.pubkey(),
                        1,
                    ),
                ],
            )
            .expect("the ATA program and SPL Token let anyone do this");
        assert_eq!(s.w.h.token_balance(&custody_token_address(&s.card)), 1);

        s.w.h.set_time(deadline(&s));
        let sale = if by_player {
            Sale::by_player(&s, FLOOR)
        } else {
            Sale::by_stranger(&mut s, FLOOR)
        };
        let (pool_before, player_before) = (
            s.w.h.token_balance(&pool_token()),
            s.w.h.token_balance(&s.player_token),
        );
        let logs = settle(&mut s, &sale).expect("the stray unit no longer blocks the Settle");
        assert_eq!(s.w.h.token_balance(&pool_token()), pool_before + DEBT);
        let credited = if by_player {
            s.w.h.token_balance(&s.player_token) - player_before
        } else {
            claim_balance(&s)
        };
        assert_eq!(
            credited,
            FLOOR - DEBT + 1,
            "the stray unit goes to the Player's side"
        );
        assert!(loan(&s.w, &s.card).is_none());
        assert_eq!(s.w.h.card_owner(), pk(DESTINATION_OWNER));
        let e = event(&logs, "Settled");
        assert_eq!(u64_at(&e, 120), FLOOR - DEBT + 1);
        assert_eq!(u64_at(&e, 128), 1, "the prior balance is accounted for");
    }
}

fn set_account_owner(
    account: &Pubkey,
    current: &Pubkey,
    new_owner: &Pubkey,
) -> solana_sdk::instruction::Instruction {
    use solana_sdk::instruction::AccountMeta;
    let mut data = vec![6, 2, 1];
    data.extend_from_slice(new_owner.as_ref());
    solana_sdk::instruction::Instruction {
        program_id: anchor_spl::token::ID,
        accounts: vec![
            AccountMeta::new(*account, false),
            AccountMeta::new_readonly(*current, true),
        ],
        data,
    }
}

/// The Player hands their USDC account to another key with SPL Token's
/// `SetAuthority`, which made the Settle Bot's account creation fail. The Bot now never touches that account.
#[test]
fn a_player_who_reassigns_their_usdc_account_cannot_block_the_settle_bot_and_claims_later() {
    let mut s = drawn();
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    let other = Keypair::new();
    s.w.h
        .send(
            &player,
            &[],
            &[set_account_owner(
                &s.player_token,
                &player.pubkey(),
                &other.pubkey(),
            )],
        )
        .expect("classic SPL Token lets a holder reassign an associated account");
    s.w.h.set_time(deadline(&s));
    let sale = Sale::by_stranger(&mut s, FLOOR);
    settle(&mut s, &sale).expect("the Bot settles");
    assert_eq!(claim_balance(&s), FLOOR - DEBT);

    let destination = token_of(&Pubkey::new_unique());
    set_token_account(
        &mut s.w.h.svm,
        &destination,
        &pk(USDC_MINT),
        &player.pubkey(),
        0,
    );
    s.w.h
        .send(&player, &[], &[claim_ix(&player.pubkey(), &destination)])
        .unwrap();
    assert_eq!(s.w.h.token_balance(&destination), FLOOR - DEBT);
}

fn stub_snapshot(s: &Setup) -> (Vec<u8>, u64, u64, Pubkey, bool, bool) {
    (
        config_bytes(&s.w),
        s.w.h.token_balance(&pool_token()),
        claim_balance(s),
        s.w.h.card_owner_of(&s.card),
        loan(&s.w, &s.card).is_some_and(|l| l.state == LoanState::Drawn),
        s.w.h
            .svm
            .get_account(&custody_token_address(&s.card))
            .is_some_and(|a| !a.data.is_empty()),
    )
}

/// `cc_buyback` is replaced by a double that returns success but pays the wrong amount. `settle` measures the
/// Custody's account itself and fails, so the whole transaction reverts.
#[test]
fn a_cc_buyback_that_pays_the_wrong_amount_is_caught_by_settle_after_its_cpi_succeeded() {
    for prefix in ["short:", "long:", "none:", "debit:"] {
        for by_player in [true, false] {
            let mut s = drawn();
            s.w.h.use_stub_cc();
            s.w.h.set_time(deadline(&s));
            let mut sale = if by_player {
                Sale::by_player(&s, FLOOR)
            } else {
                Sale::by_stranger(&mut s, FLOOR)
            };
            sale.memo_prefix = prefix.to_string();
            let before = stub_snapshot(&s);
            let error = settle(&mut s, &sale).expect_err(prefix);
            assert!(
                error.contains(&format!("Program {CC_PROGRAM} success")),
                "{prefix}: the CPI itself succeeded\n{error}"
            );
            assert!(
                error.contains("PayoutMismatch"),
                "{prefix}: settle raised PayoutMismatch\n{error}"
            );
            assert_eq!(stub_snapshot(&s), before, "{prefix}: nothing changed");
            assert!(loan(&s.w, &s.card).is_some(), "{prefix}: the Loan is open");
        }
    }
}

#[test]
fn the_same_double_paying_exactly_settles() {
    let mut s = drawn();
    s.w.h.use_stub_cc();
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.memo_prefix = "exact:".to_string();
    settle(&mut s, &sale).expect("the control case works");
    assert!(loan(&s.w, &s.card).is_none());
}

/// A stranger who passes the Player's own USDC account, here frozen, as `player_destination` still
/// pays the Claim account. The program never reads what a stranger passes there.
#[test]
fn a_stranger_who_passes_the_players_own_account_still_pays_the_claim_account() {
    let mut s = drawn();
    s.w.h.freeze_token(&s.player_token);
    let player_before = s.w.h.token_balance(&s.player_token);
    s.w.h.set_time(deadline(&s));
    let mut sale = Sale::by_stranger(&mut s, FLOOR);
    sale.destination = Some(Some(s.player_token));
    settle(&mut s, &sale).expect("the Player's account is ignored on a stranger's Settle");
    assert_eq!(claim_balance(&s), FLOOR - DEBT);
    assert_eq!(s.w.h.token_balance(&s.player_token), player_before);
}

/// A stranger's Settle still works once a forfeiture is allowed, as long as nobody has forfeited. If it lands first, a
/// later forfeit finds no Loan and the Card stays with Collector Crypt's destination.
#[test]
fn a_stranger_settles_after_the_forfeiture_opened_and_a_later_forfeit_finds_no_loan() {
    let mut s = drawn();
    let l = loan(&s.w, &s.card).unwrap();
    let start = l.window_end.max(l.drawn_at + 259_200) + 604_800;
    s.w.h.set_time(start + 172_800);
    let sale = Sale::by_stranger(&mut s, FLOOR);
    settle(&mut s, &sale).expect("Settle works once a forfeiture would be allowed");
    assert!(loan(&s.w, &s.card).is_none());
    assert_eq!(claim_balance(&s), FLOOR - DEBT);

    let treasury = Pubkey::new_unique();
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let ix = forfeit_ix(
        &caller.pubkey(),
        &s.player.pubkey(),
        &s.card,
        &s.collection,
        &treasury,
        1,
    );
    let error =
        s.w.h
            .send(&caller, &[], &[ix])
            .expect_err("forfeit after Settle");
    assert!(error.contains("AccountNotInitialized"), "{error}");
    assert_eq!(s.w.h.card_owner(), pk(DESTINATION_OWNER));
}

/// A version 1 Loan keeps Settle as well as Reclaim.
#[test]
fn a_version_1_loan_can_still_be_settled_by_its_player() {
    let mut s = drawn();
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 1);
    let sale = Sale::by_player(&s, FLOOR);
    settle(&mut s, &sale).expect("a version 1 Loan settles");
    assert!(loan(&s.w, &s.card).is_none());
}

/// A version 1 Loan cannot be forfeited, so a Settle after the second a forfeiture would have opened still works, for its Player and
/// for a stranger, and pays the Player the rest.
#[test]
fn a_version_1_loan_is_settled_after_the_time_its_sale_would_have_opened() {
    for by_player in [true, false] {
        let mut s = drawn();
        s.w.h.patch(&loan_address(&s.card), |d| d[8] = 1);
        let l = loan(&s.w, &s.card).unwrap();
        let start = l.window_end.max(l.drawn_at + 259_200) + 604_800;
        s.w.h.set_time(start + 172_800);
        let sale = if by_player {
            Sale::by_player(&s, FLOOR)
        } else {
            Sale::by_stranger(&mut s, FLOOR)
        };
        let player_before = s.w.h.token_balance(&s.player_token);
        settle(&mut s, &sale)
            .unwrap_or_else(|e| panic!("version 1 Settle (by player: {by_player}): {e}"));
        assert!(loan(&s.w, &s.card).is_none());
        if by_player {
            assert_eq!(
                s.w.h.token_balance(&s.player_token),
                player_before + FLOOR - DEBT
            );
        } else {
            assert_eq!(claim_balance(&s), FLOOR - DEBT);
        }
    }
}

/// Loans of version 1 and version 3 keep Reclaim and Settle. Which versions are supported is one list in `state.rs`,
/// checked over every `u8` by its unit test; this test shows the two exits work on both listed versions.
#[test]
fn loans_of_version_1_and_3_keep_reclaim_and_settle() {
    for version in [1u8, 3] {
        let mut s = drawn();
        s.w.h.patch(&loan_address(&s.card), |d| d[8] = version);
        s.w.h.set_token_amount(&s.player_token, DEBT);
        let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
        let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
        s.w.h
            .send(&player, &[], &[ix])
            .unwrap_or_else(|e| panic!("Reclaim of a version {version} Loan: {e}"));

        let mut s = drawn();
        s.w.h.patch(&loan_address(&s.card), |d| d[8] = version);
        let sale = Sale::by_player(&s, FLOOR);
        settle(&mut s, &sale).unwrap_or_else(|e| panic!("Settle of a version {version} Loan: {e}"));
    }
}

/// Reclaim and a valid Settle are both refused by name once a forfeiture has landed: the Loan no longer exists.
#[test]
fn after_a_forfeiture_neither_reclaim_nor_a_valid_settle_works() {
    let mut s = drawn();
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

    let sale = Sale::by_player(&s, FLOOR);
    let error = settle(&mut s, &sale).expect_err("Settle on a forfeited Loan");
    assert!(error.contains("AccountNotInitialized"), "{error}");
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
    let error =
        s.w.h
            .send(&player, &[], &[ix])
            .expect_err("Reclaim on a forfeited Loan");
    assert!(error.contains("AccountNotInitialized"), "{error}");
    assert_eq!(s.w.h.card_owner(), treasury);
}

/// Once a forfeiture is allowed and nobody has forfeited, the Player can still Settle with a fresh Quote.
#[test]
fn the_player_settles_after_the_forfeiture_opened_while_nobody_has_forfeited() {
    let mut s = drawn();
    let l = loan(&s.w, &s.card).unwrap();
    s.w.h
        .set_time(l.window_end.max(l.drawn_at + 259_200) + 604_800 + 172_800);
    let sale = Sale::by_player(&s, FLOOR);
    let pool = s.w.h.token_balance(&pool_token());
    settle(&mut s, &sale).expect("Settle works once a forfeiture would be allowed");
    assert_eq!(s.w.h.token_balance(&pool_token()), pool + DEBT);
    assert!(loan(&s.w, &s.card).is_none());
    assert_eq!(s.w.h.card_owner(), pk(DESTINATION_OWNER));
}

/// Found by a mutation check: removing the version check from Settle used to break no test.
#[test]
fn a_loan_with_an_unknown_version_cannot_be_settled() {
    for version in [0u8, 2, 4, 255] {
        let mut s = drawn();
        s.w.h.patch(&loan_address(&s.card), |d| d[8] = version);
        let sale = Sale::by_player(&s, FLOOR);
        unchanged_after(&mut s, &sale, "UnknownLoanVersion");
    }
}

/// An executable Player account does not stop a stranger's Settle either (see the forfeiture test of the same kind).
#[test]
fn a_stranger_settles_after_the_deadline_when_the_players_account_has_become_executable() {
    let mut s = drawn();
    let key = s.player.pubkey();
    let mut account = s.w.h.svm.get_account(&key).unwrap();
    account.executable = true;
    account.owner = solana_sdk::bpf_loader_upgradeable::id();
    account.data = [vec![2, 0, 0, 0], program_data_address().to_bytes().to_vec()].concat();
    s.w.h.svm.set_account(key, account).unwrap();
    s.w.h.set_time(deadline(&s));
    let sale = Sale::by_stranger(&mut s, FLOOR);
    let flags = s.w.h.svm.get_account(&key).unwrap();
    assert!(
        flags.executable,
        "the Player's account is executable just before the Settle"
    );
    assert_eq!(flags.owner, solana_sdk::bpf_loader_upgradeable::id());
    let loan_rent =
        s.w.h
            .svm
            .get_account(&loan_address(&s.card))
            .unwrap()
            .lamports;
    let caller = sale.caller.pubkey();
    let (player_before, caller_before) = (
        flags.lamports,
        s.w.h.svm.get_account(&caller).unwrap().lamports,
    );
    settle(&mut s, &sale).unwrap();
    assert!(loan(&s.w, &s.card).is_none());
    assert_eq!(
        s.w.h.svm.get_account(&key).unwrap().lamports,
        player_before + loan_rent,
        "the executable Player's balance rose by exactly the Loan's rent"
    );
    let caller_after = s.w.h.svm.get_account(&caller).unwrap().lamports;
    assert_eq!(
        caller_after,
        caller_before - 10_000,
        "the caller paid two signatures' fees and received no receipt rent"
    );
}

/// Settle reads the Config too, so it fails on a Config nobody has migrated and changes nothing.
#[test]
fn a_settle_fails_on_a_config_that_has_not_been_migrated() {
    let mut s = drawn();
    s.w.h.set_time(deadline(&s));
    let mut account = s.w.h.svm.get_account(&config_address()).unwrap();
    account.data.truncate(257);
    account.data[8] = 1;
    s.w.h.svm.set_account(config_address(), account).unwrap();
    let sale = Sale::by_stranger(&mut s, FLOOR);
    let before = snapshot(&s, &s.card);
    let error = settle(&mut s, &sale).expect_err("old layout");
    assert!(error.contains("AccountDidNotDeserialize"), "{error}");
    assert_eq!(snapshot(&s, &s.card), before);
}

/// Baseline for the refactor of ticket 34: the compute units of a Player's and of a stranger's Settle, printed.
#[test]
fn compute_units_of_a_settle() {
    let mut s = drawn_with_player(fixed_player());
    let sale = Sale::by_player(&s, FLOOR);
    let logs = settle(&mut s, &sale).unwrap();
    println!("CU settle by the Player: {}", program_cu(&logs));

    let mut s = drawn_with_player(fixed_player());
    s.w.h.set_time(deadline(&s));
    let sale = Sale::by_stranger(&mut s, FLOOR);
    let logs = settle(&mut s, &sale).unwrap();
    println!("CU settle by a stranger: {}", program_cu(&logs));
}

/// Characterisation (ticket 34, step 0): which error comes back when a request has two faults at once. These pin today's
/// order of checks so a refactor can be shown to keep it. `first` must appear and `second` must not.
fn only_the_first_error(error: &str, first: &str, second: &str) {
    assert!(error.contains(first), "expected {first}, got\n{error}");
    assert!(
        !error.contains(second),
        "{second} must come after {first}, got\n{error}"
    );
}

#[test]
fn order_settle_checks_the_loan_number_before_the_loans_version() {
    let mut s = drawn();
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 9);
    let mut sale = Sale::by_player(&s, FLOOR);
    sale.loan_number = Some(2);
    let error = settle(&mut s, &sale).expect_err("two faults");
    only_the_first_error(&error, "LoanNumberMismatch", "UnknownLoanVersion");
}

#[test]
fn order_settle_checks_the_loans_version_before_its_state() {
    let mut s = setup();
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 9);
    let sale = Sale::by_player(&s, FLOOR);
    let error = settle(&mut s, &sale).expect_err("two faults");
    only_the_first_error(&error, "UnknownLoanVersion", "LoanNotDrawn");
}

#[test]
fn order_settle_checks_the_deadline_before_the_floor() {
    let mut s = drawn();
    let sale = Sale::by_stranger(&mut s, FLOOR - 1);
    let error = settle(&mut s, &sale).expect_err("two faults");
    only_the_first_error(&error, "OnlyPlayerBeforeDeadline", "PriceBelowFloor");
}

#[test]
fn order_settle_checks_the_price_before_the_destination() {
    let mut s = drawn();
    let mut sale = Sale::by_player(&s, DEBT - 1);
    sale.tweak = Some(Box::new(|ix| {
        ix.accounts[account_index("destination_owner")].pubkey = Pubkey::new_unique();
    }));
    let error = settle(&mut s, &sale).expect_err("two faults");
    only_the_first_error(&error, "PriceBelowDebt", "WrongDestination");
}

/// Core Settle, by the Player and by a stranger, refuses a Loan of another standard; the Card stays in the Custody and
/// the Loan stays Drawn. The same Loan settles once its standard is Core again.
#[test]
fn a_loan_of_another_standard_is_not_settled_by_the_core_instruction() {
    for standard in [1u8, 2, 255] {
        for by_player in [true, false] {
            let mut s = drawn();
            let at = deadline(&s);
            s.w.h.set_time(at);
            s.w.h.patch(&loan_address(&s.card), |d| d[12] = standard);
            let sale = if by_player {
                Sale::by_player(&s, FLOOR)
            } else {
                Sale::by_stranger(&mut s, FLOOR)
            };
            let error = settle(&mut s, &sale).expect_err("another standard");
            assert!(error.contains("WrongCardStandard"), "{error}");
            assert_eq!(s.w.h.card_owner(), s.custody);
            assert_eq!(
                loan(&s.w, &s.card).unwrap().state,
                card_margin::state::LoanState::Drawn
            );
            s.w.h.patch(&loan_address(&s.card), |d| d[12] = 0);
            settle(&mut s, &sale).expect("a Core Loan settles");
        }
    }
}
