mod common;

use card_margin::quote::QuoteArgs;
use card_margin::state::LoanState;
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

type Tweak = Box<dyn Fn(&mut solana_sdk::instruction::Instruction)>;

const FLOOR: u64 = 50 * USDC;
const PRICE_BIG: u64 = 60 * USDC;

struct Sale {
    caller: Keypair,
    card: Pubkey,
    price: u64,
    quote_id: u64,
    expires_at: i64,
    signed_asset: Option<Pubkey>,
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
            signed_asset: None,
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
        memo: format!("settle-{}:buyback", sale.quote_id),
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
    let mut ix = settle_ix(
        &SettleAccounts {
            caller: sale.caller.pubkey(),
            player: s.player.pubkey(),
            card: sale.card,
            collection: s.collection,
            destination: pk(DESTINATION_OWNER),
            quote_marker: marker,
        },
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
        "player_token",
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

fn unchanged_after(s: &mut Setup, sale: &Sale, reason: &str) {
    let (config_before, pool_before) = (config_bytes(&s.w), s.w.h.token_balance(&pool_token()));
    let error = settle(s, sale).expect_err(reason);
    assert!(error.contains(reason), "expected {reason}, got\n{error}");
    assert_eq!(loan(&s.w, &sale.card).unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.card_owner_of(&sale.card), custody_address(&sale.card));
    assert_eq!(config_bytes(&s.w), config_before);
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before);
}

fn deadline(s: &Setup) -> i64 {
    loan(&s.w, &s.card).unwrap().deadline
}

#[test]
fn the_player_settles_before_the_deadline_and_everything_closes() {
    let mut s = drawn();
    let pool_before = s.w.h.token_balance(&pool_token());
    let player_before = s.w.h.token_balance(&s.player_token);
    let sale = Sale::by_player(&s, FLOOR);
    let logs = settle(&mut s, &sale).unwrap();

    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool_before + DEBT,
        "principal plus fee to the Pool"
    );
    assert_eq!(
        s.w.h.token_balance(&s.player_token),
        player_before + FLOOR - DEBT,
        "the rest to the Player"
    );
    assert_eq!(
        s.w.h.card_owner(),
        pk(DESTINATION_OWNER),
        "the Card is at the Quote's destination"
    );
    assert!(
        s.w.h
            .svm
            .get_account(&custody_token_address(&s.card))
            .is_none_or(|a| a.data.is_empty()),
        "receipt account closed"
    );
    assert!(loan(&s.w, &s.card).is_none(), "the Loan is closed");
    assert_eq!(config(&s.w).outstanding_principal, 0);

    let event = event_data(&logs, "Settled").expect("a Settled event");
    assert_eq!(u64::from_le_bytes(event[0..8].try_into().unwrap()), 1);
    assert_eq!(&event[8..40], s.card.as_ref());
    assert_eq!(&event[40..72], s.player.pubkey().as_ref());
    assert_eq!(&event[72..104], s.player.pubkey().as_ref(), "the caller");
    assert_eq!(
        u64::from_le_bytes(event[104..112].try_into().unwrap()),
        FLOOR,
        "price"
    );
    assert_eq!(
        u64::from_le_bytes(event[112..120].try_into().unwrap()),
        DEBT,
        "to the Pool"
    );
    assert_eq!(
        u64::from_le_bytes(event[120..128].try_into().unwrap()),
        FLOOR - DEBT,
        "to the Player"
    );
}

