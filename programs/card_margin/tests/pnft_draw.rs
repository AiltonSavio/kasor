//! `draw_pnft`: the same checks and accounting as `draw` (one implementation), with the pNFT read from the Custody's
//! token account and the Metadata instead of a Core asset.
mod common;

use card_margin::state::LoanState;
use common::*;
use solana_sdk::{pubkey::Pubkey, signature::Signer};

fn refused(s: &mut PnftSetup, d: &PnftDraw, reason: &str, what: &str) {
    let config_before = config_bytes(&s.w);
    let usdc_before = s.w.h.token_balance(&s.player_usdc);
    let pool_before = s.w.h.token_balance(&pool_token());
    let result = s.draw(d);
    assert_refused(result, reason, what);
    assert_eq!(s.loan().unwrap().state, LoanState::Deposited, "{what}");
    assert_eq!(config_bytes(&s.w), config_before, "{what}: Config");
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc),
        usdc_before,
        "{what}: nothing paid"
    );
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool_before,
        "{what}: Pool"
    );
}

#[test]
fn a_valid_draw_pays_the_principal_and_draws_the_loan() {
    let mut s = pnft_deposited();
    let pool_before = s.w.h.token_balance(&pool_token());
    let logs = s.draw(&PnftDraw::valid()).expect("a valid Draw");
    println!("CU draw_pnft: {}", program_cu(&logs));
    let l = s.loan().unwrap();
    assert_eq!(l.state, LoanState::Drawn);
    assert_eq!(
        l.standard, STANDARD_PNFT,
        "the standard is written once, at the Deposit"
    );
    assert_eq!(l.principal, 30 * USDC);
    assert_eq!(l.fee, 300_000, "1% rounded up");
    assert_eq!(l.floor, 50 * USDC);
    assert_eq!(l.card, s.k.mint);
    assert_eq!(s.w.h.token_balance(&s.player_usdc), 30 * USDC);
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before - 30 * USDC);
    assert_eq!(config(&s.w).outstanding_principal, 30 * USDC);
}

#[test]
fn the_draws_shared_refusals_hold_for_a_pnft() {
    // One case for each of the shared checks that follow the Quote: the numbers come from the one implementation.
    let mut s = pnft_deposited();
    let mut d = PnftDraw::valid();
    d.loan_number = Some(2);
    refused(&mut s, &d, "LoanNumberMismatch", "a wrong Loan number");

    let mut s = pnft_deposited();
    let mut d = PnftDraw::valid();
    d.principal = 31 * USDC;
    d.price = 40 * USDC;
    refused(
        &mut s,
        &d,
        "AboveShareLimit",
        "a principal above the share of the price",
    );

    let mut s = pnft_deposited();
    let mut d = PnftDraw::valid();
    d.window_end = NOW - 1;
    refused(
        &mut s,
        &d,
        "WindowEndOutOfBounds",
        "a window that has ended",
    );

    let mut s = pnft_deposited();
    let ix = set_paused_ix(&s.w.admin.pubkey(), true);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    refused(&mut s, &PnftDraw::valid(), "Paused", "a paused Config");
}

#[test]
fn a_quote_for_another_asset_is_refused() {
    let mut s = pnft_deposited();
    let mut d = PnftDraw::valid();
    d.signed_asset = Some(Pubkey::new_unique());
    refused(
        &mut s,
        &d,
        "QuoteMessageMismatch",
        "a Quote signed for another mint",
    );
}

