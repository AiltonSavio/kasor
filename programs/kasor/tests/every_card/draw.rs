use super::*;
use kasor::state::Limits;
use solana_sdk::instruction::Instruction;

const DEADLINE: i64 = NOW + 68 * HOUR;

fn draw_refused<C: CardUnderTest>(c: &mut C, result: Result<Vec<String>, String>, reason: &str) {
    let config_before = config_bytes(c.world());
    let error = result.expect_err(reason);
    assert!(error.contains(reason), "expected {reason}, got\n{error}");
    assert_eq!(
        config_bytes(c.world()),
        config_before,
        "{reason}: Config unchanged"
    );
    assert_eq!(c.usdc(&c.player_usdc()), 0, "{reason}: nothing paid");
    assert_eq!(c.loan().unwrap().state, LoanState::Deposited, "{reason}");
}

fn refused_draw<C: CardUnderTest>(c: &mut C, d: &CardDraw, reason: &str) {
    let result = c.draw(d);
    draw_refused(c, result, reason);
}

fn draws<C: CardUnderTest>(d: CardDraw) -> (C, Result<Vec<String>, String>) {
    let mut c = C::deposited();
    let result = c.draw(&d);
    (c, result)
}

fn with_limits<C: CardUnderTest>(limits: Limits) -> C {
    let mut c = C::deposited();
    let w = c.world_mut();
    let ix = update_config_ix(&w.admin.pubkey(), w.attestor, limits);
    let admin = copy_keypair(&w.admin);
    w.h.send(&admin, &[], &[ix]).unwrap();
    c
}

fn principal_of(price: u64, principal: u64) -> CardDraw {
    CardDraw {
        principal,
        price,
        ..CardDraw::valid()
    }
}

fn windowed(window_end: i64) -> CardDraw {
    CardDraw {
        window_end,
        ..CardDraw::valid()
    }
}

struct Signed {
    cc_program: Pubkey,
    mint: Pubkey,
    seller: Pubkey,
    asset: Pubkey,
}

fn honest<C: CardUnderTest>(c: &C) -> Signed {
    Signed {
        cc_program: pk(CC_PROGRAM),
        mint: pk(USDC_MINT),
        seller: c.custody(),
        asset: c.card(),
    }
}

fn digest<C: CardUnderTest>(c: &C, d: &CardDraw, signed: &Signed) -> Vec<u8> {
    let q = c.draw_quote(d);
    quote_digest_for(
        &signed.cc_program,
        &signed.mint,
        &signed.seller,
        &signed.asset,
        &q.destination_owner,
        q.price,
        q.expires_at,
        q.quote_id,
        &q.memo,
    )
    .to_vec()
}

fn spec(signer: &Keypair, message: Vec<u8>) -> Ed25519Spec {
    let signature: [u8; 64] = signer.sign_message(&message).as_ref().try_into().unwrap();
    Ed25519Spec::standard(signer.pubkey(), signature, message)
}

fn quote_signer<C: CardUnderTest>(c: &C) -> Keypair {
    copy_keypair(&c.world().h.quote_signer)
}

fn with_verify<C: CardUnderTest>(c: &C, verify: Vec<Instruction>) -> Vec<Instruction> {
    let mut ixs = c.draw_ixs(&CardDraw::valid());
    let at = ixs.len() - 2;
    ixs.splice(at..at + 1, verify);
    ixs
}

fn send_draw<C: CardUnderTest>(c: &mut C, ixs: &[Instruction]) -> Result<Vec<String>, String> {
    let (player, attestor) = (c.player(), copy_keypair(&c.world().attestor_key));
    c.world_mut().h.send_logs(&player, &[&attestor], ixs)
}

fn tamper_policy<C: CardUnderTest>(
    c: &mut C,
    change: impl FnOnce(&mut solana_sdk::account::Account),
) {
    let mut account = c.world().h.svm.get_account(&pk(POLICY)).unwrap();
    change(&mut account);
    c.world_mut()
        .h
        .svm
        .set_account(pk(POLICY), account)
        .unwrap();
}

