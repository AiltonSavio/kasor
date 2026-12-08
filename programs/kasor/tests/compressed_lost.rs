//! A Loan whose compressed Card the Custody can never move again: Collector Crypt burned it, moved it away or made it
//! non-transferable. Reclaim, Settle and Forfeit all need the Custody to move the leaf, so `forfeit_lost_compressed`
//! closes such a Loan as a Forfeit would, without the Card, with a proof of what the tree holds at the leaf now.
mod common;

use anchor_lang::{AccountDeserialize, AccountSerialize, AnchorDeserialize};
use common::*;
use kasor::compressed_asset::{CompressedLeaf, LeafNow};
use kasor::events::LostCardForfeited;
use kasor::state::LoanState;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

/// Account compression's refusal of a leaf, root or proof the tree does not hold.
const NOT_IN_TREE: &str = "Invalid root recomputed from proof";
/// Account compression's refusal of a proof read before the leaf last changed.
const LEAF_CHANGED: &str = "current leaf value does not match the supplied proof's leaf value";

fn stranger(s: &mut CompressedSetup) -> Keypair {
    let k = Keypair::new();
    s.w.h.fund(&k.pubkey(), 1_000_000_000);
    k
}

/// `caller` closes Loan 1 as lost, claiming the leaf is `now` against `root`.
fn lost_at(
    s: &mut CompressedSetup,
    caller: &Keypair,
    loan_number: u64,
    root: [u8; 32],
    now: LeafNow,
) -> Result<Vec<String>, String> {
    let ix = s.forfeit_lost_ix(&caller.pubkey(), loan_number, root, s.card.nonce, now);
    s.w.h.send_logs(caller, &[], &[compressed_budget(), ix])
}

/// The same against the tree's current root.
fn lost(s: &mut CompressedSetup, caller: &Keypair, now: LeafNow) -> Result<Vec<String>, String> {
    let root = s.root();
    lost_at(s, caller, 1, root, now)
}

fn burn(s: &mut CompressedSetup) {
    burn_compressed(&mut s.w.h, &s.delegate, &s.card);
}

/// The Loan is still open and lent, as before the refused call.
fn assert_still_open(s: &CompressedSetup, principal: u64) {
    assert_eq!(s.loan().expect("the Loan is open").state, LoanState::Drawn);
    assert_eq!(config(&s.w).outstanding_principal, principal);
    assert_eq!(config(&s.w).forfeited_unpaid, 0);
}

fn lost_event(logs: &[String]) -> LostCardForfeited {
    let data = event_data(logs, "LostCardForfeited").expect("a LostCardForfeited event");
    LostCardForfeited::try_from_slice(&data).unwrap()
}

fn lamports(s: &CompressedSetup, who: &Pubkey) -> u64 {
    s.w.h.svm.get_account(who).map_or(0, |a| a.lamports)
}

#[test]
fn a_card_collector_crypt_burned_closes_its_loan_as_a_forfeit() {
    let mut s = compressed_drawn();
    let loan = s.loan().unwrap();
    let before = config(&s.w);
    let player = s.player.pubkey();
    let borrowed = s.w.h.token_balance(&s.player_usdc);
    burn(&mut s);
    s.open_forfeit();
    let caller = stranger(&mut s);
    let loan_rent = lamports(&s, &loan_address(&s.card.id));
    let player_lamports = lamports(&s, &player);

    let logs = lost(&mut s, &caller, LeafNow::Burned)
        .expect("anyone closes a burned Card's Loan once a Forfeit would open");

    assert!(s.loan().is_none(), "the Loan is closed");
    assert_eq!(
        lamports(&s, &player),
        player_lamports + loan_rent,
        "the Loan's rent goes to the Player"
    );
    let after = config(&s.w);
    assert_eq!(
        after.outstanding_principal,
        before.outstanding_principal - loan.principal
    );
    assert_eq!(
        after.forfeited_unpaid,
        before.forfeited_unpaid + loan.principal,
        "the Treasury owes the Pool the principal, as after a Forfeit"
    );
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc),
        borrowed,
        "the Player keeps what she borrowed"
    );
    let e = lost_event(&logs);
    assert_eq!(
        (e.loan_number, e.card, e.player, e.caller),
        (loan.loan_number, s.card.id, player, caller.pubkey())
    );
    assert_eq!((e.principal, e.fee), (loan.principal, loan.fee));
    assert_eq!(e.owner_now, None, "burned");
    assert_eq!((e.receipt_balance, e.receipt_swept), (0, 0));
    println!("forfeit_lost_compressed (burned): {} CU", program_cu(&logs));
}

