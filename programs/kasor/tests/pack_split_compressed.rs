mod common;

use common::split::*;
use common::*;
use kasor::state::SplitState;
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

/// A paid split, Collector Crypt's delegate standing by, and the compressed Card it delivered to the split.
struct Delivered {
    s: Splits,
    players: Vec<Keypair>,
    delegate: Keypair,
    card: Cnft,
}

fn delivered(terms: kasor::state::SplitTerms) -> Delivered {
    let (mut s, players) = paid_split(terms);
    let delegate = use_compressed(&mut s.w.h);
    let card = deliver_compressed(&mut s.w.h, &delegate, &split_address(0));
    Delivered {
        s,
        players,
        delegate,
        card,
    }
}

impl Delivered {
    fn root(&self) -> [u8; 32] {
        tree_root(&self.s.w.h, &self.card.tree)
    }

    fn as_server(&mut self, ixs: &[Instruction]) -> Result<(), String> {
        let mut all = vec![compute_budget_ix(400_000)];
        all.extend_from_slice(ixs);
        self.s.w.h.send(&self.s.server, &[], &all)
    }

    fn confirm_ix(&self, card: &Cnft, winner: &Pubkey, answer: u8) -> Instruction {
        confirm_delivery_compressed_ix(
            &self.s.server.pubkey(),
            0,
            card,
            self.root(),
            winner,
            answer,
            None,
            0,
        )
    }

    fn confirm(&mut self, winner: &Pubkey, answer: u8) -> Result<(), String> {
        let ix = self.confirm_ix(&self.card.clone(), winner, answer);
        self.as_server(&[ix])
    }

    fn owned_by(&mut self, who: &Pubkey) -> bool {
        let card = self.card.clone();
        compressed_owned_by(&mut self.s.w.h, &self.delegate, &card, who)
    }

    fn assert_still_paid(&mut self) {
        assert_eq!(pack_split(&self.s.w, 0).state, SplitState::Paid);
        assert_eq!(split_config(&self.s.w).in_flight, 25 * USDC);
        assert!(
            self.owned_by(&split_address(0)),
            "the Card stays with the split"
        );
    }

    fn ben(&self) -> Pubkey {
        self.players[1].pubkey()
    }
}

#[test]
fn a_compressed_pull_goes_to_the_holder_of_the_true_answer_and_the_split_then_closes() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();
    let server = d.s.server.pubkey();

    d.confirm(&ben, 1).unwrap();

    assert!(d.owned_by(&ben), "the Card is Ben's");
    assert!(
        !d.owned_by(&split_address(0)),
        "the split no longer holds it"
    );
    assert_eq!(d.s.w.h.token_balance(&reimburse_pool()), 500 * USDC);
    assert_eq!(split_config(&d.s.w).in_flight, 0);
    let split = pack_split(&d.s.w, 0);
    assert_eq!(split.state, SplitState::Done);
    assert_eq!(
        split.card, d.card.id,
        "the split records the Card's asset id"
    );
    assert_eq!(split.true_answer, 1);

    let ana = d.players[0].pubkey();
    d.s.w
        .h
        .send(&d.s.server, &[], &[close_split_ix(&server, 0, &ana)])
        .unwrap();
    assert!(closed(&d.s.w, &split_address(0)), "the split is closed");
}

#[test]
fn a_value_answer_on_a_compressed_card_must_agree_with_collector_crypts_quote_for_that_card() {
    let mut d = delivered(tier_terms());
    let (ben, carla) = (d.ben(), d.players[2].pubkey());
    let (quote, ed) = split_quote_for(&d.s.w, 0, &d.card.id, 35_700_000);
    let card = d.card.clone();
    let with_quote = |d: &Delivered, winner: &Pubkey, answer: u8, quote| {
        confirm_delivery_compressed_ix(
            &d.s.server.pubkey(),
            0,
            &card,
            d.root(),
            winner,
            answer,
            Some(quote),
            1,
        )
    };
    let rare = with_quote(&d, &carla, 2, quote.clone());
    refused(
        d.as_server(&[ed.clone(), rare]),
        "AnswerOutOfRange",
        "Rare named for an Uncommon Card",
    );
    let (other, other_ed) = split_quote_for(&d.s.w, 0, &pk(CARD), 35_700_000);
    let for_other = with_quote(&d, &ben, 1, other);
    refused(
        d.as_server(&[other_ed, for_other]),
        "QuoteMessageMismatch",
        "a Quote for another Card",
    );
    d.assert_still_paid();
    let uncommon = with_quote(&d, &ben, 1, quote);
    d.as_server(&[ed, uncommon]).unwrap();
    assert!(d.owned_by(&ben));
}

