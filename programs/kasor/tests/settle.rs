mod common;

use common::*;
use kasor::quote::QuoteArgs;
use kasor::state::LoanState;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

type Tweak = Box<dyn Fn(&mut solana_sdk::instruction::Instruction)>;

const FLOOR: u64 = 50 * USDC;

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

#[test]
fn a_strangers_core_settle_costs_two_signature_fees_and_the_receipt_rent_comes_back() {
    let mut s = drawn();
    s.w.h.set_time(deadline(&s));
    let sale = Sale::by_stranger(&mut s, FLOOR);
    let caller_before =
        s.w.h
            .svm
            .get_account(&sale.caller.pubkey())
            .unwrap()
            .lamports;
    settle(&mut s, &sale).unwrap();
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

/// An executable Player account does not stop a stranger's Settle either (see the forfeiture test of the same kind).
#[test]
fn a_strangers_core_settle_for_an_executable_player_costs_two_signature_fees() {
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
    let caller = sale.caller.pubkey();
    let caller_before = s.w.h.svm.get_account(&caller).unwrap().lamports;
    settle(&mut s, &sale).unwrap();
    let caller_after = s.w.h.svm.get_account(&caller).unwrap().lamports;
    assert_eq!(
        caller_after,
        caller_before - 10_000,
        "the caller paid two signatures' fees and received no receipt rent"
    );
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