#[test]
fn the_pnft_must_be_in_the_custody() {
    let mut s = pnft_deposited();
    let token = s.k.custody_token;
    s.w.h.patch(&token, |d| {
        d[32..64].copy_from_slice(Pubkey::new_unique().as_ref())
    });
    refused(
        &mut s,
        &PnftDraw::valid(),
        "PnftNotInCustody",
        "the token account is owned by another",
    );

    let mut s = pnft_deposited();
    s.w.h
        .patch(&token, |d| d[64..72].copy_from_slice(&0u64.to_le_bytes()));
    refused(
        &mut s,
        &PnftDraw::valid(),
        "PnftNotInCustody",
        "an empty token account",
    );

    let mut s = pnft_deposited();
    s.w.h.patch(&token, |d| {
        d[72..76].copy_from_slice(&1u32.to_le_bytes());
        d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused(
        &mut s,
        &PnftDraw::valid(),
        "PnftEncumbered",
        "an SPL delegate on the Custody's account",
    );
}

#[test]
fn the_rule_set_is_read_from_the_metadata_at_the_draw() {
    // Repointed after the Deposit to a rule set that is not allowed: the Draw is refused.
    let mut s = pnft_deposited();
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at + 1..at + 33].copy_from_slice(Pubkey::new_unique().as_ref());
    });
    refused(
        &mut s,
        &PnftDraw::valid(),
        "RuleSetNotAllowed",
        "the Metadata was repointed",
    );

    // Repointed to none: allowed, and the Draw passes it on as absent.
    let mut s = pnft_deposited();
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at] = 0;
        d[at + 1..at + 33].fill(0);
    });
    s.k.rule_set = None;
    s.draw(&PnftDraw::valid()).expect("no rule set is allowed");
}

#[test]
fn the_metadata_must_be_the_mints_canonical_one() {
    let mut s = pnft_deposited();
    let fake = Pubkey::new_unique();
    let copy = s.w.h.svm.get_account(&s.k.metadata).unwrap();
    s.w.h.svm.set_account(fake, copy).unwrap();
    s.k.metadata = fake;
    refused(
        &mut s,
        &PnftDraw::valid(),
        "WrongPnftAccount",
        "a Metadata copy at another address",
    );
}

#[test]
fn a_loan_of_the_other_standard_is_refused_both_ways() {
    // A pNFT Loan, the Core `draw`: refused by name before anything moves.
    let mut s = pnft_deposited();
    let player = s.player_key();
    let attestor =
        solana_sdk::signature::Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap();
    let core = draw_ix(
        &player.pubkey(),
        &attestor.pubkey(),
        &s.k.mint,
        &pk(COLLECTION),
        &s.player_usdc,
        card_margin::instruction::Draw {
            expected_loan_number: 1,
            terms_version: card_margin::state::LOAN_VERSION,
            max_fee: u64::MAX,
            min_deadline: i64::MIN,
            principal: 30 * USDC,
            quote: PnftDraw::valid().quote(),
            window_end: NOW + 72 * HOUR,
            ed25519_ix_index: 1,
        },
    );
    let ixs = vec![core];
    let result = s.w.h.send_logs(&player, &[&attestor], &ixs);
    assert_refused(result, "WrongCardStandard", "Core draw of a pNFT Loan");
    assert_eq!(s.loan().unwrap().state, LoanState::Deposited);

    // A Core Loan, `draw_pnft`: refused by name.
    let mut c = setup();
    let player = solana_sdk::signature::Keypair::from_bytes(&c.player.to_bytes()).unwrap();
    let k = Keys::new(
        c.card,
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        &player.pubkey(),
    );
    let attestor =
        solana_sdk::signature::Keypair::from_bytes(&c.w.attestor_key.to_bytes()).unwrap();
    let ix = draw_pnft_ix(
        &k,
        &attestor.pubkey(),
        &c.player_token,
        1,
        card_margin::state::LOAN_VERSION,
        u64::MAX,
        i64::MIN,
        30 * USDC,
        &PnftDraw::valid().quote(),
        NOW + 72 * HOUR,
        0,
    );
    let result = c.w.h.send_logs(&player, &[&attestor], &[ix]);
    assert_refused(result, "WrongCardStandard", "draw_pnft of a Core Loan");
    assert_eq!(loan(&c.w, &c.card).unwrap().state, LoanState::Deposited);
}

