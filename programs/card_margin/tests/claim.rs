mod common;

use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

fn player_key(s: &Setup) -> Keypair {
    Keypair::from_bytes(&s.player.to_bytes()).unwrap()
}

fn destination_for(s: &mut Setup, owner: &Pubkey, amount: u64) -> Pubkey {
    let token = Pubkey::new_unique();
    set_token_account(&mut s.w.h.svm, &token, &pk(USDC_MINT), owner, amount);
    token
}

fn credit_claim(s: &mut Setup, amount: u64) {
    let claim = claim_token_address(&s.player.pubkey());
    let balance = s.w.h.token_balance(&claim) + amount;
    s.w.h.set_token_amount(&claim, balance);
}

#[test]
fn a_draw_creates_the_claim_account_and_the_player_pays_its_rent_once() {
    let mut s = setup();
    let claim = claim_token_address(&s.player.pubkey());
    assert!(s.w.h.svm.get_account(&claim).is_none());
    let before = s.w.h.svm.get_account(&s.player.pubkey()).unwrap().lamports;
    let attempt = Attempt::valid(&s);
    run(&mut s, &attempt).unwrap();
    let account =
        s.w.h
            .svm
            .get_account(&claim)
            .expect("the Claim account exists");
    assert_eq!(account.owner, anchor_spl::token::ID);
    assert_eq!(&account.data[0..32], pk(USDC_MINT).as_ref());
    assert_eq!(
        &account.data[32..64],
        claim_authority_address(&s.player.pubkey()).as_ref()
    );
    let after_first = s.w.h.svm.get_account(&s.player.pubkey()).unwrap().lamports;
    assert!(
        before - after_first >= TOKEN_ACCOUNT_RENT,
        "the Player paid the rent"
    );

    let second = open_second_loan(&mut s);
    let after_second = s.w.h.svm.get_account(&s.player.pubkey()).unwrap().lamports;
    let second_loan_rent =
        s.w.h
            .svm
            .get_account(&loan_address(&second))
            .unwrap()
            .lamports;
    // The Deposit has one signature; the Draw has the Player's, the Attestor's and the Quote's Ed25519 one.
    assert_eq!(
        after_first - after_second,
        second_loan_rent + 4 * SIGNATURE_FEE,
        "a second Deposit and Draw cost the second Loan's rent and their fees: not the Claim account again"
    );
}

#[test]
fn the_claim_authority_and_account_are_the_pinned_addresses() {
    let mut s = setup();
    let mut attempt = Attempt::valid(&s);
    attempt.loan_number = None;
    let other = Pubkey::new_unique();
    let mut ix = draw_ix(
        &s.player.pubkey(),
        &s.w.attestor,
        &s.card,
        &s.collection,
        &s.player_token,
        card_margin::instruction::Draw {
            expected_loan_number: 1,
            terms_version: card_margin::state::LOAN_VERSION,
            max_fee: u64::MAX,
            min_deadline: i64::MIN,
            principal: 30 * USDC,
            quote: quote_args(50 * USDC),
            window_end: NOW + 72 * HOUR,
            ed25519_ix_index: 0,
        },
    );
    let claim_index = ix
        .accounts
        .iter()
        .position(|m| m.pubkey == claim_token_address(&s.player.pubkey()))
        .unwrap();
    ix.accounts[claim_index].pubkey = other;
    let key = Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap();
    let player = player_key(&s);
    let error =
        s.w.h
            .send(&player, &[&key], &[ix])
            .expect_err("another Claim account");
    assert!(error.contains("WrongClaimToken"), "{error}");
}