#[test]
fn a_card_collector_crypt_moved_away_closes_its_loan_and_its_receipt_goes_to_the_claim_account() {
    let mut s = compressed_drawn();
    let loan = s.loan().unwrap();
    let elsewhere = Pubkey::new_unique();
    s.move_by_collector_crypt(&elsewhere);
    let receipt = custody_token_address(&s.card.id);
    let custody = s.custody();
    set_token_account(&mut s.w.h.svm, &receipt, &pk(USDC_MINT), &custody, 7);
    let claim = claim_token_address(&s.player.pubkey());
    let claimed = s.w.h.token_balance_or_zero(&claim);
    s.open_forfeit();
    let caller = stranger(&mut s);

    let now = s.leaf_now();
    let logs =
        lost(&mut s, &caller, now).expect("anyone closes the Loan of a Card someone else owns now");

    assert!(s.loan().is_none());
    assert_eq!(config(&s.w).forfeited_unpaid, loan.principal);
    assert_eq!(config(&s.w).outstanding_principal, 0);
    assert_eq!(s.w.h.token_balance(&claim), claimed + 7);
    assert!(
        s.w.h.svm.get_account(&receipt).is_none(),
        "the receipt account is closed"
    );
    let e = lost_event(&logs);
    assert_eq!(e.owner_now, Some(elsewhere));
    assert_eq!((e.receipt_balance, e.receipt_swept), (7, 7));
    println!("forfeit_lost_compressed (moved): {} CU", program_cu(&logs));
}

#[test]
fn a_card_collector_crypt_made_non_transferable_in_the_custody_closes_its_loan() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    let custody = s.custody();
    s.card = make_non_transferable(&mut s.w.h, &s.delegate, &s.card);
    s.open_forfeit();
    let caller = stranger(&mut s);

    let now = s.leaf_now();
    let logs =
        lost(&mut s, &caller, now).expect("a Card no one can move again is lost to the Loan");

    assert!(s.loan().is_none());
    assert_eq!(config(&s.w).forfeited_unpaid, principal);
    assert_eq!(lost_event(&logs).owner_now, Some(custody));
}

#[test]
fn a_card_the_custody_can_still_move_never_closes_as_lost_frozen_or_not() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    s.open_forfeit();
    let caller = stranger(&mut s);
    for frozen in [false, true] {
        if frozen {
            s.card = freeze_compressed(&mut s.w.h, &s.delegate, &s.card);
        }
        let what = |claim: &str| format!("{claim}, the Card in the Custody (frozen: {frozen})");
        assert_refused(
            lost(&mut s, &caller, LeafNow::Burned),
            NOT_IN_TREE,
            &what("burned"),
        );
        let now = s.leaf_now();
        assert_refused(
            lost(&mut s, &caller, now),
            "CompressedCardNotLost",
            &what("held by the Custody"),
        );
        let as_if_moved = leaf_now_of(&s.card.held_by(&Pubkey::new_unique()));
        assert_refused(
            lost(&mut s, &caller, as_if_moved),
            NOT_IN_TREE,
            &what("held by someone else"),
        );
        let mut locked = s.card.clone();
        locked.flags |= NON_TRANSFERABLE;
        let as_if_locked = leaf_now_of(&locked);
        assert_refused(
            lost(&mut s, &caller, as_if_locked),
            NOT_IN_TREE,
            &what("non-transferable"),
        );
        assert_still_open(&s, principal);
    }
}

#[test]
fn a_lost_card_closes_a_drawn_loan_only_once_a_forfeit_would_open() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    burn(&mut s);
    let caller = stranger(&mut s);
    assert_refused(
        lost(&mut s, &caller, LeafNow::Burned),
        "ForfeitNotOpen",
        "before a Forfeit would open",
    );
    s.open_forfeit();
    let root = s.root();
    assert_refused(
        lost_at(&mut s, &caller, 2, root, LeafNow::Burned),
        "LoanNumberMismatch",
        "another Loan number",
    );
    assert_still_open(&s, principal);
    lost(&mut s, &caller, LeafNow::Burned).expect("once open");
    assert_refused(
        lost(&mut s, &caller, LeafNow::Burned),
        "AccountNotInitialized",
        "a second time",
    );
    assert_eq!(config(&s.w).forfeited_unpaid, principal, "counted once");
}

