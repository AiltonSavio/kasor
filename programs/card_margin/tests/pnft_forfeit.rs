//! `forfeit_pnft`: anyone, after the opening time, sends the pNFT to the Treasury's token account (created by the caller
//! when absent), closes the Custody's emptied token account and any closable receipt account to the caller, pays the
//! Loan's rent to the Player, and moves the principal from the open total to the forfeited total.
mod common;

use card_margin::state::LoanState;
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

fn treasury_token(s: &PnftSetup) -> Pubkey {
    ata(&s.w.treasury.pubkey(), &s.k.mint)
}

fn at_opening(s: &mut PnftSetup) -> Keypair {
    let at = s.opening();
    s.w.h.set_time(at);
    s.funded(5_000_000_000)
}

/// A refused forfeiture changes nothing: the pNFT stays in the Custody, the Loan stays Drawn, the totals are as they were.
fn refused(s: &mut PnftSetup, caller: &Keypair, loan_number: u64, reason: &str, what: &str) {
    let config_before = config_bytes(&s.w);
    let caller_before = s.lamports(&caller.pubkey());
    let result = s.forfeit(caller, loan_number);
    assert_refused(result, reason, what);
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn, "{what}");
    assert_eq!(
        s.w.h.token_balance(&s.k.custody_token),
        1,
        "{what}: the pNFT stays in the Custody"
    );
    assert_eq!(config_bytes(&s.w), config_before, "{what}: Config");
    assert!(
        s.lamports(&caller.pubkey()) + SIGNATURE_FEE >= caller_before,
        "{what}: nothing but the fee left the caller"
    );
}

#[test]
fn a_stranger_forfeits_and_every_lamport_is_accounted_for() {
    let mut s = pnft_drawn();
    let (player, k) = (s.player.pubkey(), s.k.clone());
    let caller = at_opening(&mut s);
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let (player_before, caller_before) = (s.lamports(&player), s.lamports(&caller.pubkey()));
    let treasury_token = treasury_token(&s);

    let logs = s.forfeit(&caller, 1).expect("a stranger's forfeiture");
    println!("CU forfeit_pnft: {}", program_cu(&logs));
    assert_eq!(
        s.w.h.token_balance(&treasury_token),
        1,
        "the pNFT is the Treasury's"
    );
    assert!(s.loan().is_none(), "the Loan is closed");
    assert!(!exists(&s.w.h, &k.custody_token) && !exists(&s.w.h, &k.custody_record));
    let c = config(&s.w);
    assert_eq!(
        (c.outstanding_principal, c.forfeited_unpaid),
        (0, 30 * USDC)
    );
    assert_eq!(
        s.lamports(&player),
        player_before + loan_rent,
        "the Player is credited the Loan's rent only"
    );
    // The caller is the fee payer and the transfer's payer: the Custody's token account rent and record refund come in,
    // the Treasury's new token account and record go out.
    assert_eq!(
        s.lamports(&caller.pubkey()),
        caller_before - SIGNATURE_FEE + TOKEN_ACCOUNT_RENT + NEW_RECORD_RENT
            - TOKEN_ACCOUNT_RENT
            - NEW_RECORD_RENT,
        "the caller's lamports, exactly"
    );
    assert_eq!(s.lamports(&treasury_token), TOKEN_ACCOUNT_RENT);
    assert_eq!(
        s.lamports(&token_record(&k.mint, &treasury_token)),
        NEW_RECORD_RENT
    );
}

#[test]
fn an_executable_player_does_not_stop_a_forfeiture() {
    let mut s = pnft_drawn();
    let (player, k) = (s.player.pubkey(), s.k.clone());
    let caller = at_opening(&mut s);
    s.make_executable(&player);
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let before = s.lamports(&player);
    s.forfeit(&caller, 1).expect("an executable Player");
    assert_eq!(s.lamports(&player), before + loan_rent);
}