#[test]
fn the_player_claims_the_balance_of_several_loans_and_the_account_stays_open() {
    let mut s = drawn();
    credit_claim(&mut s, 19_700_000);
    credit_claim(&mut s, 5_000_001);
    let player = player_key(&s);
    let destination = destination_for(&mut s, &player.pubkey(), 4);
    let claim = claim_token_address(&player.pubkey());
    let logs =
        s.w.h
            .send_logs(&player, &[], &[claim_ix(&player.pubkey(), &destination)])
            .unwrap();
    assert_eq!(s.w.h.token_balance(&destination), 4 + 24_700_001);
    assert_eq!(s.w.h.token_balance(&claim), 0);
    assert!(
        s.w.h
            .svm
            .get_account(&claim)
            .is_some_and(|a| a.data.len() == 165),
        "still open"
    );
    let e = event_data(&logs, "Claimed").expect("a Claimed event");
    assert_eq!(&e[0..32], player.pubkey().as_ref());
    assert_eq!(
        u64::from_le_bytes(e[32..40].try_into().unwrap()),
        24_700_001
    );
}

#[test]
fn another_player_cannot_claim_and_the_destination_must_be_the_players() {
    let mut s = drawn();
    credit_claim(&mut s, 1_000);
    let player = player_key(&s);
    let claim = claim_token_address(&player.pubkey());

    let thief = Keypair::new();
    s.w.h.fund(&thief.pubkey(), 1_000_000_000);
    let thief_token = destination_for(&mut s, &thief.pubkey(), 0);
    let mut ix = claim_ix(&thief.pubkey(), &thief_token);
    let at = ix
        .accounts
        .iter()
        .position(|m| m.pubkey == claim_token_address(&thief.pubkey()))
        .unwrap();
    ix.accounts[at].pubkey = claim;
    let error =
        s.w.h
            .send(&thief, &[], &[ix])
            .expect_err("another Player's Claim account");
    assert!(error.contains("WrongClaimToken"), "{error}");

    let error =
        s.w.h
            .send(&thief, &[], &[claim_ix(&thief.pubkey(), &thief_token)])
            .expect_err("their own is empty");
    assert!(
        error.contains("NothingToClaim") || error.contains("AccountNotInitialized"),
        "{error}"
    );

    let not_the_players = destination_for(&mut s, &thief.pubkey(), 0);
    let error =
        s.w.h
            .send(
                &player,
                &[],
                &[claim_ix(&player.pubkey(), &not_the_players)],
            )
            .expect_err("destination of another owner");
    assert!(error.contains("WrongPlayerDestination"), "{error}");

    let wrong_mint = Pubkey::new_unique();
    set_token_account(
        &mut s.w.h.svm,
        &wrong_mint,
        &Pubkey::new_unique(),
        &player.pubkey(),
        0,
    );
    let error =
        s.w.h
            .send(&player, &[], &[claim_ix(&player.pubkey(), &wrong_mint)])
            .expect_err("wrong mint");
    assert!(error.contains("WrongPlayerDestination"), "{error}");

    let error =
        s.w.h
            .send(&player, &[], &[claim_ix(&player.pubkey(), &claim)])
            .expect_err("the Claim account itself");
    assert!(error.contains("WrongPlayerDestination"), "{error}");
    assert_eq!(s.w.h.token_balance(&claim), 1_000, "nothing moved");
}

#[test]
fn a_zero_balance_is_refused() {
    let mut s = drawn();
    let player = player_key(&s);
    let destination = destination_for(&mut s, &player.pubkey(), 0);
    let error =
        s.w.h
            .send(&player, &[], &[claim_ix(&player.pubkey(), &destination)])
            .expect_err("nothing to claim");
    assert!(error.contains("NothingToClaim"), "{error}");
}

#[test]
fn only_the_player_signs_a_claim() {
    let mut s = drawn();
    credit_claim(&mut s, 5);
    let player = player_key(&s);
    let destination = destination_for(&mut s, &player.pubkey(), 0);
    let payer = Keypair::new();
    s.w.h.fund(&payer.pubkey(), 1_000_000_000);
    let mut ix = claim_ix(&player.pubkey(), &destination);
    ix.accounts[0].is_signer = false;
    let error =
        s.w.h
            .send(&payer, &[], &[ix])
            .expect_err("no Player signature");
    assert!(error.contains("AccountNotSigner"), "{error}");
}
