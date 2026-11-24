mod common;

use card_margin::{
    instruction::Draw,
    state::{Limits, LoanState},
};
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

fn refused(s: &mut Setup, a: &Attempt, reason: &str, what: &str) {
    let config_before = config_bytes(&s.w);
    let error = run(s, a).expect_err(what);
    assert!(
        error.contains(reason),
        "{what}: expected {reason}, got\n{error}"
    );
    assert_eq!(
        config_bytes(&s.w),
        config_before,
        "{what}: Config unchanged"
    );
    assert_eq!(
        s.w.h.token_balance(&s.player_token),
        0,
        "{what}: nothing paid"
    );
    assert_eq!(
        loan(&s.w, &s.card).unwrap().state,
        LoanState::Deposited,
        "{what}"
    );
}

fn refused_valid(s: &mut Setup, reason: &str, what: &str) {
    let a = Attempt::valid(s);
    refused(s, &a, reason, what);
}

fn run_valid(s: &mut Setup) -> Result<(), String> {
    let a = Attempt::valid(s);
    run(s, &a)
}

#[test]
fn a_valid_quote_with_the_attestors_signature_pays_the_principal_and_draws_the_loan() {
    let mut s = setup();
    let pool_before = s.w.h.token_balance(&pool_token());
    let a = Attempt::valid(&s);
    run(&mut s, &a).unwrap();

    assert_eq!(s.w.h.token_balance(&s.player_token), 30 * USDC);
    assert_eq!(s.w.h.token_balance(&pool_token()), pool_before - 30 * USDC);
    let l = loan(&s.w, &s.card).unwrap();
    assert_eq!(l.state, LoanState::Drawn);
    assert_eq!(l.principal, 30 * USDC);
    assert_eq!(l.fee, 300_000, "1% of 30 USDC");
    assert_eq!(l.floor, 50 * USDC, "the Floor is the Quote's price");
    assert_eq!(l.window_end, NOW + 72 * HOUR);
    assert_eq!(
        l.deadline,
        NOW + 68 * HOUR,
        "window end minus the 4 hour buffer"
    );
    assert_eq!(l.drawn_at, NOW);
    assert_eq!(config(&s.w).outstanding_principal, 30 * USDC);
}

#[test]
fn the_fee_is_rounded_up() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.principal = 10 * USDC + 1;
    run(&mut s, &a).unwrap();
    assert_eq!(loan(&s.w, &s.card).unwrap().fee, 100_001);
}

#[test]
fn a_second_draw_on_the_same_loan_is_refused() {
    let mut s = setup();
    run_valid(&mut s).unwrap();
    let mut a = Attempt::valid(&s);
    a.quote.quote_id = 8;
    a.signed.quote.quote_id = 8;
    let error = run(&mut s, &a).expect_err("second draw");
    assert!(error.contains("LoanAlreadyDrawn"), "{error}");
    assert_eq!(s.w.h.token_balance(&s.player_token), 30 * USDC);
    assert_eq!(config(&s.w).outstanding_principal, 30 * USDC);
}

#[test]
fn a_draw_is_refused_while_paused() {
    let mut s = setup();
    let ix = set_paused_ix(&s.w.admin.pubkey(), true);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    refused_valid(&mut s, "Paused", "paused");
}

#[test]
fn only_the_loans_player_may_draw() {
    let mut s = setup();
    let other = Keypair::new();
    s.w.h.fund(&other.pubkey(), 1_000_000_000);
    s.player_token = player_token_for(&mut s.w, &other.pubkey());
    s.player = other;
    let a = Attempt::valid(&s);
    let error = run(&mut s, &a).expect_err("not the player");
    assert!(error.contains("NotLoanPlayer"), "{error}");
}

#[test]
fn no_attestor_signature_and_a_wrong_attestor_are_refused() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.attestor_signs = false;
    refused(&mut s, &a, "AccountNotSigner", "no attestor signature");

    let mut a = Attempt::valid(&s);
    a.attestor = Keypair::new();
    refused(&mut s, &a, "NotAttestor", "wrong attestor");
}

fn refuses_when_signed(s: &mut Setup, change: impl FnOnce(&mut Signed), reason: &str, what: &str) {
    let mut a = Attempt::valid(s);
    change(&mut a.signed);
    refused(s, &a, reason, what);
}

#[test]
fn a_quote_signed_by_another_key_is_refused() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.signer = Keypair::new();
    refused(&mut s, &a, "QuoteSignerMismatch", "other key");
}