#[test]
fn a_receipt_balance_is_swept_to_the_claim_account_and_the_account_closes_to_the_caller() {
    let mut s = pnft_drawn();
    let k = s.k.clone();
    let caller = at_opening(&mut s);
    let receipt = custody_token_address(&k.mint);
    set_token_account(
        &mut s.w.h.svm,
        &receipt,
        &pk(USDC_MINT),
        &k.custody,
        9 * USDC,
    );
    let receipt_rent = s.lamports(&receipt);
    let before = s.lamports(&caller.pubkey());
    s.forfeit(&caller, 1)
        .expect("a forfeiture with a funded receipt account");
    assert_eq!(
        s.w.h
            .token_balance(&claim_token_address(&s.player.pubkey())),
        9 * USDC
    );
    assert!(!exists(&s.w.h, &receipt), "the receipt account is closed");
    assert_eq!(
        s.lamports(&caller.pubkey()),
        before - SIGNATURE_FEE + receipt_rent,
        "its rent went to the caller"
    );
}

#[test]
fn a_treasury_token_account_created_by_anyone_is_used_if_it_is_clean() {
    let mut s = pnft_drawn();
    let (caller, k) = (at_opening(&mut s), s.k.clone());
    let token = treasury_token(&s);
    set_token_account(&mut s.w.h.svm, &token, &k.mint, &s.w.treasury.pubkey(), 0);
    s.w.h.patch(&token, |d| d[108] = 1);
    let before = s.lamports(&caller.pubkey());
    s.forfeit(&caller, 1)
        .expect("a clean pre-created Treasury token account");
    assert_eq!(s.w.h.token_balance(&token), 1);
    assert_eq!(
        s.lamports(&caller.pubkey()),
        before - SIGNATURE_FEE + TOKEN_ACCOUNT_RENT,
        "the caller does not pay for the token account; the record refund and the new record cancel"
    );
}