#[test]
fn a_loan_never_drawn_closes_at_once_having_lent_nothing() {
    let mut s = compressed_deposited();
    let before = config(&s.w);
    let player = s.player.pubkey();
    burn(&mut s);
    let caller = stranger(&mut s);
    let root = s.root();
    assert_refused(
        lost_at(&mut s, &caller, 2, root, LeafNow::Burned),
        "LoanNumberMismatch",
        "another Loan number",
    );
    let loan_rent = lamports(&s, &loan_address(&s.card.id));
    let player_lamports = lamports(&s, &player);

    let logs = lost(&mut s, &caller, LeafNow::Burned).expect("no wait: nothing was lent");

    assert!(s.loan().is_none());
    assert_eq!(lamports(&s, &player), player_lamports + loan_rent);
    let after = config(&s.w);
    assert_eq!(after.outstanding_principal, before.outstanding_principal);
    assert_eq!(after.forfeited_unpaid, before.forfeited_unpaid);
    assert_eq!(lost_event(&logs).principal, 0);
}

#[test]
fn the_proof_must_be_of_the_loans_own_leaf_in_its_own_tree() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    // Collector Crypt burns the neighbouring Card, 162: an empty node one leaf away from the Loan's.
    let mut neighbour = dumped_leaf(&s.w.h, "asset2");
    neighbour.proof[1] = latest_path_node(&s.w.h, &s.card.tree, 1);
    burn_compressed(&mut s.w.h, &s.delegate, &neighbour);
    s.card.proof[1] = latest_path_node(&s.w.h, &s.card.tree, 1);
    s.open_forfeit();
    let caller = stranger(&mut s);

    let ix = s.forfeit_lost_ix(
        &caller.pubkey(),
        1,
        s.root(),
        neighbour.nonce,
        LeafNow::Burned,
    );
    assert_refused(
        s.w.h.send_logs(&caller, &[], &[compressed_budget(), ix]),
        "WrongCompressedCard",
        "another Card's nonce",
    );

    let copy = Pubkey::new_unique();
    let tree = s.w.h.svm.get_account(&s.card.tree).unwrap();
    s.w.h.svm.set_account(copy, tree).unwrap();
    for (from, to, reason, what) in [
        (
            s.card.tree,
            copy,
            "WrongCompressedCard",
            "a copy of the tree",
        ),
        (
            s.card.tree,
            pk(USDC_MINT),
            "WrongMerkleTree",
            "a token mint as the tree",
        ),
        (
            pk(ACCOUNT_COMPRESSION),
            Pubkey::new_unique(),
            "WrongCompressionProgram",
            "another account compression",
        ),
    ] {
        let mut ix =
            s.forfeit_lost_ix(&caller.pubkey(), 1, s.root(), s.card.nonce, LeafNow::Burned);
        replace_account(&mut ix, &from, to);
        assert_refused(
            s.w.h.send_logs(&caller, &[], &[compressed_budget(), ix]),
            reason,
            what,
        );
    }
    assert_still_open(&s, principal);
    assert!(s.holds(&s.custody()));
}

#[test]
fn a_proof_from_while_the_card_was_away_is_refused_once_it_is_back() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    let custody = s.custody();
    s.move_by_collector_crypt(&Pubkey::new_unique());
    let (then, away) = (s.root(), s.leaf_now());
    s.card = move_compressed(&mut s.w.h, &s.delegate, &s.card, &custody);
    s.open_forfeit();
    let caller = stranger(&mut s);

    assert_refused(
        lost_at(&mut s, &caller, 1, then, away),
        LEAF_CHANGED,
        "a root from while it was away",
    );
    assert_refused(lost(&mut s, &caller, away), NOT_IN_TREE, "the current root");
    assert_still_open(&s, principal);
    assert!(s.holds(&custody));
}

#[test]
fn only_a_compressed_cards_loan_closes_as_lost() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    burn(&mut s);
    s.open_forfeit();
    let address = loan_address(&s.card.id);
    let mut loan = s.loan().unwrap();
    loan.standard = kasor::state::STANDARD_CORE;
    let mut data = Vec::new();
    loan.try_serialize(&mut data).unwrap();
    s.w.h
        .patch(&address, |d| d[..data.len()].copy_from_slice(&data));
    let stored = s.w.h.svm.get_account(&address).unwrap().data;
    assert_eq!(
        kasor::state::Loan::try_deserialize(&mut &stored[..])
            .unwrap()
            .standard,
        kasor::state::STANDARD_CORE
    );
    let caller = stranger(&mut s);
    assert_refused(
        lost(&mut s, &caller, LeafNow::Burned),
        "WrongCardStandard",
        "a Core Card's Loan",
    );
    assert_eq!(config(&s.w).outstanding_principal, principal);
}

