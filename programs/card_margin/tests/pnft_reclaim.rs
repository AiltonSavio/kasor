//! `reclaim_pnft`: the Player repays (when the Loan is drawn) and receives the pNFT; a separate plain-wallet `payer` signs
//! the transfer, receives the Custody's TokenRecord refund and the emptied token account's rent, and pays for what the
//! transfer creates.
mod common;

use card_margin::state::LoanState;
use common::*;
use solana_sdk::signature::{Keypair, Signer};

fn pnft_is_with(s: &PnftSetup, token: &solana_sdk::pubkey::Pubkey) -> bool {
    s.w.h.token_balance_or_zero(token) == 1
}

/// A refused Reclaim changes nothing: the pNFT stays in the Custody, the Loan keeps its state, the Config its bytes.
fn unchanged_after_refusal(
    s: &mut PnftSetup,
    payer: &Keypair,
    loan_number: u64,
    reason: &str,
    what: &str,
) {
    let config_before = config_bytes(&s.w);
    let state = s.loan().unwrap().state;
    let usdc = s.w.h.token_balance(&s.player_usdc);
    let result = s.reclaim(payer, loan_number);
    assert_refused(result, reason, what);
    assert!(
        pnft_is_with(s, &s.k.custody_token.clone()),
        "{what}: the pNFT stays in the Custody"
    );
    assert_eq!(s.loan().unwrap().state, state, "{what}");
    assert_eq!(config_bytes(&s.w), config_before, "{what}: Config");
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc),
        usdc,
        "{what}: nothing paid"
    );
}

#[test]
fn an_undrawn_loan_returns_the_pnft_without_a_config_or_repayment_accounts() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let (player, k) = (s.player.pubkey(), s.k.clone());
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let (player_before, payer_before) = (s.lamports(&player), s.lamports(&payer.pubkey()));
    assert_eq!(s.lamports(&k.custody_token), TOKEN_ACCOUNT_RENT);
    assert_eq!(s.lamports(&k.custody_record), NEW_RECORD_RENT);

    let logs = s.reclaim(&payer, 1).expect("an undrawn Reclaim");
    println!("CU reclaim_pnft undrawn: {}", program_cu(&logs));
    assert_eq!(
        s.w.h.token_balance(&k.player_token),
        1,
        "the pNFT is back with the Player"
    );
    assert!(s.loan().is_none(), "the Loan is closed");
    assert!(
        !exists(&s.w.h, &k.custody_token),
        "the Custody's emptied token account is closed"
    );
    assert!(
        !exists(&s.w.h, &k.custody_record),
        "the Custody's TokenRecord is closed"
    );
    assert_eq!(
        s.lamports(&k.player_record),
        NEW_RECORD_RENT,
        "a new TokenRecord for the Player"
    );

    // The Player is credited by the Loan's close and nothing else. The payer signs, is the fee payer (two signatures),
    // receives the Custody's record and token account, and pays for the Player's new record.
    assert_eq!(
        s.lamports(&player),
        player_before + loan_rent,
        "the Player's lamports, exactly"
    );
    assert_eq!(
        s.lamports(&payer.pubkey()),
        payer_before - 2 * SIGNATURE_FEE + NEW_RECORD_RENT + TOKEN_ACCOUNT_RENT - NEW_RECORD_RENT,
        "the payer's lamports, exactly"
    );
}

#[test]
fn a_drawn_loan_is_repaid_and_the_pnft_returns() {
    let mut s = pnft_drawn();
    let payer = s.funded(1_000_000_000);
    s.w.h.set_token_amount(&s.player_usdc, DEBT);
    let pool_before = s.w.h.token_balance(&pool_token());
    let logs = s.reclaim(&payer, 1).expect("a drawn Reclaim");
    println!("CU reclaim_pnft drawn: {}", program_cu(&logs));
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc),
        0,
        "the Player paid the debt"
    );
    assert_eq!(
        s.w.h.token_balance(&pool_token()),
        pool_before + DEBT,
        "the Pool received principal plus fee"
    );
    assert_eq!(config(&s.w).outstanding_principal, 0);
    assert!(pnft_is_with(&s, &s.k.player_token.clone()));
    assert!(s.loan().is_none());
}

#[test]
fn an_executable_player_is_credited_only_the_loans_rent_when_another_wallet_pays() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let (player, k) = (s.player.pubkey(), s.k.clone());
    s.make_executable(&player);
    let loan_rent = s.lamports(&loan_address(&k.mint));
    let before = s.lamports(&player);
    s.reclaim(&payer, 1)
        .expect("an executable Player reclaims when a plain wallet pays");
    assert_eq!(
        s.lamports(&player),
        before + loan_rent,
        "only the Loan's rent reaches the Player"
    );
    assert_eq!(s.w.h.token_balance(&k.player_token), 1);
}