#[test]
fn a_quote_for_another_seller_card_mint_or_program_is_refused() {
    let mut s = setup();
    let player = s.player.pubkey();
    refuses_when_signed(
        &mut s,
        |q| q.seller = player,
        "QuoteMessageMismatch",
        "names the Player",
    );
    refuses_when_signed(
        &mut s,
        |q| q.seller = Pubkey::new_unique(),
        "QuoteMessageMismatch",
        "another seller",
    );
    refuses_when_signed(
        &mut s,
        |q| q.asset = Pubkey::new_unique(),
        "QuoteMessageMismatch",
        "another Card",
    );
    refuses_when_signed(
        &mut s,
        |q| q.mint = Pubkey::new_unique(),
        "QuoteMessageMismatch",
        "another payment mint",
    );
    refuses_when_signed(
        &mut s,
        |q| q.cc_program = Pubkey::new_unique(),
        "QuoteMessageMismatch",
        "another cc_buyback id",
    );
}

#[test]
fn a_quote_whose_arguments_differ_from_what_was_signed_is_refused() {
    let mut s = setup();
    let fields: Vec<(&str, QuoteChange)> = vec![
        ("price", Box::new(|q| q.price += 1)),
        ("expiry", Box::new(|q| q.expires_at += 1)),
        ("quote id", Box::new(|q| q.quote_id += 1)),
        (
            "destination",
            Box::new(|q| q.destination_owner = Pubkey::new_unique()),
        ),
        ("memo", Box::new(|q| q.memo.push('x'))),
    ];
    for (name, change) in fields {
        let mut a = Attempt::valid(&s);
        change(&mut a.quote);
        refused(&mut s, &a, "QuoteMessageMismatch", name);
    }
}

#[test]
fn an_expired_quote_is_refused_and_one_that_expires_a_second_later_is_not() {
    let mut s = setup();
    for at in [NOW - 1, NOW] {
        let mut a = Attempt::valid(&s);
        a.quote.expires_at = at;
        a.signed.quote.expires_at = at;
        refused(&mut s, &a, "QuoteExpired", "expired");
    }
    let mut a = Attempt::valid(&s);
    a.quote.expires_at = NOW + 1;
    a.signed.quote.expires_at = NOW + 1;
    run(&mut s, &a).unwrap();
}

#[test]
fn a_memo_over_256_bytes_is_refused() {
    for (len, ok) in [(256, true), (257, false)] {
        let mut s = setup();
        let mut a = Attempt::valid(&s);
        a.quote.memo = "m".repeat(len);
        a.signed.quote.memo = "m".repeat(len);
        if ok {
            run(&mut s, &a).unwrap();
        } else {
            refused(&mut s, &a, "MemoTooLong", "long memo");
        }
    }
}

#[test]
fn an_ed25519_instruction_with_two_signatures_is_refused() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.ed_instruction = Some(Box::new(|spec| {
        vec![Ed25519Spec::two_signatures(
            spec.public_key,
            spec.signature,
            spec.message.clone(),
        )]
    }));
    refused(&mut s, &a, "Ed25519WrongSignatureCount", "two signatures");
}

#[test]
fn an_ed25519_instruction_that_points_at_another_instruction_is_refused() {
    for (what, slot) in [("signature", 1usize), ("public key", 3), ("message", 6)] {
        let mut s = setup();
        let mut a = Attempt::valid(&s);
        a.ed_instruction = Some(Box::new(move |spec| {
            let honest = spec.instruction();
            let mut pointing = spec.clone();
            pointing.offsets[slot] = 1;
            vec![pointing.instruction(), honest]
        }));
        refused(&mut s, &a, "Ed25519ReferencesAnotherInstruction", what);
    }
}

#[test]
fn an_ed25519_message_that_is_not_32_bytes_is_refused() {
    for len in [31usize, 33] {
        let mut s = setup();
        let mut a = Attempt::valid(&s);
        let key = Keypair::from_bytes(&a.signer.to_bytes()).unwrap();
        a.ed_instruction = Some(Box::new(move |_| {
            let message = vec![9u8; len];
            let signature: [u8; 64] = key.sign_message(&message).as_ref().try_into().unwrap();
            vec![Ed25519Spec::standard(key.pubkey(), signature, message).instruction()]
        }));
        refused(&mut s, &a, "Ed25519WrongMessageSize", "message size");
    }
}