/// Draw lends only against a Card that can still leave: the Custody's TokenRecord must be the canonical one, unlocked, with
/// no delegate and no locked transfer. Only the record changes in each case.
#[test]
fn a_custody_record_that_is_locked_delegated_or_transfer_locked_blocks_the_draw() {
    type Change = Box<dyn Fn(&mut Vec<u8>)>;
    let cases: Vec<(&str, Change)> = vec![
        ("a locked record", Box::new(|d| d[2] = 1)),
        ("a listed record", Box::new(|d| d[2] = 2)),
        (
            "a delegate",
            Box::new(|d| {
                d[4] = 1;
                d[5..37].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
        ),
        (
            "a locked transfer on its own",
            Box::new(|d| {
                d[6] = 1;
                d[7..39].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
        ),
        (
            "a Sale delegate role on its own",
            Box::new(|d| {
                d[5] = 1;
                d[6] = 0;
            }),
        ),
        (
            "a Transfer delegate role on its own",
            Box::new(|d| {
                d[5] = 1;
                d[6] = 1;
            }),
        ),
    ];
    for (what, change) in cases {
        let mut s = pnft_deposited();
        let record = s.k.custody_record;
        s.w.h.patch(&record, |d| change(d));
        refused(&mut s, &PnftDraw::valid(), "PnftEncumbered", what);
    }
}

#[test]
fn the_custody_record_passed_to_the_draw_must_be_the_canonical_one() {
    let mut s = pnft_deposited();
    let copy = Pubkey::new_unique();
    let account = s.w.h.svm.get_account(&s.k.custody_record).unwrap();
    s.w.h.svm.set_account(copy, account).unwrap();
    s.k.custody_record = copy;
    refused(
        &mut s,
        &PnftDraw::valid(),
        "WrongPnftAccount",
        "a record copy at another address",
    );
}

/// Every holder check at Draw reads the Custody's own associated token account: any other account holding the pNFT for the
/// Custody is refused by name, and a 47-byte TokenRecord (the older form) is read as the clean record it is.
#[test]
fn the_pnft_must_rest_in_the_custodys_associated_token_account() {
    let mut s = pnft_deposited();
    let (mint, custody) = (s.k.mint, s.k.custody);
    let odd = Pubkey::new_unique();
    set_token_account(&mut s.w.h.svm, &odd, &mint, &custody, 1);
    s.k.custody_token = odd;
    refused(
        &mut s,
        &PnftDraw::valid(),
        "WrongPnftAccount",
        "a token account that is not the associated one",
    );
}

#[test]
fn a_47_byte_custody_record_is_read_as_the_clean_record_it_is() {
    let mut s = pnft_deposited();
    let record = s.k.custody_record;
    s.w.h.patch(&record, |d| d.truncate(47));
    s.draw(&PnftDraw::valid()).expect("a clean 47-byte record");
    let mut s = pnft_deposited();
    let record = s.k.custody_record;
    s.w.h.patch(&record, |d| {
        d.truncate(47);
        d[2] = 1; // locked
    });
    refused(
        &mut s,
        &PnftDraw::valid(),
        "PnftEncumbered",
        "a locked 47-byte record",
    );
}

/// A pNFT Draw refuses a Quote whose memo the pNFT Settle would refuse, so nothing is lent against a sale price that
/// cannot be used.
#[test]
fn a_quote_memo_the_pnft_settle_would_refuse_is_refused_at_the_draw() {
    let mut s = pnft_deposited();
    let mut d = PnftDraw::valid();
    d.memo_len = Some(101);
    refused(&mut s, &d, "MemoTooLong", "a memo of 101 bytes");
    let mut d = PnftDraw::valid();
    d.memo_len = Some(100);
    s.draw(&d).expect("a memo of 100 bytes");
}

/// The Player pays for the Claim account when it is missing: a Player that is not a plain wallet is refused by name
/// before anything moves, not by the System program late in the transaction.
#[test]
fn a_player_that_is_not_a_plain_wallet_cannot_pay_for_the_claim_account() {
    let mut s = pnft_deposited();
    let player = s.player_key();
    s.w.h
        .svm
        .set_account(
            player.pubkey(),
            solana_sdk::account::Account {
                lamports: 5_000_000_000,
                data: vec![1, 2, 3],
                owner: card_margin::ID,
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
    let fee_payer = s.funded(1_000_000_000);
    let attestor =
        solana_sdk::signature::Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap();
    let ixs = s.draw_ixs(&PnftDraw::valid());
    let result = s.w.h.send_logs(&fee_payer, &[&player, &attestor], &ixs);
    assert_refused(result, "PayerNotPlainWallet", "a Player that carries data");
    assert_eq!(s.loan().unwrap().state, LoanState::Deposited);
}