/// A Draw encoded as an older client wrote it is refused and changes nothing. Arguments are Borsh-positional, so each
/// historical encoding is the current one with the later arguments removed: bytes 8..16 are `expected_loan_number`,
/// 16 is `terms_version`, 17..25 `max_fee`, 25..33 `min_deadline`.
///
/// The refusal is an abort, not a named error: the shorter data shifts every later field, Borsh reads the quote memo's
/// length from the wrong bytes and fails to allocate it, so the program panics before Anchor reports a deserialization
/// error. The transaction fails whole; the sender loses only the fee.
fn an_older_draw_is_refused<C: CardUnderTest>(removed: std::ops::Range<usize>, what: &str) {
    let mut c = C::deposited();
    let mut ixs = c.draw_ixs(&CardDraw::valid());
    ixs.last_mut().unwrap().data.drain(removed);
    let pool_before = c.usdc(&pool_token());
    let result = send_draw(&mut c, &ixs);
    let error = result.as_ref().expect_err(what).clone();
    assert!(
        error.contains("ProgramFailedToComplete") && error.contains("memory allocation failed"),
        "{what}: expected the allocation abort, got: {error}"
    );
    draw_refused(&mut c, result, "memory allocation failed");
    assert_eq!(
        c.usdc(&pool_token()),
        pool_before,
        "{what}: the Pool's balance"
    );
    assert!(
        c.holds_card(&c.custody()),
        "{what}: the Card stays in Custody"
    );
}

/// The Player's wallet as a wallet that carries data: the System program debits no such account.
fn carry_data<C: CardUnderTest>(c: &mut C) {
    let player = c.player().pubkey();
    let mut account = c.world().h.svm.get_account(&player).unwrap();
    account.data = vec![1, 2, 3];
    c.world_mut().h.svm.set_account(player, account).unwrap();
}

fn draw_paid_by_another<C: CardUnderTest>(c: &mut C) -> Result<Vec<String>, String> {
    let fee_payer = c.funded(1_000_000_000);
    let (player, attestor) = (c.player(), copy_keypair(&c.world().attestor_key));
    let ixs = c.draw_ixs(&CardDraw::valid());
    c.world_mut()
        .h
        .send_logs(&fee_payer, &[&player, &attestor], &ixs)
}