#[test]
fn an_instruction_index_that_is_not_an_ed25519_instruction_is_refused() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.before = vec![compute_budget_ix(250_000)];
    a.ed_index = Some(0);
    refused(
        &mut s,
        &a,
        "NotAnEd25519Instruction",
        "compute budget instruction",
    );
}

#[test]
fn a_fake_instructions_sysvar_is_refused() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.fake_sysvar = true;
    refused(&mut s, &a, "NotInstructionsSysvar", "fake sysvar");
}

fn tamper_policy(s: &mut Setup, change: impl FnOnce(&mut solana_sdk::account::Account)) {
    let mut account = s.w.h.svm.get_account(&pk(POLICY)).unwrap();
    change(&mut account);
    s.w.h.svm.set_account(pk(POLICY), account).unwrap();
}

#[test]
fn a_policy_account_with_another_owner_length_or_discriminator_is_refused() {
    let mut s = setup();
    tamper_policy(&mut s, |a| a.owner = solana_sdk::system_program::id());
    refused_valid(&mut s, "PolicyNotOwnedByCcBuyback", "owner");

    let mut s = setup();
    tamper_policy(&mut s, |a| a.data.truncate(1_931));
    refused_valid(&mut s, "PolicyWrongLength", "length");

    let mut s = setup();
    tamper_policy(&mut s, |a| a.data.push(0));
    refused_valid(&mut s, "PolicyWrongLength", "longer");

    let mut s = setup();
    tamper_policy(&mut s, |a| a.data[0] ^= 1);
    refused_valid(&mut s, "PolicyWrongDiscriminator", "discriminator");
}

#[test]
fn a_policy_account_at_another_address_is_refused() {
    let mut s = setup();
    let policy = s.w.h.svm.get_account(&pk(POLICY)).unwrap();
    let other = Pubkey::new_unique();
    s.w.h.svm.set_account(other, policy).unwrap();
    let a = Attempt::valid(&s);
    let mut ixs = vec![];
    let sq = &a.signed.quote;
    let digest = quote_digest_for(
        &a.signed.cc_program,
        &a.signed.mint,
        &a.signed.seller,
        &a.signed.asset,
        &sq.destination_owner,
        sq.price,
        sq.expires_at,
        sq.quote_id,
        &sq.memo,
    );
    let signature: [u8; 64] = a.signer.sign_message(&digest).as_ref().try_into().unwrap();
    ixs.push(Ed25519Spec::standard(a.signer.pubkey(), signature, digest.to_vec()).instruction());
    let mut draw = draw_ix(
        &s.player.pubkey(),
        &a.attestor.pubkey(),
        &s.card,
        &s.collection,
        &s.player_token,
        Draw {
            expected_loan_number: 1,
            terms_version: card_margin::state::LOAN_VERSION,
            max_fee: u64::MAX,
            min_deadline: i64::MIN,
            principal: a.principal,
            quote: a.quote.clone(),
            window_end: a.window_end,
            ed25519_ix_index: 0,
        },
    );
    draw.accounts
        .iter_mut()
        .find(|m| m.pubkey == pk(POLICY))
        .unwrap()
        .pubkey = other;
    ixs.push(draw);
    let error =
        s.w.h
            .send(&s.player, &[&a.attestor], &ixs)
            .expect_err("other policy");
    assert!(error.contains("PolicyAddressMismatch"), "{error}");
}

#[test]
fn the_card_is_checked_again_at_the_draw() {
    let mut s = setup();
    let freeze_at = 179 + 1;
    s.w.h.patch(&s.card, |d| d[freeze_at] = 1);
    refused_valid(&mut s, "CardFrozen", "frozen after the deposit");

    let mut s = setup();
    let mut listed = read_account("card_listed").data;
    listed[1..33].copy_from_slice(&s.custody.to_bytes());
    s.w.h.patch(&s.card, |d| *d = listed);
    refused_valid(
        &mut s,
        "CardHasForeignPlugin",
        "plugin added after the deposit",
    );

    let mut s = setup();
    let player = s.player.pubkey();
    s.w.h
        .patch(&s.card, |d| d[1..33].copy_from_slice(&player.to_bytes()));
    refused_valid(&mut s, "CardNotInCustody", "Card left the Custody");
}

fn draws(price: u64, principal: u64) -> Result<(), String> {
    let mut s = setup();
    let mut a = Attempt::valid(&s).priced(price);
    a.principal = principal;
    run(&mut s, &a)
}