#[test]
fn the_players_own_wallet_may_pay() {
    let mut s = pnft_deposited();
    let player = s.player_key();
    let (before, k) = (s.lamports(&player.pubkey()), s.k.clone());
    let loan_rent = s.lamports(&loan_address(&k.mint));
    s.reclaim(&player, 1).expect("the Player is also the payer");
    // One signature: the Player is both signers.
    assert_eq!(
        s.lamports(&player.pubkey()),
        before - SIGNATURE_FEE + loan_rent + TOKEN_ACCOUNT_RENT,
        "the Player gets the Loan's rent, the Custody's account and record, and pays for the new record"
    );
}

#[test]
fn the_refusals_name_their_reason_and_change_nothing() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    unchanged_after_refusal(
        &mut s,
        &payer,
        2,
        "LoanNumberMismatch",
        "a wrong Loan number",
    );

    // A drawn Loan without the repayment accounts.
    let mut s = pnft_drawn();
    let payer = s.funded(1_000_000_000);
    s.w.h.set_token_amount(&s.player_usdc, DEBT);
    let ix = reclaim_pnft_ix(&s.k, &payer.pubkey(), 1, None);
    let player = s.player_key();
    let result = s.w.h.send_logs(&payer, &[&player], &[budget(), ix]);
    assert_refused(result, "RepaymentAccountsMissing", "no repayment accounts");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);

    // Too little USDC to pay the debt.
    let mut s = pnft_drawn();
    let payer = s.funded(1_000_000_000);
    s.w.h.set_token_amount(&s.player_usdc, DEBT - 1);
    let result = s.reclaim(&payer, 1);
    assert_refused(result, "insufficient funds", "a debt that cannot be paid");
    assert!(pnft_is_with(&s, &s.k.custody_token.clone()));
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

#[test]
fn only_the_loans_player_may_reclaim_and_the_payer_must_sign() {
    let mut s = pnft_deposited();
    let stranger = s.funded(1_000_000_000);
    let ix = reclaim_pnft_ix(&s.k, &stranger.pubkey(), 1, None);
    let mut as_stranger = ix.clone();
    as_stranger.accounts[0].pubkey = stranger.pubkey();
    let result = s.w.h.send_logs(&stranger, &[], &[budget(), as_stranger]);
    assert_refused(result, "NotLoanPlayer", "someone else as the Player");

    let mut unsigned = ix;
    unsigned.accounts[1].is_signer = false;
    let player = s.player_key();
    let result = s.w.h.send_logs(&player, &[], &[budget(), unsigned]);
    assert_refused(result, "AccountNotSigner", "a payer who did not sign");
    assert_eq!(s.loan().unwrap().state, LoanState::Deposited);
}

#[test]
fn the_exit_passes_none_when_the_metadata_names_none_and_refuses_another_account() {
    let metadata = pnft_setup().k.metadata;
    // Repointed to none: allowed, and the exit still works.
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at] = 0;
        d[at + 1..at + 33].fill(0);
    });
    s.k.rule_set = None;
    s.reclaim(&payer, 1)
        .expect("no rule set is allowed at the exit");

    // Another account passed as the rule set although the Metadata names the Foundation one.
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    s.k.rule_set = Some(solana_sdk::pubkey::Pubkey::new_unique());
    unchanged_after_refusal(
        &mut s,
        &payer,
        1,
        "RuleSetMismatch",
        "another account as the rule set",
    );
}

#[test]
fn a_loan_of_the_other_standard_is_refused_both_ways() {
    // The Core `reclaim` on a pNFT Loan.
    let mut s = pnft_deposited();
    let player = s.player_key();
    let ix = reclaim_ix(&player.pubkey(), &s.k.mint, &pk(COLLECTION), 1);
    let result = s.w.h.send_logs(&player, &[], &[ix]);
    assert_refused(result, "WrongCardStandard", "Core reclaim of a pNFT Loan");
    assert_eq!(s.loan().unwrap().state, LoanState::Deposited);

    // `reclaim_pnft` on a Core Loan.
    let mut c = setup();
    let player = Keypair::from_bytes(&c.player.to_bytes()).unwrap();
    let k = Keys::new(
        c.card,
        solana_sdk::pubkey::Pubkey::new_unique(),
        solana_sdk::pubkey::Pubkey::new_unique(),
        &player.pubkey(),
    );
    let ix = reclaim_pnft_ix(&k, &player.pubkey(), 1, None);
    let result = c.w.h.send_logs(&player, &[], &[budget(), ix]);
    assert_refused(result, "WrongCardStandard", "reclaim_pnft of a Core Loan");
    assert_eq!(loan(&c.w, &c.card).unwrap().state, LoanState::Deposited);
}