for_every_standard! {
    fn a_draw_with_no_claim_account_from_a_wallet_that_carries_data_is_refused<C>() {
        let mut c = C::deposited();
        assert!(is_closed(&c, &claim_token_address(&c.player().pubkey())), "no Claim account yet");
        carry_data(&mut c);
        let result = draw_paid_by_another(&mut c);
        draw_refused(&mut c, result, "PayerNotPlainWallet");
    }

    fn a_wallet_that_carries_data_draws_when_its_claim_account_is_there<C>() {
        let mut c = C::deposited();
        let player = c.player().pubkey();
        set_token_account(
            &mut c.world_mut().h.svm,
            &claim_token_address(&player),
            &pk(USDC_MINT),
            &claim_authority_address(&player),
            0,
        );
        carry_data(&mut c);
        draw_paid_by_another(&mut c).expect("nothing is debited from the Player");
        assert_eq!(c.loan().unwrap().state, LoanState::Drawn);
    }

    fn a_memo_at_the_standards_limit_is_accepted_and_one_byte_more_is_refused<C>() {
        let mut c = C::deposited();
        let with_memo = |len| CardDraw { memo_len: Some(len), ..CardDraw::valid() };
        refused_draw(&mut c, &with_memo(C::MEMO_LIMIT + 1), "MemoTooLong");
        c.draw(&with_memo(C::MEMO_LIMIT)).expect("a memo at the limit");
        assert_eq!(c.loan().unwrap().state, LoanState::Drawn);
    }

    fn a_quote_signed_by_another_key_is_refused<C>() {
        let mut c = C::deposited();
        let message = digest(&c, &CardDraw::valid(), &honest(&c));
        let ixs = with_verify(&c, vec![spec(&Keypair::new(), message).instruction()]);
        let result = send_draw(&mut c, &ixs);
        draw_refused(&mut c, result, "QuoteSignerMismatch");
    }

    fn a_quote_for_another_seller_card_mint_or_program_is_refused<C>() {
        for what in ["names the Player", "another seller", "another Card", "another payment mint", "another cc_buyback id"] {
            let mut c = C::deposited();
            let mut signed = honest(&c);
            match what {
                "names the Player" => signed.seller = c.player().pubkey(),
                "another seller" => signed.seller = Pubkey::new_unique(),
                "another Card" => signed.asset = Pubkey::new_unique(),
                "another payment mint" => signed.mint = Pubkey::new_unique(),
                _ => signed.cc_program = Pubkey::new_unique(),
            }
            let message = digest(&c, &CardDraw::valid(), &signed);
            let ixs = with_verify(&c, vec![spec(&quote_signer(&c), message).instruction()]);
            let result = send_draw(&mut c, &ixs);
            draw_refused(&mut c, result, "QuoteMessageMismatch");
        }
    }

    fn a_quote_whose_arguments_differ_from_what_was_signed_is_refused<C>() {
        let valid = CardDraw::valid();
        for (what, sent) in [
            ("price", CardDraw { price: valid.price + 1, ..valid.clone() }),
            ("expiry", CardDraw { expires_at: Some(valid.quote().expires_at + 1), ..valid.clone() }),
            ("quote id", CardDraw { quote_id: valid.quote_id + 1, ..valid.clone() }),
            ("destination", CardDraw { destination_owner: Some(Pubkey::new_unique()), ..valid.clone() }),
            ("memo", CardDraw { memo_len: Some(valid.quote().memo.len() + 1), ..valid.clone() }),
        ] {
            let mut c = C::deposited();
            let signed = c.draw_ixs(&valid);
            let mut ixs = c.draw_ixs(&sent);
            let at = ixs.len() - 2;
            ixs[at] = signed[at].clone();
            let result = send_draw(&mut c, &ixs);
            let error = result.as_ref().expect_err(what).clone();
            assert!(error.contains("QuoteMessageMismatch"), "{what}: {error}");
            draw_refused(&mut c, result, "QuoteMessageMismatch");
        }
    }

    fn an_ed25519_instruction_with_two_signatures_is_refused<C>() {
        let mut c = C::deposited();
        let s = spec(&quote_signer(&c), digest(&c, &CardDraw::valid(), &honest(&c)));
        let ixs = with_verify(&c, vec![Ed25519Spec::two_signatures(s.public_key, s.signature, s.message)]);
        let result = send_draw(&mut c, &ixs);
        draw_refused(&mut c, result, "Ed25519WrongSignatureCount");
    }

    fn an_ed25519_instruction_that_points_at_another_instruction_is_refused<C>() {
        for (what, slot) in [("signature", 1usize), ("public key", 3), ("message", 6)] {
            let mut c = C::deposited();
            let honest_spec = spec(&quote_signer(&c), digest(&c, &CardDraw::valid(), &honest(&c)));
            let mut pointing = honest_spec.clone();
            pointing.offsets[slot] = 1;
            let ixs = with_verify(&c, vec![pointing.instruction(), honest_spec.instruction()]);
            let result = send_draw(&mut c, &ixs);
            let error = result.as_ref().expect_err(what).clone();
            assert!(error.contains("Ed25519ReferencesAnotherInstruction"), "{what}: {error}");
            draw_refused(&mut c, result, "Ed25519ReferencesAnotherInstruction");
        }
    }

    fn an_ed25519_message_that_is_not_32_bytes_is_refused<C>() {
        for len in [31usize, 33] {
            let mut c = C::deposited();
            let ixs = with_verify(&c, vec![spec(&quote_signer(&c), vec![9u8; len]).instruction()]);
            let result = send_draw(&mut c, &ixs);
            draw_refused(&mut c, result, "Ed25519WrongMessageSize");
        }
    }

    fn an_instruction_index_that_is_not_an_ed25519_instruction_is_refused<C>() {
        let mut c = C::deposited();
        let mut ixs = c.draw_ixs(&CardDraw::valid());
        let at = (ixs.len() - 1) as u16;
        let data = &mut ixs.last_mut().unwrap().data;
        let len = data.len();
        data[len - 2..].copy_from_slice(&at.to_le_bytes());
        let result = send_draw(&mut c, &ixs);
        draw_refused(&mut c, result, "NotAnEd25519Instruction");
    }

    fn a_fake_instructions_sysvar_is_refused<C>() {
        let mut c = C::deposited();
        let mut ixs = c.draw_ixs(&CardDraw::valid());
        replace_account(ixs.last_mut().unwrap(), &pk(SYSVAR_INSTRUCTIONS), Pubkey::new_unique());
        let result = send_draw(&mut c, &ixs);
        draw_refused(&mut c, result, "NotInstructionsSysvar");
    }

    fn a_policy_account_with_another_owner_length_or_discriminator_is_refused<C>() {
        for (what, reason) in [
            ("owner", "PolicyNotOwnedByCcBuyback"),
            ("shorter", "PolicyWrongLength"),
            ("longer", "PolicyWrongLength"),
            ("discriminator", "PolicyWrongDiscriminator"),
        ] {
            let mut c = C::deposited();
            tamper_policy(&mut c, |a| match what {
                "owner" => a.owner = solana_sdk::system_program::id(),
                "shorter" => {
                    a.data.pop();
                }
                "longer" => a.data.push(0),
                _ => a.data[0] ^= 1,
            });
            let result = c.draw(&CardDraw::valid());
            let error = result.as_ref().expect_err(what).clone();
            assert!(error.contains(reason), "{what}: {error}");
            draw_refused(&mut c, result, reason);
        }
    }

    fn a_policy_account_at_another_address_is_refused<C>() {
        let mut c = C::deposited();
        let policy = c.world().h.svm.get_account(&pk(POLICY)).unwrap();
        let other = Pubkey::new_unique();
        c.world_mut().h.svm.set_account(other, policy).unwrap();
        let mut ixs = c.draw_ixs(&CardDraw::valid());
        replace_account(ixs.last_mut().unwrap(), &pk(POLICY), other);
        let result = send_draw(&mut c, &ixs);
        draw_refused(&mut c, result, "PolicyAddressMismatch");
    }

    fn only_the_loans_player_may_draw<C>() {
        let mut c = C::deposited();
        let impostor = c.funded(1_000_000_000);
        let usdc = player_token_for(c.world_mut(), &impostor.pubkey());
        let player = c.player().pubkey();
        let mut ixs = c.draw_ixs(&CardDraw::valid());
        let draw = ixs.last_mut().unwrap();
        for (theirs, ours) in [
            (player, impostor.pubkey()),
            (c.player_usdc(), usdc),
            (claim_authority_address(&player), claim_authority_address(&impostor.pubkey())),
            (claim_token_address(&player), claim_token_address(&impostor.pubkey())),
        ] {
            replace_account(draw, &theirs, ours);
        }
        let attestor = copy_keypair(&c.world().attestor_key);
        let pool_before = c.usdc(&pool_token());
        let result = c.world_mut().h.send_logs(&impostor, &[&attestor], &ixs);
        draw_refused(&mut c, result, "NotLoanPlayer");
        assert_eq!(c.usdc(&usdc), 0, "nothing reached the impostor");
        assert_eq!(c.usdc(&pool_token()), pool_before);
    }

    fn an_old_draw_encoding_of_main_is_never_accepted_and_changes_nothing<C>() {
        an_older_draw_is_refused::<C>(16..33, "the Draw of main");
    }

    fn an_old_draw_encoding_of_55626db_is_never_accepted_and_changes_nothing<C>() {
        an_older_draw_is_refused::<C>(25..33, "the Draw of 55626db");
    }

    fn a_valid_draw_pays_the_principal_and_draws_the_loan<C>() {
        let mut c = C::deposited();
        let pool_before = c.usdc(&pool_token());
        c.draw(&CardDraw::valid()).unwrap();

        assert_eq!(c.usdc(&c.player_usdc()), 30 * USDC);
        assert_eq!(c.usdc(&pool_token()), pool_before - 30 * USDC);
        assert!(c.holds_card(&c.custody()), "the Card stays in the Custody");
        let l = c.loan().unwrap();
        assert_eq!(l.state, LoanState::Drawn);
        assert_eq!(l.standard, C::STANDARD, "the standard is written once, at the Deposit");
        assert_eq!(l.card, c.card());
        assert_eq!(l.principal, 30 * USDC);
        assert_eq!(l.fee, 300_000, "1% of 30 USDC");
        assert_eq!(l.floor, 50 * USDC, "the Floor is the Quote's price");
        assert_eq!(l.window_end, NOW + 72 * HOUR);
        assert_eq!(l.deadline, DEADLINE, "window end minus the 4 hour buffer");
        assert_eq!(l.recovery_at, l.window_end - 3_600, "the recovery interval opens an hour before the window ends");
        assert_eq!(l.drawn_at, NOW);
        assert_eq!(config(c.world()).outstanding_principal, 30 * USDC);
    }

    fn the_fee_is_rounded_up<C>() {
        let (c, result) = draws::<C>(principal_of(50 * USDC, 10 * USDC + 1));
        result.unwrap();
        assert_eq!(c.loan().unwrap().fee, 100_001);
    }

    fn a_second_draw_on_the_same_loan_is_refused<C>() {
        let mut c = C::drawn();
        let error = c
            .draw(&CardDraw { quote_id: 8, ..CardDraw::valid() })
            .expect_err("second draw");
        assert!(error.contains("LoanAlreadyDrawn"), "{error}");
        assert_eq!(c.usdc(&c.player_usdc()), 30 * USDC);
        assert_eq!(config(c.world()).outstanding_principal, 30 * USDC);
    }

    fn a_draw_is_refused_while_paused<C>() {
        let mut c = C::deposited();
        c.pause();
        refused_draw(&mut c, &CardDraw::valid(), "Paused");
    }

    fn no_attestor_signature_and_a_wrong_attestor_are_refused<C>() {
        let mut c = C::deposited();
        let player = c.player();
        let attestor = c.world().attestor;
        let mut ixs = c.draw_ixs(&CardDraw::valid());
        let draw = ixs.last_mut().unwrap();
        let at = draw.accounts.iter().position(|m| m.pubkey == attestor).unwrap();
        draw.accounts[at].is_signer = false;
        let result = c.world_mut().h.send_logs(&player, &[], &ixs);
        draw_refused(&mut c, result, "AccountNotSigner");

        let impostor = Keypair::new();
        let mut ixs = c.draw_ixs(&CardDraw::valid());
        replace_account(ixs.last_mut().unwrap(), &attestor, impostor.pubkey());
        let result = c.world_mut().h.send_logs(&player, &[&impostor], &ixs);
        draw_refused(&mut c, result, "NotAttestor");
    }

    fn a_quote_for_another_card_is_refused<C>() {
        let mut c = C::deposited();
        let d = CardDraw {
            signed_asset: Some(Pubkey::new_unique()),
            ..CardDraw::valid()
        };
        refused_draw(&mut c, &d, "QuoteMessageMismatch");
    }

    fn an_expired_quote_is_refused_and_one_that_expires_a_second_later_is_not<C>() {
        let mut c = C::deposited();
        for at in [NOW - 1, NOW] {
            let d = CardDraw { expires_at: Some(at), ..CardDraw::valid() };
            refused_draw(&mut c, &d, "QuoteExpired");
        }
        c.draw(&CardDraw { expires_at: Some(NOW + 1), ..CardDraw::valid() }).unwrap();
    }

    fn the_smallest_draw_is_ten_dollars<C>() {
        draws::<C>(principal_of(50 * USDC, 10 * USDC)).1.unwrap();
        assert_refused(
            draws::<C>(principal_of(50 * USDC, 10 * USDC - 1)).1,
            "BelowSmallestDraw",
            "one under the smallest draw",
        );
    }

    fn the_largest_draw_is_the_share_of_the_buyback_price_rounded_down<C>() {
        draws::<C>(principal_of(50 * USDC, 37_500_000)).1.unwrap();
        assert_refused(draws::<C>(principal_of(50 * USDC, 37_500_001)).1, "AboveShareLimit", "one over the share");
        draws::<C>(principal_of(50 * USDC + 1, 37_500_000)).1.unwrap();
        assert_refused(draws::<C>(principal_of(50 * USDC + 1, 37_500_001)).1, "AboveShareLimit", "rounded down");
    }

    fn the_largest_single_loan_is_the_cap<C>() {
        draws::<C>(principal_of(400 * USDC, 200 * USDC)).1.unwrap();
        assert_refused(
            draws::<C>(principal_of(400 * USDC, 200 * USDC + 1)).1,
            "AboveLoanCap",
            "one over the single-loan cap",
        );
    }

    fn the_total_outstanding_is_capped<C>() {
        let total = |outstanding: u64| {
            let mut c = C::deposited();
            set_config(c.world_mut(), |config| config.outstanding_principal = outstanding);
            c.draw(&CardDraw::valid())
        };
        total(1_000 * USDC - 30 * USDC).unwrap();
        assert_refused(total(1_000 * USDC - 30 * USDC + 1), "AboveTotalCap", "one over the total");
        assert_refused(total(u64::MAX - 1), "AboveTotalCap", "overflow");
    }

    fn the_window_end_must_be_in_the_future_and_within_the_configured_limit<C>() {
        draws::<C>(windowed(NOW + 72 * HOUR)).1.unwrap();
        assert_refused(draws::<C>(windowed(NOW + 72 * HOUR + 1)).1, "WindowEndOutOfBounds", "past the limit");
        assert_refused(draws::<C>(windowed(NOW)).1, "WindowEndOutOfBounds", "now");
        assert_refused(draws::<C>(windowed(NOW - 1)).1, "WindowEndOutOfBounds", "past");
    }

    fn the_deadline_needs_at_least_the_least_time_left<C>() {
        draws::<C>(windowed(NOW + 6 * HOUR)).1.unwrap();
        assert_refused(draws::<C>(windowed(NOW + 6 * HOUR - 1)).1, "TooLittleTimeLeft", "one second short");
    }

    fn the_window_limit_comes_from_the_config<C>() {
        let mut c = with_limits::<C>(Limits {
            max_window_secs: 31 * 24 * HOUR,
            ..default_limits()
        });
        c.draw(&windowed(NOW + 30 * 24 * HOUR)).unwrap();
        assert_eq!(c.loan().unwrap().deadline, NOW + 30 * 24 * HOUR - 4 * HOUR);
    }

    fn the_deadline_is_the_earlier_of_the_window_deadline_and_the_longest_loan<C>() {
        let with_longest = |longest: i64| {
            let mut c = with_limits::<C>(Limits {
                longest_loan_secs: Some(longest),
                ..default_limits()
            });
            c.draw(&windowed(NOW + 6 * HOUR)).unwrap();
            c.loan().unwrap().deadline
        };
        assert_eq!(with_longest(900), NOW + 900, "a 15 minute Longest Loan with 2 hours least time left");
        assert_eq!(with_longest(30 * HOUR), NOW + 2 * HOUR, "the window deadline comes first");
        assert_eq!(with_longest(2 * HOUR), NOW + 2 * HOUR, "equal");
    }

    fn a_draw_for_another_loan_number_is_refused_before_anything_moves<C>() {
        let mut c = C::deposited();
        refused_draw(&mut c, &CardDraw { loan_number: Some(2), ..CardDraw::valid() }, "LoanNumberMismatch");
    }

    fn a_draw_with_another_terms_version_is_refused<C>() {
        for version in [0u8, 1, 2, 4, 255] {
            let mut c = C::deposited();
            refused_draw(&mut c, &CardDraw { terms_version: Some(version), ..CardDraw::valid() }, "WrongTermsVersion");
        }
    }

    fn a_draw_with_a_fee_above_max_fee_is_refused_and_one_at_the_fee_is_not<C>() {
        let mut c = C::deposited();
        refused_draw(&mut c, &CardDraw { max_fee: Some(299_999), ..CardDraw::valid() }, "FeeAboveMax");
        c.draw(&CardDraw { max_fee: Some(300_000), ..CardDraw::valid() }).unwrap();
    }

    fn a_draw_accepts_a_deadline_equal_to_min_deadline_and_refuses_one_second_above<C>() {
        let mut c = C::deposited();
        refused_draw(&mut c, &CardDraw { min_deadline: Some(DEADLINE + 1), ..CardDraw::valid() }, "DeadlineBelowMin");
        c.draw(&CardDraw { min_deadline: Some(DEADLINE), ..CardDraw::valid() }).unwrap();
        assert_eq!(c.loan().unwrap().deadline, DEADLINE);
    }

    fn a_draw_signed_for_one_fee_or_deadline_is_refused_after_the_config_changes_it<C>() {
        for (what, limits, reason) in [
            ("a higher fee", Limits { fee_bps: 200, ..default_limits() }, "FeeAboveMax"),
            ("a larger window buffer", Limits { window_buffer_secs: 5 * 3_600, ..default_limits() }, "DeadlineBelowMin"),
            ("a shorter Longest Loan", Limits { longest_loan_secs: Some(3_600), ..default_limits() }, "DeadlineBelowMin"),
        ] {
            let mut c = C::deposited();
            let d = CardDraw {
                max_fee: Some(300_000),
                min_deadline: Some(DEADLINE),
                ..CardDraw::valid()
            };
            let ixs = c.draw_ixs(&d);
            let (player, attestor) = (c.player(), copy_keypair(&c.world().attestor_key));
            let signed = c.world_mut().h.sign_for_later(&player, &[&attestor], &ixs);
            let w = c.world_mut();
            let ix = update_config_ix(&w.admin.pubkey(), w.attestor, limits);
            let admin = copy_keypair(&w.admin);
            w.h.send(&admin, &[], &[ix]).unwrap();
            let result = c.world_mut().h.send_signed(signed);
            draw_refused(&mut c, result, reason);
            assert!(
                is_closed(&c, &claim_token_address(&player.pubkey())),
                "{what}: no account was created"
            );
        }
    }

    fn a_draw_writes_version_3_and_a_loan_deposited_under_version_1_becomes_version_3_here<C>() {
        let mut c = C::deposited();
        assert_eq!(c.loan().unwrap().version, 3, "a Deposit writes the current version");
        c.patch_loan(VERSION_AT, 1);
        assert_eq!(c.loan().unwrap().version, 1);
        c.draw(&CardDraw::valid()).unwrap();
        assert_eq!(c.loan().unwrap().version, kasor::state::LOAN_VERSION);
    }

    fn a_draw_on_a_loan_with_an_unknown_version_is_refused<C>() {
        for version in [0u8, 2, 4, 255] {
            let mut c = C::deposited();
            c.patch_loan(VERSION_AT, version);
            refused_draw(&mut c, &CardDraw::valid(), "UnknownLoanVersion");
        }
    }

    fn a_loan_of_another_standard_is_not_drawn<C>() {
        for standard in other_standards::<C>() {
            let mut c = C::deposited();
            c.patch_loan(STANDARD_AT, standard);
            refused_draw(&mut c, &CardDraw::valid(), "WrongCardStandard");
            c.patch_loan(STANDARD_AT, C::STANDARD);
            c.draw(&CardDraw::valid()).expect("the Loan Draws through its own standard");
        }
    }

    fn order_draw_checks_the_loan_number_before_paused<C>() {
        let mut c = C::deposited();
        c.pause();
        let error = c.draw(&CardDraw { loan_number: Some(2), ..CardDraw::valid() }).expect_err("two faults");
        only_the_first_error(&error, "LoanNumberMismatch", "Paused");
    }

    fn order_draw_checks_the_terms_version_before_the_loans_version<C>() {
        let mut c = C::deposited();
        c.patch_loan(VERSION_AT, 9);
        let error = c.draw(&CardDraw { terms_version: Some(2), ..CardDraw::valid() }).expect_err("two faults");
        only_the_first_error(&error, "WrongTermsVersion", "UnknownLoanVersion");
    }

    fn order_draw_checks_the_loans_version_before_paused<C>() {
        let mut c = C::deposited();
        c.pause();
        c.patch_loan(VERSION_AT, 9);
        let error = c.draw(&CardDraw::valid()).expect_err("two faults");
        only_the_first_error(&error, "UnknownLoanVersion", "Paused");
    }

    fn order_draw_checks_paused_before_the_treasury<C>() {
        let mut c = C::deposited();
        c.pause();
        set_config(c.world_mut(), |config| config.treasury = Pubkey::default());
        let error = c.draw(&CardDraw::valid()).expect_err("two faults");
        only_the_first_error(&error, "Paused", "TreasuryNotSet");
    }

    fn order_draw_checks_the_treasury_before_the_loans_state<C>() {
        let mut c = C::drawn();
        set_config(c.world_mut(), |config| config.treasury = Pubkey::default());
        let error = c.draw(&CardDraw { quote_id: 8, ..CardDraw::valid() }).expect_err("two faults");
        only_the_first_error(&error, "TreasuryNotSet", "LoanAlreadyDrawn");
    }

    fn order_draw_checks_an_expired_quote_before_the_window_and_the_fee<C>() {
        let mut c = C::deposited();
        let d = CardDraw {
            expires_at: Some(NOW - 1),
            window_end: NOW + 100 * HOUR,
            max_fee: Some(0),
            ..CardDraw::valid()
        };
        let error = c.draw(&d).expect_err("three faults");
        only_the_first_error(&error, "QuoteExpired", "WindowEndOutOfBounds");
        assert!(!error.contains("FeeAboveMax"), "{error}");
    }

    fn order_draw_checks_the_window_before_the_share_limit<C>() {
        let mut c = C::deposited();
        let d = CardDraw {
            window_end: NOW + 100 * HOUR,
            principal: 250 * USDC,
            ..CardDraw::valid()
        };
        let error = c.draw(&d).expect_err("two faults");
        only_the_first_error(&error, "WindowEndOutOfBounds", "AboveShareLimit");
    }

    fn order_draw_checks_the_deadline_floor_before_the_smallest_draw<C>() {
        let mut c = C::deposited();
        let d = CardDraw {
            min_deadline: Some(NOW + 70 * HOUR),
            principal: 5 * USDC,
            ..CardDraw::valid()
        };
        let error = c.draw(&d).expect_err("two faults");
        only_the_first_error(&error, "DeadlineBelowMin", "BelowSmallestDraw");
    }

    fn order_draw_checks_the_share_limit_before_the_loan_cap<C>() {
        let mut c = C::deposited();
        let error = c.draw(&principal_of(50 * USDC, 250 * USDC)).expect_err("two faults");
        only_the_first_error(&error, "AboveShareLimit", "AboveLoanCap");
    }

    fn order_draw_checks_the_total_cap_before_the_fee_ceiling<C>() {
        let mut c = C::deposited();
        set_config(c.world_mut(), |config| config.forfeited_unpaid = 1_000 * USDC);
        let error = c.draw(&CardDraw { max_fee: Some(0), ..CardDraw::valid() }).expect_err("two faults");
        only_the_first_error(&error, "AboveTotalCap", "FeeAboveMax");
    }
}