#[test]
fn the_deposit_and_the_draw_take_the_leaf_only_at_its_nonces_index() {
    let mut s = compressed_setup();
    let leaf = s.leaf();
    let elsewhere = CompressedLeaf {
        index: leaf.index + 1,
        ..leaf
    };
    let ix = s.deposit_ix(elsewhere);
    let player = s.player_key();
    assert_refused(
        s.w.h.send_logs(&player, &[], &[compressed_budget(), ix]),
        "LeafIndexNotNonce",
        "a Deposit naming another index",
    );
    s.deposit().expect("the leaf at its own index");
    let d = CardDraw::valid();
    let mut ixs = s.draw_ixs(&d);
    *ixs.last_mut().unwrap() = s.draw_ix(
        &d,
        CompressedLeaf {
            index: leaf.index + 1,
            ..s.leaf()
        },
    );
    let attestor = copy_keypair(&s.w.attestor_key);
    assert_refused(
        s.w.h.send_logs(&player, &[&attestor], &ixs),
        "LeafIndexNotNonce",
        "a Draw naming another index",
    );
}

#[test]
fn accounts_not_derived_from_the_loan_and_config_are_refused() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    burn(&mut s);
    s.open_forfeit();
    let caller = stranger(&mut s);
    let player = s.player.pubkey();
    let receipt = custody_token_address(&s.card.id);
    let claim = claim_token_address(&player);
    let elsewhere = (Pubkey::new_unique(), Pubkey::new_unique());
    let custody = s.custody();
    set_token_account(&mut s.w.h.svm, &elsewhere.0, &pk(USDC_MINT), &custody, 0);
    set_token_account(
        &mut s.w.h.svm,
        &elsewhere.1,
        &pk(USDC_MINT),
        &claim_authority_address(&player),
        0,
    );
    let mint = s.w.h.svm.get_account(&pk(USDC_MINT)).unwrap();
    let other_mint = Pubkey::new_unique();
    s.w.h.svm.set_account(other_mint, mint).unwrap();
    for (from, to, reason, what) in [
        (
            player,
            Pubkey::new_unique(),
            "ConstraintHasOne",
            "another Player",
        ),
        (
            receipt,
            elsewhere.0,
            "WrongCustodyToken",
            "another receipt account",
        ),
        (
            claim,
            elsewhere.1,
            "WrongClaimToken",
            "another Claim account",
        ),
        (pk(USDC_MINT), other_mint, "WrongMint", "another mint"),
    ] {
        let mut ix =
            s.forfeit_lost_ix(&caller.pubkey(), 1, s.root(), s.card.nonce, LeafNow::Burned);
        replace_account(&mut ix, &from, to);
        assert_refused(
            s.w.h.send_logs(&caller, &[], &[compressed_budget(), ix]),
            reason,
            what,
        );
    }
    assert_still_open(&s, principal);
}

#[test]
fn a_drawn_loan_closes_as_lost_only_on_the_terms_a_forfeit_needs() {
    let mut s = compressed_drawn();
    let principal = s.loan().unwrap().principal;
    burn(&mut s);
    s.open_forfeit();
    let caller = stranger(&mut s);
    let treasury = config(&s.w).treasury;
    set_config(&mut s.w, |c| c.treasury = Pubkey::default());
    assert_refused(
        lost(&mut s, &caller, LeafNow::Burned),
        "TreasuryNotSet",
        "no Treasury to owe the Pool",
    );
    set_config(&mut s.w, |c| c.treasury = treasury);

    let address = loan_address(&s.card.id);
    let mut l = s.loan().unwrap();
    l.version = kasor::state::VERSION_WITHOUT_FORFEIT;
    s.w.h.patch(&address, |d| {
        anchor_lang::AccountSerialize::try_serialize(&l, &mut &mut d[..]).unwrap()
    });
    assert_refused(
        lost(&mut s, &caller, LeafNow::Burned),
        "ForfeitNeedsVersion3",
        "a Loan drawn on terms without a Forfeit",
    );
    assert_still_open(&s, principal);
}