#[test]
fn a_compressed_confirmation_is_refused_for_another_holder() {
    let mut d = delivered(attested_terms());
    let ana = d.players[0].pubkey();
    refused(
        d.confirm(&ana, 1),
        "NotTheHolder",
        "Ben's answer sent to Ana",
    );
    d.assert_still_paid();
}

#[test]
fn a_compressed_card_is_not_confirmed_after_the_decide_window() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();
    d.s.w.h.set_time(NOW + 86_401);
    refused(
        d.confirm(&ben, 1),
        "DecideClosed",
        "past the decide deadline",
    );
    d.assert_still_paid();
}

#[test]
fn a_leaf_the_split_does_not_own_is_refused() {
    let (mut s, players) = paid_split(attested_terms());
    let delegate = use_compressed(&mut s.w.h);
    let ben = players[1].pubkey();
    let with_ben = deliver_compressed(&mut s.w.h, &delegate, &ben);
    let as_if_the_splits = with_ben.held_by(&split_address(0));
    let root = tree_root(&s.w.h, &with_ben.tree);
    let ix = confirm_delivery_compressed_ix(
        &s.server.pubkey(),
        0,
        &as_if_the_splits,
        root,
        &ben,
        1,
        None,
        0,
    );
    let mut all = vec![compute_budget_ix(400_000)];
    all.push(ix);
    refused(
        s.w.h.send(&s.server, &[], &all),
        "Invalid root recomputed from proof",
        "a Card Ben already holds",
    );
    assert_eq!(pack_split(&s.w, 0).state, SplitState::Paid);
    assert!(compressed_owned_by(&mut s.w.h, &delegate, &with_ben, &ben));
}

/// Leaf 162 moved once by Collector Crypt's delegate: a change to a node of leaf 161's proof. Returns that node's new value.
fn move_the_neighbour(d: &mut Delivered) -> Pubkey {
    let mut neighbour = dumped_leaf(&d.s.w.h, "asset2");
    assert_eq!(
        neighbour.nonce >> 1,
        (d.card.nonce >> 1) + 1,
        "the leaves meet one level up"
    );
    neighbour.proof[1] = latest_path_node(&d.s.w.h, &d.card.tree, 1);
    move_compressed(&mut d.s.w.h, &d.delegate, &neighbour, &Pubkey::new_unique());
    latest_path_node(&d.s.w.h, &d.card.tree, 1)
}

#[test]
fn a_proof_whose_change_left_the_trees_buffer_is_refused_and_a_fresh_one_lands() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();
    let stale = d.confirm_ix(&d.card.clone(), &ben, 1);
    let fresh_node = move_the_neighbour(&mut d);
    // A burst of 64 restocks, the tree's whole buffer: the neighbour's change is forgotten.
    let tree_delegate = Keypair::new();
    d.s.w.h.fund(&tree_delegate.pubkey(), 1_000_000_000);
    delegate_tree(&mut d.s.w.h, &tree_delegate.pubkey());
    append_leaves(&mut d.s.w.h, &tree_delegate, 64);

    refused(
        d.as_server(&[stale]),
        "Invalid root recomputed from proof",
        "a proof read before the neighbour moved and the burst",
    );
    d.card.proof[1] = fresh_node;
    d.assert_still_paid();
    d.confirm(&ben, 1)
        .expect("the same confirmation with a proof read now");
    assert!(d.owned_by(&ben));
}

#[test]
fn a_proof_read_before_changes_that_the_tree_still_remembers_lands() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();
    let early = d.confirm_ix(&d.card.clone(), &ben, 1);
    d.card.proof[1] = move_the_neighbour(&mut d);
    let tree_delegate = Keypair::new();
    d.s.w.h.fund(&tree_delegate.pubkey(), 1_000_000_000);
    delegate_tree(&mut d.s.w.h, &tree_delegate.pubkey());
    append_leaves(&mut d.s.w.h, &tree_delegate, 62);

    d.as_server(&[early])
        .expect("account compression repairs the proof from its buffer");
    assert!(d.owned_by(&ben));
}