/// The accepted risk, run for real: Metaplex's Foundation rule set carried a program allow-list in its older revisions
/// (mainnet 0 to 6, devnet 0 and 1). A pNFT whose TokenRecord pins such a revision cannot leave a Custody that is a
/// data-less program-derived address: the exit fails inside Auth Rules and changes nothing. Under the latest revision it
/// passes. The Deposit passes under every revision, so the guard lives in the Attestor and the preflight (tickets 35, 36).
#[test]
fn an_exit_under_an_old_allow_list_revision_fails_and_changes_nothing() {
    for revision in 0..revisions_published() {
        let mut s = pnft_deposited();
        let record = s.k.custody_record;
        pin_revision(&mut s.w.h, &record, revision);
        let payer = s.funded(1_000_000_000);
        match old_revision_outcome(revision) {
            None => {
                s.reclaim(&payer, 1)
                    .unwrap_or_else(|e| panic!("revision {revision} passes: {e}"));
            }
            Some(code) => {
                let config_before = config_bytes(&s.w);
                let error = s
                    .reclaim(&payer, 1)
                    .expect_err(&format!("revision {revision} fails"));
                assert!(
                    error.contains(&format!("custom program error: {code}")),
                    "revision {revision}: expected Auth Rules error {code}, got\n{error}"
                );
                assert_eq!(s.loan().unwrap().state, LoanState::Deposited);
                assert!(pnft_is_with(&s, &s.k.custody_token.clone()));
                assert_eq!(config_bytes(&s.w), config_before);
            }
        }
    }
}

/// The pNFT goes to the Player's own associated token account, which must be clean if it exists.
#[test]
fn the_players_token_account_must_be_their_own_clean_associated_account() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let mut ix = reclaim_pnft_ix(&s.k, &payer.pubkey(), 1, None);
    ix.accounts[9].pubkey = solana_sdk::pubkey::Pubkey::new_unique();
    let player = s.player_key();
    let result = s.w.h.send_logs(&payer, &[&player], &[budget(), ix]);
    assert_refused(
        result,
        "WrongDestinationToken",
        "a token account that is not the associated one",
    );
    assert!(pnft_is_with(&s, &s.k.custody_token.clone()));

    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let token = s.k.player_token;
    s.w.h.patch(&token, |d| {
        d[72..76].copy_from_slice(&1u32.to_le_bytes());
        d[76..108].copy_from_slice(solana_sdk::pubkey::Pubkey::new_unique().as_ref());
    });
    unchanged_after_refusal(
        &mut s,
        &payer,
        1,
        "WrongDestinationToken",
        "an SPL delegate on the Player's token account",
    );
}

/// Each exit passes the rule set the Metadata names now and lets Token Metadata decide: a Card Collector Crypt repoints to
/// a rule set that still permits the transfer is not stranded.
#[test]
fn a_card_repointed_to_a_rule_set_that_permits_the_transfer_still_exits() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    repoint_to_clone(&mut s);
    s.reclaim(&payer, 1)
        .expect("the exit under a permissive rule set");
    assert!(pnft_is_with(&s, &s.k.player_token.clone()));
}

#[test]
fn a_card_repointed_to_a_rule_set_that_denies_the_transfer_fails_inside_token_metadata_and_changes_nothing(
) {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    repoint_to_clone(&mut s);
    // The clone's revision 0 is the old allow-list: Auth Rules refuses the Custody's transfer.
    let record = s.k.custody_record;
    pin_revision(&mut s.w.h, &record, 0);
    let code = old_revision_outcome(0).expect("revision 0 denies");
    let config_before = config_bytes(&s.w);
    let error = s.reclaim(&payer, 1).expect_err("a denying rule set");
    assert!(
        error.contains(&format!("custom program error: {code}")),
        "{error}"
    );
    assert!(
        !error.contains("RuleSetNotAllowed"),
        "the refusal is Token Metadata's: {error}"
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Deposited);
    assert!(pnft_is_with(&s, &s.k.custody_token.clone()));
    assert_eq!(config_bytes(&s.w), config_before);
}