fn is_refused_with(result: Result<(), String>, reason: &str, what: &str) {
    let error = result.expect_err(what);
    assert!(
        error.contains(reason),
        "{what}: expected {reason}, got\n{error}"
    );
}

#[test]
fn the_smallest_draw_is_ten_dollars() {
    draws(50 * USDC, 10 * USDC).unwrap();
    is_refused_with(
        draws(50 * USDC, 10 * USDC - 1),
        "BelowSmallestDraw",
        "one under the smallest draw",
    );
}

#[test]
fn the_largest_draw_is_the_share_of_the_buyback_price_rounded_down() {
    draws(50 * USDC, 37_500_000).unwrap();
    is_refused_with(
        draws(50 * USDC, 37_500_001),
        "AboveShareLimit",
        "one over the share",
    );
    draws(50 * USDC + 1, 37_500_000).unwrap();
    is_refused_with(
        draws(50 * USDC + 1, 37_500_001),
        "AboveShareLimit",
        "rounded down",
    );
}

#[test]
fn the_largest_single_loan_is_the_cap() {
    draws(400 * USDC, 200 * USDC).unwrap();
    is_refused_with(
        draws(400 * USDC, 200 * USDC + 1),
        "AboveLoanCap",
        "one over the single-loan cap",
    );
}

#[test]
fn the_total_outstanding_is_capped() {
    let total = |outstanding: u64, principal: u64| {
        let mut s = setup();
        set_config(&mut s.w, |c| c.outstanding_principal = outstanding);
        let mut a = Attempt::valid(&s);
        a.principal = principal;
        run(&mut s, &a)
    };
    total(1_000 * USDC - 30 * USDC, 30 * USDC).unwrap();
    is_refused_with(
        total(1_000 * USDC - 30 * USDC + 1, 30 * USDC),
        "AboveTotalCap",
        "one over the total",
    );
    is_refused_with(total(u64::MAX - 1, 30 * USDC), "AboveTotalCap", "overflow");
}

fn draws_with_window(window_end: i64) -> Result<(), String> {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.window_end = window_end;
    run(&mut s, &a)
}

#[test]
fn the_window_end_must_be_in_the_future_and_within_the_configured_limit() {
    draws_with_window(NOW + 72 * HOUR).unwrap();
    is_refused_with(
        draws_with_window(NOW + 72 * HOUR + 1),
        "WindowEndOutOfBounds",
        "past the limit",
    );
    is_refused_with(draws_with_window(NOW), "WindowEndOutOfBounds", "now");
    is_refused_with(draws_with_window(NOW - 1), "WindowEndOutOfBounds", "past");
}

#[test]
fn the_deadline_needs_at_least_the_least_time_left() {
    draws_with_window(NOW + 6 * HOUR).unwrap();
    is_refused_with(
        draws_with_window(NOW + 6 * HOUR - 1),
        "TooLittleTimeLeft",
        "one second short",
    );
}

#[test]
fn the_window_limit_comes_from_the_config() {
    let mut s = setup();
    let ix = update_config_ix(
        &s.w.admin.pubkey(),
        s.w.attestor,
        card_margin::state::Limits {
            max_window_secs: 31 * 24 * HOUR,
            ..default_limits()
        },
    );
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let mut a = Attempt::valid(&s);
    a.window_end = NOW + 30 * 24 * HOUR;
    run(&mut s, &a).unwrap();
    assert_eq!(
        loan(&s.w, &s.card).unwrap().deadline,
        NOW + 30 * 24 * HOUR - 4 * HOUR
    );
}

#[test]
fn the_deadline_is_the_earlier_of_the_window_deadline_and_the_longest_loan() {
    let with_longest = |longest: i64, window_end: i64| {
        let mut s = setup();
        let ix = update_config_ix(
            &s.w.admin.pubkey(),
            s.w.attestor,
            card_margin::state::Limits {
                longest_loan_secs: Some(longest),
                ..default_limits()
            },
        );
        s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
        let mut a = Attempt::valid(&s);
        a.window_end = window_end;
        run(&mut s, &a).unwrap();
        loan(&s.w, &s.card).unwrap().deadline
    };
    assert_eq!(
        with_longest(900, NOW + 6 * HOUR),
        NOW + 900,
        "a 15 minute Longest Loan with 2 hours least time left"
    );
    assert_eq!(
        with_longest(30 * HOUR, NOW + 6 * HOUR),
        NOW + 2 * HOUR,
        "the window deadline comes first"
    );
    assert_eq!(
        with_longest(2 * HOUR, NOW + 6 * HOUR),
        NOW + 2 * HOUR,
        "equal"
    );
}