#[test]
fn a_treasury_token_account_with_the_wrong_mint_owner_delegate_or_authority_is_refused() {
    type Change = Box<dyn Fn(&mut Vec<u8>)>;
    let cases: Vec<(&str, Change)> = vec![
        (
            "another owner",
            Box::new(|d| d[32..64].copy_from_slice(Pubkey::new_unique().as_ref())),
        ),
        (
            "another mint",
            Box::new(|d| d[0..32].copy_from_slice(Pubkey::new_unique().as_ref())),
        ),
        (
            "an SPL delegate",
            Box::new(|d| {
                d[72..76].copy_from_slice(&1u32.to_le_bytes());
                d[76..108].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
        ),
        (
            "a close authority",
            Box::new(|d| {
                d[129..133].copy_from_slice(&1u32.to_le_bytes());
                d[133..165].copy_from_slice(Pubkey::new_unique().as_ref());
            }),
        ),
    ];
    for (what, change) in cases {
        let mut s = pnft_drawn();
        let (caller, k) = (at_opening(&mut s), s.k.clone());
        let token = treasury_token(&s);
        set_token_account(&mut s.w.h.svm, &token, &k.mint, &s.w.treasury.pubkey(), 0);
        s.w.h.patch(&token, |d| change(d));
        refused(&mut s, &caller, 1, "WrongTreasuryToken", what);
    }
}

#[test]
fn the_opening_time_the_loan_number_and_the_version_are_checked_as_for_a_core_card() {
    let mut s = pnft_drawn();
    let caller = s.funded(5_000_000_000);
    let at = s.opening();
    s.w.h.set_time(at - 1);
    refused(
        &mut s,
        &caller,
        1,
        "ForfeitNotOpen",
        "one second before the opening time",
    );
    s.w.h.set_time(at);
    refused(
        &mut s,
        &caller,
        2,
        "LoanNumberMismatch",
        "a wrong Loan number",
    );
    let loan = loan_address(&s.k.mint);
    s.w.h.patch(&loan, |d| d[8] = 1);
    refused(
        &mut s,
        &caller,
        1,
        "ForfeitNeedsVersion3",
        "a version 1 Loan",
    );
    s.w.h.patch(&loan, |d| d[8] = 3);
    s.forfeit(&caller, 1).expect("at the opening time");
}

#[test]
fn only_the_configs_treasury_may_receive_the_pnft() {
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    let other = Keypair::new();
    let ix = forfeit_pnft_ix(&s.k, &caller.pubkey(), &other.pubkey(), 1);
    let result = s.w.h.send_logs(&caller, &[], &[budget(), ix]);
    assert_refused(
        result,
        "WrongTreasury",
        "a recipient that is not the Treasury",
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

#[test]
fn a_loan_of_the_other_standard_is_refused_both_ways() {
    // The Core `forfeit` on a pNFT Loan, after its opening time.
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    let ix = forfeit_ix(
        &caller.pubkey(),
        &s.player.pubkey(),
        &s.k.mint,
        &pk(COLLECTION),
        &s.w.treasury.pubkey(),
        1,
    );
    let result = s.w.h.send_logs(&caller, &[], &[ix]);
    assert_refused(result, "WrongCardStandard", "Core forfeit of a pNFT Loan");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);

    // `forfeit_pnft` on a Core Loan.
    let mut c = drawn();
    let l = loan(&c.w, &c.card).unwrap();
    c.w.h
        .set_time(l.window_end.max(l.drawn_at + 259_200) + 604_800);
    let caller = Keypair::new();
    c.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let k = Keys::new(
        c.card,
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        &c.player.pubkey(),
    );
    let ix = forfeit_pnft_ix(&k, &caller.pubkey(), &c.w.treasury.pubkey(), 1);
    let result = c.w.h.send_logs(&caller, &[], &[budget(), ix]);
    assert_refused(result, "WrongCardStandard", "forfeit_pnft of a Core Loan");
    assert_eq!(loan(&c.w, &c.card).unwrap().state, LoanState::Drawn);
}

#[test]
fn the_forfeiture_passes_none_or_refuses_another_account() {
    let other = Pubkey::new_unique();
    // Another account passed as the rule set.
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    s.k.rule_set = Some(other);
    refused(
        &mut s,
        &caller,
        1,
        "RuleSetMismatch",
        "another account as the rule set",
    );

    // None: allowed and passed as absent.
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at] = 0;
        d[at + 1..at + 33].fill(0);
    });
    s.k.rule_set = None;
    s.forfeit(&caller, 1)
        .expect("no rule set is allowed at the forfeiture");
}