#[test]
fn a_rule_set_account_other_than_the_one_the_metadata_names_is_refused_even_when_it_is_real() {
    // The Metadata names the Foundation rule set; a real clone is passed instead.
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    repoint_to_clone(&mut s);
    s.k.rule_set = Some(pk(FOUNDATION_RULE_SET));
    unchanged_after_refusal(
        &mut s,
        &payer,
        1,
        "RuleSetMismatch",
        "the Foundation account while the Metadata names the clone",
    );
    // The Metadata names the clone and the instruction passes none.
    s.k.rule_set = None;
    unchanged_after_refusal(
        &mut s,
        &payer,
        1,
        "RuleSetMismatch",
        "no account while the Metadata names one",
    );
}

/// A Metadata whose shape this program does not know is left to Token Metadata: the exit passes the account it was given and
/// does not refuse it as a mismatch.
#[test]
fn a_metadata_shape_the_program_does_not_know_is_left_to_token_metadata() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = metadata_offsets(d).programmable_config;
        d[at + 1] = 1; // a configuration variant that does not exist yet
    });
    s.reclaim(&payer, 1)
        .expect("Token Metadata reads the variant and lets the pNFT go");
    assert!(s.loan().is_none(), "the Loan is closed");
    assert!(pnft_is_with(&s, &s.k.player_token.clone()));
    assert!(
        !exists(&s.w.h, &s.k.custody_token),
        "the Custody's token account is closed"
    );
}

/// A Metadata naming no rule set takes no rule-set account.
#[test]
fn an_account_passed_when_the_metadata_names_none_is_refused() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at] = 0;
        d[at + 1..at + 33].fill(0);
    });
    s.k.rule_set = Some(pk(FOUNDATION_RULE_SET));
    unchanged_after_refusal(
        &mut s,
        &payer,
        1,
        "RuleSetMismatch",
        "an account while the Metadata names none",
    );
}

/// A payer that carries data is refused whoever owns it: an account of this program, and a System-owned one (a nonce
/// account has 80 bytes), which passes the owner test alone.
#[test]
fn the_payer_must_be_a_plain_wallet() {
    for (owner, what) in [
        (
            card_margin::ID,
            "a payer owned by the program that carries data",
        ),
        (
            solana_sdk::system_program::ID,
            "a System-owned payer that carries 80 bytes",
        ),
    ] {
        let mut s = pnft_deposited();
        let payer = s.funded(1_000_000_000);
        s.w.h
            .svm
            .set_account(
                payer.pubkey(),
                solana_sdk::account::Account {
                    lamports: 1_000_000_000,
                    data: vec![1; 80],
                    owner,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        // The Player pays the transaction fee; the payer only signs.
        let ix = reclaim_pnft_ix(&s.k, &payer.pubkey(), 1, None);
        let player = s.player_key();
        let result = s.w.h.send_logs(&player, &[&payer], &[budget(), ix]);
        assert_refused(result, "PayerNotPlainWallet", what);
        assert_eq!(s.loan().unwrap().state, LoanState::Deposited, "{what}");
    }
}

/// An exit reads the rule set only from the mint's canonical Metadata account.
#[test]
fn the_metadata_at_an_exit_must_be_the_mints_canonical_one() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let copy = solana_sdk::pubkey::Pubkey::new_unique();
    let account = s.w.h.svm.get_account(&s.k.metadata).unwrap();
    s.w.h.svm.set_account(copy, account).unwrap();
    s.k.metadata = copy;
    unchanged_after_refusal(
        &mut s,
        &payer,
        1,
        "WrongPnftAccount",
        "a Metadata copy at another address",
    );
}

#[test]
fn the_exit_reads_the_custodys_associated_token_account_only() {
    let mut s = pnft_deposited();
    let payer = s.funded(1_000_000_000);
    let odd = solana_sdk::pubkey::Pubkey::new_unique();
    let (mint, custody) = (s.k.mint, s.k.custody);
    set_token_account(&mut s.w.h.svm, &odd, &mint, &custody, 1);
    let mut ix = reclaim_pnft_ix(&s.k, &payer.pubkey(), 1, None);
    ix.accounts[7].pubkey = odd;
    let player = s.player_key();
    let result = s.w.h.send_logs(&payer, &[&player], &[budget(), ix]);
    assert_refused(
        result,
        "WrongPnftAccount",
        "a token account that is not the associated one",
    );
    assert!(pnft_is_with(&s, &s.k.custody_token.clone()));
}