#[test]
fn a_tree_other_than_collector_crypts_is_refused_by_name() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();

    let copy = Pubkey::new_unique();
    let tree = d.s.w.h.svm.get_account(&d.card.tree).unwrap();
    d.s.w.h.svm.set_account(copy, tree).unwrap();
    let in_copy = Cnft {
        tree: copy,
        ..d.card.clone()
    };
    let ix = d.confirm_ix(&in_copy, &ben, 1);
    refused(
        d.as_server(&[ix]),
        "WrongMerkleTree",
        "a copy of the tree at another address",
    );

    let other_leaf = Cnft {
        nonce: d.card.nonce + 1,
        ..d.card.clone()
    };
    let ix = d.confirm_ix(&other_leaf, &ben, 1);
    refused(
        d.as_server(&[ix]),
        "Invalid root recomputed from proof",
        "the Card named with another leaf's nonce",
    );
    d.assert_still_paid();
}

#[test]
fn a_core_asset_or_a_pnft_in_place_of_the_tree_is_refused() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();
    d.s.w.h.place_card(&split_address(0));
    let core = Cnft {
        tree: pk(CARD),
        ..d.card.clone()
    };
    let ix = d.confirm_ix(&core, &ben, 1);
    refused(
        d.as_server(&[ix]),
        "WrongMerkleTree",
        "a Core Card the split holds",
    );

    let pnft = deliver_pnft(&mut d.s.w, &split_address(0));
    let as_tree = Cnft {
        tree: pnft.mint,
        ..d.card.clone()
    };
    let ix = d.confirm_ix(&as_tree, &ben, 1);
    refused(
        d.as_server(&[ix]),
        "WrongMerkleTree",
        "a pNFT the split holds",
    );
    d.assert_still_paid();
}

#[test]
fn a_quote_memo_longer_than_a_compressed_confirmation_fits_is_refused() {
    let mut d = delivered(tier_terms());
    let ben = d.ben();
    let (mut quote, ed) = split_quote_for(&d.s.w, 0, &d.card.id, 35_700_000);
    quote.memo = "m".repeat(101);
    let ix = confirm_delivery_compressed_ix(
        &d.s.server.pubkey(),
        0,
        &d.card,
        d.root(),
        &ben,
        1,
        Some(quote),
        1,
    );
    refused(d.as_server(&[ed, ix]), "MemoTooLong", "a 101-byte memo");
    d.assert_still_paid();
}

#[test]
fn a_decision_that_fails_after_the_transfer_leaves_the_card_with_the_split() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();
    set_in_flight(&mut d.s.w, 0);
    refused(
        d.confirm(&ben, 1),
        "InFlightBelowZero",
        "the pot is not in flight",
    );
    assert_eq!(pack_split(&d.s.w, 0).state, SplitState::Paid);
    assert!(
        d.owned_by(&split_address(0)),
        "Bubblegum's transfer is undone with the rest"
    );
    assert!(!d.owned_by(&ben));
}

#[test]
fn a_compressed_card_outside_collector_crypts_collection_is_refused() {
    let mut d = delivered(attested_terms());
    let ben = d.ben();
    let elsewhere = Cnft {
        collection: Pubkey::new_unique(),
        ..d.card.clone()
    };
    let ix = d.confirm_ix(&elsewhere, &ben, 1);
    refused(
        d.as_server(&[ix]),
        "CollectionMismatch",
        "another collection",
    );
    d.assert_still_paid();
}

#[test]
fn a_compressed_card_that_arrives_after_the_reimbursement_goes_to_the_treasury_and_nowhere_else() {
    let (mut s, players) = paid_split(attested_terms());
    let delegate = use_compressed(&mut s.w.h);
    let card = deliver_compressed(&mut s.w.h, &delegate, &split_address(0));
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    let release = |s: &Splits, to: &Pubkey| {
        let root = tree_root(&s.w.h, &card.tree);
        vec![
            compute_budget_ix(300_000),
            release_late_compressed_ix(&caller.pubkey(), 0, &card, root, to),
        ]
    };
    refused(
        s.w.h.send(&caller, &[], &release(&s, &treasury)),
        "NoLateCard",
        "while the split can still be decided",
    );
    reimburse_all(&mut s, &players);
    refused(
        s.w.h.send(&caller, &[], &release(&s, &players[1].pubkey())),
        "WrongTreasury",
        "to a holder",
    );
    let mut not_a_tree = release(&s, &treasury);
    replace_account(&mut not_a_tree[1], &card.tree, pk(USDC_MINT));
    refused(
        s.w.h.send(&caller, &[], &not_a_tree),
        "WrongMerkleTree",
        "an account that is not a tree",
    );
    s.w.h.send(&caller, &[], &release(&s, &treasury)).unwrap();
    assert!(
        compressed_owned_by(&mut s.w.h, &delegate, &card, &treasury),
        "the late Card is Kasor's"
    );
}