#[test]
fn a_draw_for_another_loan_number_is_refused_before_anything_moves() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.loan_number = Some(2);
    refused(&mut s, &a, "LoanNumberMismatch", "stale loan number");
}

#[test]
fn a_draw_records_the_recovery_interval_one_hour_before_the_window_ends() {
    let mut s = setup();
    run_valid(&mut s).unwrap();
    let l = loan(&s.w, &s.card).unwrap();
    assert_eq!(l.window_end, NOW + 72 * HOUR);
    assert_eq!(l.recovery_at, l.window_end - 3_600);
    assert!(l.deadline < l.recovery_at);
}

fn loan_version(s: &Setup) -> u8 {
    loan(&s.w, &s.card).unwrap().version
}

#[test]
fn a_draw_with_another_terms_version_is_refused() {
    for version in [0u8, 1, 2, 4, 255] {
        let mut s = setup();
        let mut a = Attempt::valid(&s);
        a.terms_version = Some(version);
        refused(&mut s, &a, "WrongTermsVersion", "terms version");
    }
}

#[test]
fn a_draw_with_a_fee_above_max_fee_is_refused_and_one_at_the_fee_is_not() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.max_fee = Some(299_999);
    refused(&mut s, &a, "FeeAboveMax", "fee one above the limit");
    let mut a = Attempt::valid(&s);
    a.max_fee = Some(300_000);
    run(&mut s, &a).unwrap();
}

/// A Draw encoded as an older client wrote it is refused and changes nothing. Arguments are Borsh-positional, so each
/// historical encoding is the current one with the later arguments removed: bytes 8..16 are `expected_loan_number`,
/// 16 is `terms_version`, 17..25 `max_fee`, 25..33 `min_deadline`.
///
/// The refusal is an abort, not a named error: the shorter data shifts every later field, Borsh reads the quote memo's
/// length from the wrong bytes and fails to allocate it, so the program panics before Anchor reports a deserialization
/// error. The transaction fails whole; the sender loses only the fee. The test pins exactly that, so a Draw that is
/// accepted, or that moves anything, fails it.
fn an_older_draw_is_refused(removed: std::ops::Range<usize>, what: &str) {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.data_tweak = Some(Box::new(move |data| {
        data.drain(removed.clone());
    }));
    let before = config_bytes(&s.w);
    let pool_before = s.w.h.token_balance_or_zero(&pool_token());
    let error = run(&mut s, &a).expect_err(what);
    assert!(
        error.contains("ProgramFailedToComplete") && error.contains("memory allocation failed"),
        "{what}: expected the allocation abort, got: {error}"
    );
    assert_eq!(config_bytes(&s.w), before, "{what}");
    assert_eq!(
        loan(&s.w, &s.card).unwrap().state,
        LoanState::Deposited,
        "{what}"
    );
    assert_eq!(s.w.h.token_balance(&s.player_token), 0, "{what}");
    assert_eq!(
        s.w.h.token_balance_or_zero(&pool_token()),
        pool_before,
        "{what}: the Pool's balance"
    );
    assert_eq!(
        s.w.h.card_owner(),
        s.custody,
        "{what}: the Card stays in Custody"
    );
}

/// The Draw of `main` (no consent arguments): an old draw encoding is never accepted and changes nothing. It aborts rather
/// than returning a named error because the shifted bytes give the quote memo a huge length; do not loosen the assertion.
#[test]
fn an_old_draw_encoding_of_main_is_never_accepted_and_changes_nothing() {
    an_older_draw_is_refused(16..33, "the Draw of main");
}

/// The Draw of `55626db` (terms version and fee, no Deadline): never accepted, changes nothing. It aborts rather than
/// returning a named error because the shifted bytes give the quote memo a huge length; do not loosen the assertion.
#[test]
fn an_old_draw_encoding_of_55626db_is_never_accepted_and_changes_nothing() {
    an_older_draw_is_refused(25..33, "the Draw of 55626db");
}