#[test]
fn every_exit_takes_the_leaf_only_at_its_nonces_index() {
    let mut s = compressed_drawn();
    let player = s.player_key();
    let off = CompressedLeaf {
        index: s.leaf().index + 1,
        ..s.leaf()
    };
    let usdc = s.player_usdc;
    s.w.h.set_token_amount(&usdc, DEBT);
    let reclaim = s.reclaim_ix(&player.pubkey(), &player.pubkey(), 1, Some(&usdc), off);
    assert_refused(
        s.w.h
            .send_logs(&player, &[], &[compressed_budget(), reclaim]),
        "LeafIndexNotNonce",
        "Reclaim",
    );
    let sale = CardSale::new(copy_keypair(&player), copy_keypair(&player), 50 * USDC);
    let ixs = s.sale_ixs(&sale, off);
    assert_refused(
        s.w.h.send_logs(&player, &[], &ixs),
        "LeafIndexNotNonce",
        "Settle",
    );
    s.open_forfeit();
    let caller = stranger(&mut s);
    let treasury = s.w.treasury.pubkey();
    let forfeit = s.forfeit_ix(&caller.pubkey(), &treasury, 1, off);
    assert_refused(
        s.w.h
            .send_logs(&caller, &[], &[compressed_budget(), forfeit]),
        "LeafIndexNotNonce",
        "Forfeit",
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert!(s.holds(&s.custody()));
}

/// The glossary's rule for a Receipt account (USDC sent there from outside a Settle goes to the Player of whichever
/// Loan next sweeps it), reached without any frozen account: Ana never drew, so she has no Claim account when her Loan
/// closes as lost, and the balance waits for Ben, the Card's next borrower.
#[test]
fn a_balance_a_never_drawn_lost_loan_leaves_in_the_receipt_goes_to_the_cards_next_borrower() {
    const SENT: u64 = 7 * USDC;
    const PRICE: u64 = 50 * USDC;
    let mut s = compressed_deposited();
    let ana = s.player.pubkey();
    assert!(s.w.h.svm.get_account(&claim_token_address(&ana)).is_none());
    let receipt = custody_token_address(&s.card.id);
    let custody = s.custody();
    set_token_account(&mut s.w.h.svm, &receipt, &pk(USDC_MINT), &custody, SENT);
    let ben = Keypair::new();
    s.w.h.fund(&ben.pubkey(), 10_000_000_000);
    s.move_by_collector_crypt(&ben.pubkey());
    let caller = stranger(&mut s);
    let now = s.leaf_now();
    lost(&mut s, &caller, now).expect("Ana's Loan never drawn closes at once");
    assert!(s.loan().is_none());
    assert_eq!(
        s.w.h.token_balance(&receipt),
        SENT,
        "no Claim account to sweep it to"
    );

    s.player = copy_keypair(&ben);
    s.player_usdc = player_token_for(&mut s.w, &ben.pubkey());
    s.deposit().expect("Ben deposits the Card");
    let ixs = s.draw_ixs(&CardDraw::valid());
    let attestor = copy_keypair(&s.w.attestor_key);
    s.w.h
        .send_logs(&ben, &[&attestor], &ixs)
        .expect("Ben draws");
    let before = s.w.h.token_balance(&s.player_usdc);
    let sale = CardSale::new(copy_keypair(&ben), copy_keypair(&ben), PRICE);
    let ixs = s.sale_ixs(&sale, s.leaf());
    s.w.h.send_logs(&ben, &[], &ixs).expect("Ben settles");
    assert_eq!(
        s.w.h.token_balance(&s.player_usdc) - before,
        PRICE - DEBT + SENT
    );
}

#[test]
fn a_frozen_claim_account_leaves_the_receipt_where_it_is_and_the_loan_still_closes() {
    let mut s = compressed_drawn();
    let loan = s.loan().unwrap();
    burn(&mut s);
    let receipt = custody_token_address(&s.card.id);
    let custody = s.custody();
    set_token_account(&mut s.w.h.svm, &receipt, &pk(USDC_MINT), &custody, 7);
    let claim = claim_token_address(&s.player.pubkey());
    s.w.h.freeze_token(&claim);
    let claimed = s.w.h.token_balance_or_zero(&claim);
    s.open_forfeit();
    let caller = stranger(&mut s);

    let logs =
        lost(&mut s, &caller, LeafNow::Burned).expect("a frozen Claim account does not stop it");

    assert!(s.loan().is_none());
    assert_eq!(config(&s.w).forfeited_unpaid, loan.principal);
    assert_eq!(
        s.w.h.token_balance(&receipt),
        7,
        "the receipt is left as it was"
    );
    assert_eq!(s.w.h.token_balance_or_zero(&claim), claimed);
    let e = lost_event(&logs);
    assert_eq!((e.receipt_balance, e.receipt_swept), (7, 0));
}