#[test]
fn the_treasurys_token_account_must_be_its_own_associated_account() {
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    let mut ix = forfeit_pnft_ix(&s.k, &caller.pubkey(), &s.w.treasury.pubkey(), 1);
    ix.accounts[11].pubkey = Pubkey::new_unique();
    let result = s.w.h.send_logs(&caller, &[], &[budget(), ix]);
    assert_refused(
        result,
        "WrongTreasuryToken",
        "a token account that is not the associated one",
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

#[test]
fn a_card_repointed_to_a_rule_set_that_permits_the_transfer_is_still_forfeited() {
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    repoint_to_clone(&mut s);
    s.forfeit(&caller, 1)
        .expect("the forfeiture under a permissive rule set");
    assert_eq!(s.w.h.token_balance(&treasury_token(&s)), 1);
}

#[test]
fn a_card_repointed_to_a_rule_set_that_denies_the_transfer_fails_inside_token_metadata_and_nothing_changes(
) {
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    repoint_to_clone(&mut s);
    let record = s.k.custody_record;
    pin_revision(&mut s.w.h, &record, 0);
    let code = old_revision_outcome(0).expect("revision 0 denies");
    let error = s.forfeit(&caller, 1).expect_err("a denying rule set");
    assert!(
        error.contains(&format!("custom program error: {code}")),
        "{error}"
    );
    assert!(!error.contains("RuleSetNotAllowed"), "{error}");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert_eq!(s.w.h.token_balance(&s.k.custody_token), 1);
}

#[test]
fn a_real_rule_set_account_other_than_the_named_one_is_refused() {
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    repoint_to_clone(&mut s);
    s.k.rule_set = Some(pk(FOUNDATION_RULE_SET));
    refused(
        &mut s,
        &caller,
        1,
        "RuleSetMismatch",
        "the Foundation account while the Metadata names a clone",
    );
}

/// A caller that carries data is refused whoever owns it: an account of this program, and a System-owned one (a nonce
/// account has 80 bytes), which passes the owner test alone.
#[test]
fn the_caller_who_pays_must_be_a_plain_wallet() {
    for (owner, what) in [
        (
            card_margin::ID,
            "a caller owned by the program that carries data",
        ),
        (
            solana_sdk::system_program::ID,
            "a System-owned caller that carries 80 bytes",
        ),
    ] {
        let mut s = pnft_drawn();
        let fee_payer = at_opening(&mut s);
        let caller = Keypair::new();
        s.w.h
            .svm
            .set_account(
                caller.pubkey(),
                solana_sdk::account::Account {
                    lamports: 5_000_000_000,
                    data: vec![1; 80],
                    owner,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        let ix = forfeit_pnft_ix(&s.k, &caller.pubkey(), &s.w.treasury.pubkey(), 1);
        let result = s.w.h.send_logs(&fee_payer, &[&caller], &[budget(), ix]);
        assert_refused(result, "PayerNotPlainWallet", what);
        assert_eq!(s.loan().unwrap().state, LoanState::Drawn, "{what}");
    }
}

#[test]
fn the_exit_reads_the_custodys_associated_token_account_only() {
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    let odd = Pubkey::new_unique();
    let (mint, custody) = (s.k.mint, s.k.custody);
    set_token_account(&mut s.w.h.svm, &odd, &mint, &custody, 1);
    let mut ix = forfeit_pnft_ix(&s.k, &caller.pubkey(), &s.w.treasury.pubkey(), 1);
    ix.accounts[8].pubkey = odd;
    let result = s.w.h.send_logs(&caller, &[], &[budget(), ix]);
    assert_refused(
        result,
        "WrongPnftAccount",
        "a token account that is not the associated one",
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

/// A Treasury token account that anyone created through the associated token program, not one placed by the test.
#[test]
fn a_treasury_token_account_created_by_a_third_party_is_used() {
    let mut s = pnft_drawn();
    let caller = at_opening(&mut s);
    let third = s.funded(1_000_000_000);
    let (mint, treasury) = (s.k.mint, s.w.treasury.pubkey());
    let token = treasury_token(&s);
    // The associated token program's `CreateIdempotent`: payer, account, owner, mint, system program, token program.
    let create = solana_sdk::instruction::Instruction {
        program_id: pk(ATA_PROGRAM),
        accounts: vec![
            solana_sdk::instruction::AccountMeta::new(third.pubkey(), true),
            solana_sdk::instruction::AccountMeta::new(token, false),
            solana_sdk::instruction::AccountMeta::new_readonly(treasury, false),
            solana_sdk::instruction::AccountMeta::new_readonly(mint, false),
            solana_sdk::instruction::AccountMeta::new_readonly(
                solana_sdk::system_program::id(),
                false,
            ),
            solana_sdk::instruction::AccountMeta::new_readonly(anchor_spl::token::ID, false),
        ],
        data: vec![1],
    };
    s.w.h
        .send(&third, &[], &[create])
        .expect("a third party creates the Treasury's account");
    let before = s.lamports(&caller.pubkey());
    s.forfeit(&caller, 1).expect("the forfeiture uses it");
    assert_eq!(s.w.h.token_balance(&token), 1);
    assert_eq!(
        s.lamports(&caller.pubkey()),
        before - SIGNATURE_FEE + TOKEN_ACCOUNT_RENT
    );
}