#[test]
fn a_draw_writes_version_3_and_a_loan_deposited_under_version_1_becomes_version_3_here() {
    let mut s = setup();
    assert_eq!(
        loan_version(&s),
        3,
        "a Deposit now writes the current version"
    );
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 1);
    assert_eq!(loan_version(&s), 1);
    run_valid(&mut s).unwrap();
    assert_eq!(loan_version(&s), card_margin::state::LOAN_VERSION);
}

#[test]
fn a_draw_on_a_loan_with_an_unknown_version_is_refused() {
    for version in [0u8, 2, 4, 255] {
        let mut s = setup();
        s.w.h.patch(&loan_address(&s.card), |d| d[8] = version);
        let a = Attempt::valid(&s);
        refused(&mut s, &a, "UnknownLoanVersion", "unknown version");
    }
}

/// The Player signs a Draw with `max_fee` at the fee they were shown; the admin raises the fee before it lands.
#[test]
fn a_draw_signed_for_one_fee_is_refused_after_the_configs_fee_is_raised() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.max_fee = Some(300_000);
    let attestor = Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap();
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    let ixs = build(&s, &a);
    let signed = s.w.h.sign_for_later(&player, &[&attestor], &ixs);

    let ix = update_config_ix(
        &s.w.admin.pubkey(),
        s.w.attestor,
        card_margin::state::Limits {
            fee_bps: 200,
            ..default_limits()
        },
    );
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
    let before = config_bytes(&s.w);
    let error = s.w.h.send_signed(signed).expect_err("the fee is now 2%");
    assert!(error.contains("FeeAboveMax"), "{error}");
    assert_eq!(config_bytes(&s.w), before);
    assert_eq!(loan(&s.w, &s.card).unwrap().state, LoanState::Deposited);
    assert_eq!(s.w.h.token_balance(&s.player_token), 0);
}

/// The Deadline a plain Draw gets in these tests: 72 hours of window less the 4 hour buffer.
const DEADLINE: i64 = NOW + 68 * HOUR;

#[test]
fn a_draw_accepts_a_deadline_equal_to_min_deadline_and_refuses_one_second_above() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.min_deadline = Some(DEADLINE + 1);
    refused(
        &mut s,
        &a,
        "DeadlineBelowMin",
        "one second above the Deadline",
    );
    let mut a = Attempt::valid(&s);
    a.min_deadline = Some(DEADLINE);
    run(&mut s, &a).unwrap();
    assert_eq!(loan(&s.w, &s.card).unwrap().deadline, DEADLINE);
}

/// The Player signs a Draw for the Deadline they were shown; the admin then changes a setting that would move it earlier.
#[test]
fn a_draw_signed_for_one_deadline_is_refused_after_the_config_moves_it_earlier() {
    let changes: Vec<(&str, Limits)> = vec![
        (
            "a larger window buffer",
            Limits {
                window_buffer_secs: 5 * 3_600,
                ..default_limits()
            },
        ),
        (
            "a shorter Longest Loan",
            Limits {
                longest_loan_secs: Some(3_600),
                ..default_limits()
            },
        ),
    ];
    for (what, limits) in changes {
        let mut s = setup();
        let mut a = Attempt::valid(&s);
        a.min_deadline = Some(DEADLINE);
        let attestor = Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap();
        let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
        let ixs = build(&s, &a);
        let signed = s.w.h.sign_for_later(&player, &[&attestor], &ixs);

        let ix = update_config_ix(&s.w.admin.pubkey(), s.w.attestor, limits);
        s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
        let before = config_bytes(&s.w);
        let error = s.w.h.send_signed(signed).expect_err(what);
        assert!(error.contains("DeadlineBelowMin"), "{what}: {error}");
        assert_eq!(config_bytes(&s.w), before, "{what}");
        assert_eq!(
            loan(&s.w, &s.card).unwrap().state,
            LoanState::Deposited,
            "{what}"
        );
        assert_eq!(s.w.h.token_balance(&s.player_token), 0, "{what}");
        assert!(
            s.w.h
                .svm
                .get_account(&claim_token_address(&s.player.pubkey()))
                .is_none_or(|a| a.data.is_empty()),
            "{what}: no account was created"
        );
    }
}