#[test]
fn the_player_settles_at_exactly_the_debt_and_not_below_it() {
    let mut s = drawn();
    let sale = Sale::by_player(&s, DEBT - 1);
    unchanged_after(&mut s, &sale, "PriceBelowDebt");
    let sale = Sale::by_player(&s, DEBT);
    let player_before = s.w.h.token_balance(&s.player_token);
    settle(&mut s, &sale).unwrap();
    assert_eq!(
        s.w.h.token_balance(&s.player_token),
        player_before,
        "nothing is left for the Player"
    );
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
fn after_the_deadline_a_stranger_settles_at_or_above_the_floor_and_the_player_gets_the_rest() {
    for (price, ok) in [(FLOOR - 1, false), (FLOOR, true), (PRICE_BIG, true)] {
        let mut s = drawn();
        s.w.h.set_time(deadline(&s));
        let sale = Sale::by_stranger(&mut s, price);
        if !ok {
            unchanged_after(&mut s, &sale, "PriceBelowFloor");
            continue;
        }
        let caller_before =
            s.w.h
                .svm
                .get_account(&sale.caller.pubkey())
                .unwrap()
                .lamports;
        let player_before = s.w.h.token_balance(&s.player_token);
        settle(&mut s, &sale).unwrap();
        assert_eq!(
            s.w.h.token_balance(&s.player_token),
            player_before + price - DEBT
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
            5_000 * 2,
            "the caller pays two signatures and gets the receipt account's rent back"
        );
    }
}

#[test]
fn two_loans_settle_independently() {
    let mut s = drawn();
    let second = open_second_loan(&mut s);
    assert_eq!(config(&s.w).outstanding_principal, 60 * USDC);
    let sale = Sale::by_player(&s, FLOOR);
    settle(&mut s, &sale).unwrap();
    assert_eq!(config(&s.w).outstanding_principal, 30 * USDC);
    assert!(loan(&s.w, &second).is_some());
    assert_eq!(s.w.h.card_owner_of(&second), custody_address(&second));

    let mut sale = Sale::by_player(&s, FLOOR);
    sale.card = second;
    sale.quote_id = 101;
    settle(&mut s, &sale).unwrap();
    assert_eq!(config(&s.w).outstanding_principal, 0);
    assert!(loan(&s.w, &second).is_none());
}

#[test]
fn a_missing_player_account_is_created_by_the_caller() {
    let mut s = drawn();
    s.w.h
        .svm
        .set_account(s.player_token, solana_sdk::account::Account::default())
        .unwrap();
    s.w.h.set_time(deadline(&s));
    let sale = Sale::by_stranger(&mut s, FLOOR);
    let caller_before =
        s.w.h
            .svm
            .get_account(&sale.caller.pubkey())
            .unwrap()
            .lamports;
    settle(&mut s, &sale).unwrap();
    let account = s.w.h.svm.get_account(&s.player_token).unwrap();
    assert_eq!(
        &account.data[32..64],
        s.player.pubkey().as_ref(),
        "owned by the Player"
    );
    assert_eq!(s.w.h.token_balance(&s.player_token), FLOOR - DEBT);
    let caller_after =
        s.w.h
            .svm
            .get_account(&sale.caller.pubkey())
            .unwrap()
            .lamports;
    assert!(
        caller_before - caller_after >= 2_039_280,
        "the caller paid for the account"
    );
}

#[test]
fn payout_accounts_that_are_not_derived_from_the_loan_are_refused() {
    let stranger = Keypair::new();
    let stranger_token = token_of(&stranger.pubkey());
    let cases: Vec<(&str, &str, Pubkey)> = vec![
        ("player_token", "WrongPlayerToken", stranger_token),
        ("custody_token", "WrongCustodyToken", stranger_token),
        ("pool_token", "WrongPoolToken", stranger_token),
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
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, &s.player_token);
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
fn a_settle_is_not_blocked_by_a_pause() {
    let mut s = drawn();
    let ix = set_paused_ix(&s.w.admin.pubkey(), true);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let sale = Sale::by_player(&s, FLOOR);
    settle(&mut s, &sale).unwrap();
}

#[test]
fn the_pool_authority_is_not_among_the_accounts_of_a_settle() {
    let mut s = drawn();
    let sale = Sale::by_player(&s, FLOOR);
    let logs = settle(&mut s, &sale).unwrap();
    let pool_authority = pool_authority().to_string();
    assert!(
        !logs.iter().any(|line| line.contains(&pool_authority)),
        "the Pool authority appears in the logs"
    );
    let ix = {
        let accounts = SettleAccounts {
            caller: s.player.pubkey(),
            player: s.player.pubkey(),
            card: s.card,
            collection: s.collection,
            destination: pk(DESTINATION_OWNER),
            quote_marker: Pubkey::new_unique(),
        };
        settle_ix(&accounts, quote_args(FLOOR))
    };
    assert!(
        ix.accounts
            .iter()
            .all(|m| m.pubkey != pool_authority.parse::<Pubkey>().unwrap()),
        "the Pool authority is not in the transaction's accounts, so neither CPI can carry it"
    );
}
