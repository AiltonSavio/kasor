mod common;

use card_margin::{instruction::Draw, quote::QuoteArgs, state::LoanState};
use common::*;
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

const HOUR: i64 = 3_600;

type EdBuilder = Box<dyn Fn(&Ed25519Spec) -> Vec<Instruction>>;
type QuoteChange = Box<dyn Fn(&mut QuoteArgs)>;

struct Setup {
    w: World,
    player: Keypair,
    card: Pubkey,
    collection: Pubkey,
    custody: Pubkey,
    player_token: Pubkey,
}

fn setup() -> Setup {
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
    Setup {
        w,
        player,
        card,
        collection,
        custody: custody_address(&card),
        player_token,
    }
}

fn player_token_for(w: &mut World, player: &Pubkey) -> Pubkey {
    let token = anchor_spl::associated_token::get_associated_token_address(player, &pk(USDC_MINT));
    set_token_account(&mut w.h.svm, &token, &pk(USDC_MINT), player, 0);
    token
}

#[derive(Clone)]
struct Signed {
    seller: Pubkey,
    asset: Pubkey,
    mint: Pubkey,
    cc_program: Pubkey,
    quote: QuoteArgs,
}

struct Attempt {
    principal: u64,
    quote: QuoteArgs,
    window_end: i64,
    signed: Signed,
    signer: Keypair,
    attestor: Keypair,
    attestor_signs: bool,
    fake_sysvar: bool,
    before: Vec<Instruction>,
    ed_index: Option<u16>,
    ed_instruction: Option<EdBuilder>,
}

fn quote_args(price: u64) -> QuoteArgs {
    QuoteArgs {
        price,
        expires_at: NOW + 600,
        quote_id: 7,
        destination_owner: pk(DESTINATION_OWNER),
        memo: "draw-test:buyback".to_string(),
    }
}

impl Attempt {
    fn valid(s: &Setup) -> Self {
        let quote = quote_args(50 * USDC);
        Attempt {
            principal: 30 * USDC,
            window_end: NOW + 72 * HOUR,
            signed: Signed {
                seller: s.custody,
                asset: s.card,
                mint: pk(USDC_MINT),
                cc_program: pk(CC_PROGRAM),
                quote: quote.clone(),
            },
            quote,
            signer: Keypair::from_bytes(&s.w.h.quote_signer.to_bytes()).unwrap(),
            attestor: Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap(),
            attestor_signs: true,
            fake_sysvar: false,
            before: vec![],
            ed_index: None,
            ed_instruction: None,
        }
    }

    fn priced(mut self, price: u64) -> Self {
        self.quote.price = price;
        self.signed.quote.price = price;
        self
    }
}

fn run(s: &mut Setup, a: &Attempt) -> Result<(), String> {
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
    let spec = Ed25519Spec::standard(a.signer.pubkey(), signature, digest.to_vec());
    let mut ixs = a.before.clone();
    let ed_at = ixs.len() as u16;
    match &a.ed_instruction {
        Some(build) => ixs.extend(build(&spec)),
        None => ixs.push(spec.instruction()),
    }
    let mut draw = draw_ix(
        &s.player.pubkey(),
        &a.attestor.pubkey(),
        &s.card,
        &s.collection,
        &s.player_token,
        Draw {
            principal: a.principal,
            quote: a.quote.clone(),
            window_end: a.window_end,
            ed25519_ix_index: a.ed_index.unwrap_or(ed_at),
        },
    );
    if !a.attestor_signs {
        draw.accounts[1].is_signer = false;
    }
    if a.fake_sysvar {
        let fake = draw
            .accounts
            .iter_mut()
            .find(|m| m.pubkey == anchor_lang::solana_program::sysvar::instructions::ID)
            .unwrap();
        fake.pubkey = Pubkey::new_unique();
    }
    ixs.push(draw);
    let attestor = [&a.attestor];
    let extra: &[&Keypair] = if a.attestor_signs { &attestor } else { &[] };
    s.w.h.send(&s.player, extra, &ixs)
}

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