/// Baseline for the refactor of ticket 34: the compute units of a Draw, printed (run with `--nocapture`).
#[test]
fn compute_units_of_a_draw() {
    let mut s = setup_with_player(fixed_player());
    let a = Attempt::valid(&s);
    let ixs = build(&s, &a);
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    let attestor = Keypair::from_bytes(&a.attestor.to_bytes()).unwrap();
    let logs = s.w.h.send_logs(&player, &[&attestor], &ixs).unwrap();
    println!("CU draw: {}", program_cu(&logs));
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

fn pause(s: &mut Setup) {
    let ix = set_paused_ix(&s.w.admin.pubkey(), true);
    s.w.h.send(&s.w.admin, &[], &[ix]).unwrap();
}

#[test]
fn order_draw_checks_the_loan_number_before_paused() {
    let mut s = setup();
    pause(&mut s);
    let mut a = Attempt::valid(&s);
    a.loan_number = Some(2);
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "LoanNumberMismatch", "Paused");
}

#[test]
fn order_draw_checks_the_terms_version_before_the_loans_version() {
    let mut s = setup();
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 9);
    let mut a = Attempt::valid(&s);
    a.terms_version = Some(2);
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "WrongTermsVersion", "UnknownLoanVersion");
}

#[test]
fn order_draw_checks_the_loans_version_before_paused() {
    let mut s = setup();
    pause(&mut s);
    s.w.h.patch(&loan_address(&s.card), |d| d[8] = 9);
    let a = Attempt::valid(&s);
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "UnknownLoanVersion", "Paused");
}

#[test]
fn order_draw_checks_paused_before_the_treasury() {
    let mut s = setup();
    pause(&mut s);
    set_config(&mut s.w, |c| c.treasury = Pubkey::default());
    let a = Attempt::valid(&s);
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "Paused", "TreasuryNotSet");
}

#[test]
fn order_draw_checks_the_treasury_before_the_loans_state() {
    let mut s = setup();
    run_valid(&mut s).unwrap();
    set_config(&mut s.w, |c| c.treasury = Pubkey::default());
    let mut a = Attempt::valid(&s);
    a.quote.quote_id = 8;
    a.signed.quote.quote_id = 8;
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "TreasuryNotSet", "LoanAlreadyDrawn");
}

#[test]
fn order_draw_checks_an_expired_quote_before_the_window_and_the_fee() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.quote.expires_at = NOW - 1;
    a.signed.quote.expires_at = NOW - 1;
    a.window_end = NOW + 100 * HOUR;
    a.max_fee = Some(0);
    let error = run(&mut s, &a).expect_err("three faults");
    only_the_first_error(&error, "QuoteExpired", "WindowEndOutOfBounds");
    assert!(!error.contains("FeeAboveMax"), "{error}");
}

#[test]
fn order_draw_checks_the_window_before_the_share_limit() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.window_end = NOW + 100 * HOUR;
    a.principal = 250 * USDC;
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "WindowEndOutOfBounds", "AboveShareLimit");
}

#[test]
fn order_draw_checks_the_deadline_floor_before_the_smallest_draw() {
    let mut s = setup();
    let mut a = Attempt::valid(&s);
    a.min_deadline = Some(NOW + 70 * HOUR);
    a.principal = 5 * USDC;
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "DeadlineBelowMin", "BelowSmallestDraw");
}

#[test]
fn order_draw_checks_the_share_limit_before_the_loan_cap() {
    let mut s = setup();
    let a = Attempt::valid(&s).priced(50 * USDC);
    let mut a = a;
    a.principal = 250 * USDC;
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "AboveShareLimit", "AboveLoanCap");
}

#[test]
fn order_draw_checks_the_total_cap_before_the_fee_ceiling() {
    let mut s = setup();
    set_config(&mut s.w, |c| c.forfeited_unpaid = 1_000 * USDC);
    let mut a = Attempt::valid(&s);
    a.max_fee = Some(0);
    let error = run(&mut s, &a).expect_err("two faults");
    only_the_first_error(&error, "AboveTotalCap", "FeeAboveMax");
}

/// A Loan whose standard is not Core (a pNFT, or one this program does not know) is not Drawn by the Core instruction;
/// the Loan and the Config stay as they were, and the same Loan Draws once its standard is Core again.
#[test]
fn a_loan_of_another_standard_is_not_drawn_by_the_core_instruction() {
    for standard in [1u8, 2, 255] {
        let mut s = setup();
        s.w.h.patch(&loan_address(&s.card), |d| d[12] = standard);
        refused_valid(&mut s, "WrongCardStandard", "a Loan of another standard");
        s.w.h.patch(&loan_address(&s.card), |d| d[12] = 0);
        run_valid(&mut s).expect("a Core Loan Draws");
    }
}
