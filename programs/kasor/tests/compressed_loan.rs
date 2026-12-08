//! What only a compressed Card's Loan does: the leaf, its proof, the tree and the collection. The rules every standard
//! shares run for compressed Cards in `every_card.rs`.
mod common;

use common::*;
use kasor::state::{LoanState, STANDARD_COMPRESSED};
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

/// Account compression's refusal of a leaf, root or proof the tree does not hold. A program cannot catch an error from
/// inside a CPI, so a stale proof, a leaf someone else owns and a wrong delegate all read the same.
const NOT_IN_TREE: &str = "Invalid root recomputed from proof";
/// Account compression's refusal of a proof whose leaf the tree changed after the proof's root.
const LEAF_CHANGED: &str = "current leaf value does not match the supplied proof's leaf value";

fn send(
    s: &mut CompressedSetup,
    signer: &Keypair,
    ixs: &[Instruction],
) -> Result<Vec<String>, String> {
    let mut all = vec![compressed_budget()];
    all.extend_from_slice(ixs);
    s.w.h.send_logs(signer, &[], &all)
}

fn send_draw(s: &mut CompressedSetup, ixs: &[Instruction]) -> Result<Vec<String>, String> {
    let (player, attestor) = (s.player_key(), copy_keypair(&s.w.attestor_key));
    s.w.h.send_logs(&player, &[&attestor], ixs)
}

/// The neighbour of the Card's leaf (162, under the same canopy node), as dumped.
fn neighbour(s: &CompressedSetup) -> Cnft {
    dumped_leaf(&s.w.h, "asset2")
}

/// Leaf 162 moved once by Collector Crypt's delegate to `to`: a change to a node of leaf 161's proof. Returns the moved leaf
/// and that node's new value.
fn move_the_neighbour_to(s: &mut CompressedSetup, to: &Pubkey) -> (Cnft, Pubkey) {
    let mut n = neighbour(s);
    n.proof[1] = latest_path_node(&s.w.h, &s.card.tree, 1);
    let moved = move_compressed(&mut s.w.h, &s.delegate, &n, to);
    (moved, latest_path_node(&s.w.h, &s.card.tree, 1))
}

fn move_the_neighbour(s: &mut CompressedSetup) -> Pubkey {
    move_the_neighbour_to(s, &Pubkey::new_unique()).1
}

/// `count` leaves appended by a test tree delegate: each change rolls the tree's 64-root buffer on by one.
fn restock(s: &mut CompressedSetup, count: usize) {
    let tree_delegate = Keypair::new();
    s.w.h.fund(&tree_delegate.pubkey(), 1_000_000_000);
    delegate_tree(&mut s.w.h, &tree_delegate.pubkey());
    append_leaves(&mut s.w.h, &tree_delegate, count);
}

fn copy_of_the_tree(s: &mut CompressedSetup) -> Pubkey {
    let copy = Pubkey::new_unique();
    let tree = s.w.h.svm.get_account(&s.card.tree).unwrap();
    s.w.h.svm.set_account(copy, tree).unwrap();
    copy
}

#[test]
fn a_deposit_moves_the_leaf_into_the_custody_and_opens_a_compressed_loan() {
    let mut s = compressed_setup();
    let custody = s.custody();
    assert!(s.holds(&s.player.pubkey()));

    let logs = s.deposit().expect("the Player deposits the leaf they hold");

    assert!(s.holds(&custody), "the Custody owns the leaf");
    assert!(!s.holds(&s.player.pubkey()));
    let loan = s.loan().unwrap();
    assert_eq!(loan.standard, STANDARD_COMPRESSED);
    assert_eq!(loan.card, s.card.id, "the Loan records the leaf's asset id");
    assert_eq!(loan.state, LoanState::Deposited);
    assert_eq!(loan.player, s.player.pubkey());
    println!("deposit_compressed: {} CU", program_cu(&logs));
}

#[test]
fn a_card_other_than_the_leafs_asset_id_is_refused_at_the_deposit_and_the_reclaim() {
    let mut s = compressed_setup();
    let other = Cnft {
        id: neighbour(&s).id,
        ..s.card.clone()
    };
    let real = std::mem::replace(&mut s.card, other);
    let ix = s.deposit_ix(real.leaf(tree_root(&s.w.h, &real.tree)));
    let player = s.player_key();
    assert_refused(
        send(&mut s, &player, &[ix]),
        "WrongCompressedCard",
        "leaf 161 named as leaf 162's Card",
    );
    s.card = real;
    assert!(s.holds(&s.player.pubkey()));

    // A Loan opened for leaf 161 cannot move the neighbour, even when Collector Crypt sends it to the same Custody.
    s.deposit().unwrap();
    let custody = s.custody();
    let (stray, node) = move_the_neighbour_to(&mut s, &custody);
    s.card.proof[1] = node;
    let id = s.card.id;
    let loans_card = std::mem::replace(&mut s.card, Cnft { id, ..stray });
    let player = s.player.pubkey();
    let reclaim = s.reclaim_ix(&player, &player, 1, None, s.leaf());
    s.card = loans_card;
    let player_key = s.player_key();
    assert_refused(
        send(&mut s, &player_key, &[reclaim]),
        "WrongCompressedCard",
        "the Loan of leaf 161 naming leaf 162",
    );
    assert!(s.holds(&custody), "the Loan's leaf stays");
}

#[test]
fn a_leaf_the_depositor_does_not_hold_is_refused() {
    let mut s = compressed_setup();
    let thief = Keypair::new();
    s.w.h.fund(&thief.pubkey(), 1_000_000_000);
    let mut ix = s.deposit_ix(s.leaf());
    replace_account(&mut ix, &s.player.pubkey(), thief.pubkey());
    assert_refused(
        send(&mut s, &thief, &[ix]),
        NOT_IN_TREE,
        "someone else's leaf",
    );
    assert!(s.holds(&s.player.pubkey()));
    assert!(s.loan().is_none());
}

#[test]
fn a_listed_card_with_a_marketplace_delegate_is_refused_at_the_deposit() {
    let mut s = compressed_setup();
    let player = s.player_key();
    let marketplace = Pubkey::new_unique();
    let ix = delegate_v2_ix(&s.card, &marketplace, s.root());
    send(&mut s, &player, &[ix]).expect("the Player lists the Card: Bubblegum gives it a delegate");
    // The Deposit names the Player as owner and delegate, which is no longer the leaf.
    let ix = s.deposit_ix(s.leaf());
    assert_refused(send(&mut s, &player, &[ix]), NOT_IN_TREE, "a listed Card");
    assert!(s.loan().is_none());
    assert!(
        !s.holds(&player.pubkey()),
        "the leaf no longer reads as the Player's with no delegate"
    );
}

#[test]
fn a_deposit_takes_only_collector_crypts_tree_and_collection_and_the_real_programs() {
    let mut s = compressed_setup();
    let player = s.player_key();
    let copy = copy_of_the_tree(&mut s);
    for (what, key, with, reason) in [
        ("a copy of the tree", s.card.tree, copy, "WrongMerkleTree"),
        (
            "another collection",
            s.card.collection,
            Pubkey::new_unique(),
            "CollectionMismatch",
        ),
        (
            "another Bubblegum",
            pk(BUBBLEGUM),
            Pubkey::new_unique(),
            "WrongCompressionProgram",
        ),
        (
            "another account compression",
            pk(ACCOUNT_COMPRESSION),
            Pubkey::new_unique(),
            "WrongCompressionProgram",
        ),
        (
            "another noop",
            pk(NOOP),
            Pubkey::new_unique(),
            "WrongCompressionProgram",
        ),
    ] {
        let mut ix = s.deposit_ix(s.leaf());
        replace_account(&mut ix, &key, with);
        assert_refused(send(&mut s, &player, &[ix]), reason, what);
    }
    assert!(s.holds(&s.player.pubkey()));
    s.deposit()
        .expect("the same Deposit with the real accounts");
}

#[test]
fn a_draw_proves_on_chain_that_the_custody_still_holds_the_card() {
    let mut s = compressed_deposited();
    let pool = s.w.h.token_balance(&pool_token());
    // Collector Crypt's permanent delegate takes the leaf after the Deposit, before the Draw lands.
    let custody = s.custody();
    s.move_by_collector_crypt(&Pubkey::new_unique());
    assert!(!s.holds(&custody));
    let ixs = s.draw_ixs(&CardDraw::valid());
    assert_refused(
        send_draw(&mut s, &ixs),
        NOT_IN_TREE,
        "a Card that left the Custody",
    );
    assert_eq!(s.w.h.token_balance(&pool_token()), pool, "nothing lent");
    assert_eq!(s.loan().unwrap().state, LoanState::Deposited);
    assert_eq!(s.w.h.token_balance(&s.player_usdc), 0);
}

#[test]
fn a_draw_lends_only_against_a_leaf_of_collector_crypts_tree_with_no_freeze_of_its_own() {
    let mut s = compressed_deposited();
    let leaf = s.leaf();
    let d = CardDraw::valid();
    for (what, flags, reason) in [
        ("frozen", 1, "CompressedCardLocked"),
        ("non-transferable", 4, "CompressedCardLocked"),
    ] {
        let mut ixs = s.draw_ixs(&d);
        *ixs.last_mut().unwrap() = s.draw_ix(
            &d,
            kasor::compressed_asset::CompressedLeaf { flags, ..leaf },
        );
        assert_refused(send_draw(&mut s, &ixs), reason, what);
    }
    // A leaf whose hashes are not the leaf's (as after Collector Crypt rewrote its metadata) is not in the tree.
    let mut ixs = s.draw_ixs(&d);
    let mut data_hash = leaf.data_hash;
    data_hash[0] ^= 1;
    *ixs.last_mut().unwrap() = s.draw_ix(
        &d,
        kasor::compressed_asset::CompressedLeaf { data_hash, ..leaf },
    );
    assert_refused(
        send_draw(&mut s, &ixs),
        NOT_IN_TREE,
        "a leaf the tree does not hold",
    );

    let copy = copy_of_the_tree(&mut s);
    let mut ixs = s.draw_ixs(&d);
    replace_account(ixs.last_mut().unwrap(), &s.card.tree, copy);
    assert_refused(
        send_draw(&mut s, &ixs),
        "WrongCompressedCard",
        "a copy of the tree",
    );
    let mut ixs = s.draw_ixs(&d);
    replace_account(ixs.last_mut().unwrap(), &s.card.tree, pk(USDC_MINT));
    assert_refused(
        send_draw(&mut s, &ixs),
        "WrongMerkleTree",
        "a token mint as the tree",
    );
    let mut ixs = s.draw_ixs(&d);
    replace_account(
        ixs.last_mut().unwrap(),
        &pk(ACCOUNT_COMPRESSION),
        Pubkey::new_unique(),
    );
    assert_refused(
        send_draw(&mut s, &ixs),
        "WrongCompressionProgram",
        "another account compression",
    );

    let ixs = s.draw_ixs(&d);
    let logs = send_draw(&mut s, &ixs).expect("the same Draw with the real leaf");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert!(s.holds(&s.custody()), "the proof moved nothing");
    println!("draw_compressed: {} CU", program_cu(&logs));
}

/// The byte of Collector Crypt's collection that says its permanent freeze delegate has frozen every Card in it.
const COLLECTION_FROZEN_AT: usize = 140;

fn freeze_the_collection(s: &mut CompressedSetup, frozen: bool) {
    let mut collection = s.w.h.svm.get_account(&s.card.collection).unwrap();
    assert_eq!(
        collection.data[COLLECTION_FROZEN_AT - 1],
        5,
        "the permanent freeze delegate"
    );
    collection.data[COLLECTION_FROZEN_AT] = u8::from(frozen);
    s.w.h
        .svm
        .set_account(s.card.collection, collection)
        .unwrap();
}

/// What the Attestor's collection check exists for: the leaf does not show a freeze of the whole collection, so the
/// Draw lends, and no Exit can move the Card until the collection is thawed.
#[test]
fn a_draw_cannot_see_a_frozen_collection_which_stops_every_exit_until_it_is_thawed() {
    let mut s = compressed_deposited();
    freeze_the_collection(&mut s, true);
    let pool = s.w.h.token_balance(&pool_token());
    let ixs = s.draw_ixs(&CardDraw::valid());
    send_draw(&mut s, &ixs).expect("the Draw reads only the leaf");
    assert!(s.w.h.token_balance(&pool_token()) < pool, "the Pool lent");

    let player = s.player_key();
    s.w.h.set_token_amount(&s.player_usdc.clone(), DEBT);
    let reclaim = |s: &CompressedSetup| {
        s.reclaim_ix(
            &player.pubkey(),
            &player.pubkey(),
            1,
            Some(&s.player_usdc.clone()),
            s.leaf(),
        )
    };
    let frozen = reclaim(&s);
    assert_refused(
        send(&mut s, &player, &[frozen]),
        "CollectionIsFrozen",
        "a Reclaim while the collection is frozen",
    );
    let sale = CardSale::new(copy_keypair(&player), copy_keypair(&player), 50 * USDC);
    let ixs = s.sale_ixs(&sale, s.leaf());
    assert_refused(
        s.w.h.send_logs(&player, &[], &ixs),
        "CollectionIsFrozen",
        "a Settle while the collection is frozen",
    );
    s.open_forfeit();
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    let forfeit = s.forfeit_ix(&caller.pubkey(), &treasury, 1, s.leaf());
    assert_refused(
        send(&mut s, &caller, &[forfeit]),
        "CollectionIsFrozen",
        "a Forfeit while the collection is frozen",
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);

    freeze_the_collection(&mut s, false);
    s.w.h.svm.expire_blockhash();
    let thawed = reclaim(&s);
    send(&mut s, &player, &[thawed]).expect("the Card leaves once the collection is thawed");
    assert!(s.holds(&player.pubkey()));
}

/// The Attestor signs a Draw while the Custody holds the Card and Collector Crypt's delegate takes the Card before it
/// lands: account compression replays the change and refuses it, and nothing is lent. Once the Card is back in the
/// Custody the same Draw lands: `verify_leaf` checks the leaf as the tree holds it now.
#[test]
fn a_draw_built_before_the_card_left_is_refused_while_it_is_away_and_lands_once_it_is_back() {
    let mut s = compressed_deposited();
    let custody = s.custody();
    let pool = s.w.h.token_balance(&pool_token());
    let early = s.draw_ixs(&CardDraw::valid());
    s.move_by_collector_crypt(&Pubkey::new_unique());
    assert_refused(
        send_draw(&mut s, &early),
        LEAF_CHANGED,
        "a Draw proved against a root from before the Card left",
    );
    assert_eq!(s.w.h.token_balance(&pool_token()), pool, "nothing lent");
    s.card = move_compressed(&mut s.w.h, &s.delegate, &s.card, &custody);
    s.w.h.svm.expire_blockhash();
    send_draw(&mut s, &early).expect("the same Draw lands once the Custody holds the leaf again");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    assert!(s.holds(&custody));
}

#[test]
fn a_draw_with_a_proof_the_tree_still_remembers_lands_and_one_it_forgot_does_not() {
    let mut s = compressed_deposited();
    let d = CardDraw::valid();
    let early = s.draw_ixs(&d);
    s.card.proof[1] = move_the_neighbour(&mut s);
    restock(&mut s, 62);
    send_draw(&mut s, &early).expect("account compression repairs the proof from its buffer");
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);

    let mut s = compressed_deposited();
    let stale = s.draw_ixs(&d);
    let fresh_node = move_the_neighbour(&mut s);
    restock(&mut s, 64);
    assert_refused(
        send_draw(&mut s, &stale),
        NOT_IN_TREE,
        "a proof read before the neighbour moved and a burst",
    );
    s.card.proof[1] = fresh_node;
    let fresh = s.draw_ixs(&d);
    send_draw(&mut s, &fresh).expect("the same Draw with a proof read now");
}

#[test]
fn a_settle_with_a_stale_proof_changes_nothing_and_a_fresh_one_sells_the_card() {
    let mut s = compressed_drawn();
    let caller = s.player_key();
    let sale = CardSale::new(copy_keypair(&caller), copy_keypair(&caller), 50 * USDC);
    let stale = s.sale_ixs(&sale, s.leaf());
    let fresh_node = move_the_neighbour(&mut s);
    restock(&mut s, 64);
    let pool = s.w.h.token_balance(&pool_token());
    assert_refused(
        s.w.h.send_logs(&caller, &[], &stale),
        NOT_IN_TREE,
        "a stale proof",
    );
    assert_eq!(s.w.h.token_balance(&pool_token()), pool);
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
    s.card.proof[1] = fresh_node;
    assert!(s.holds(&s.custody()));

    let fresh = s.sale_ixs(&sale, s.leaf());
    let logs =
        s.w.h
            .send_logs(&caller, &[], &fresh)
            .expect("a fresh proof");
    assert!(
        s.holds(&pk(DESTINATION_OWNER)),
        "Collector Crypt's destination owns the leaf"
    );
    assert!(s.loan().is_none());
    assert_eq!(s.w.h.token_balance(&pool_token()), pool + DEBT);
    println!("settle_compressed: {} CU", program_cu(&logs));
}

#[test]
fn a_card_collector_crypt_took_out_of_the_custody_cannot_be_sold_reclaimed_or_forfeited() {
    let mut s = compressed_drawn();
    s.move_by_collector_crypt(&Pubkey::new_unique());
    let player = s.player_key();

    let sale = CardSale::new(copy_keypair(&player), copy_keypair(&player), 50 * USDC);
    let ixs = s.sale_ixs(&sale, s.leaf());
    assert_refused(s.w.h.send_logs(&player, &[], &ixs), NOT_IN_TREE, "Settle");

    s.w.h.set_token_amount(&s.player_usdc.clone(), DEBT);
    let reclaim = s.reclaim_ix(
        &player.pubkey(),
        &player.pubkey(),
        1,
        Some(&s.player_usdc.clone()),
        s.leaf(),
    );
    assert_refused(send(&mut s, &player, &[reclaim]), NOT_IN_TREE, "Reclaim");

    let opening = {
        let l = s.loan().unwrap();
        l.window_end.max(l.drawn_at + 259_200) + 604_800
    };
    s.w.h.set_time(opening);
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    let forfeit = s.forfeit_ix(&caller.pubkey(), &treasury, 1, s.leaf());
    assert_refused(send(&mut s, &caller, &[forfeit]), NOT_IN_TREE, "Forfeit");

    let loan = s.loan().unwrap();
    assert_eq!(
        loan.state,
        LoanState::Drawn,
        "the Loan stays open until it is closed as lost (compressed_lost.rs)"
    );
    assert_eq!(config(&s.w).outstanding_principal, loan.principal);
}

#[test]
fn every_exit_names_the_tree_by_the_cards_asset_id() {
    let mut s = compressed_drawn();
    let player = s.player_key();
    let copy = copy_of_the_tree(&mut s);
    s.w.h.set_token_amount(&s.player_usdc.clone(), DEBT);
    for (what, with, reason) in [
        ("a copy of the tree", copy, "WrongCompressedCard"),
        ("a token mint", pk(USDC_MINT), "WrongMerkleTree"),
    ] {
        let mut reclaim = s.reclaim_ix(
            &player.pubkey(),
            &player.pubkey(),
            1,
            Some(&s.player_usdc.clone()),
            s.leaf(),
        );
        replace_account(&mut reclaim, &s.card.tree, with);
        assert_refused(
            send(&mut s, &player, &[reclaim]),
            reason,
            &format!("Reclaim, {what}"),
        );

        let sale = CardSale::new(copy_keypair(&player), copy_keypair(&player), 50 * USDC);
        let mut ixs = s.sale_ixs(&sale, s.leaf());
        replace_account(ixs.last_mut().unwrap(), &s.card.tree, with);
        assert_refused(
            s.w.h.send_logs(&player, &[], &ixs),
            reason,
            &format!("Settle, {what}"),
        );
    }
    for (what, key) in [
        ("Bubblegum", BUBBLEGUM),
        ("account compression", ACCOUNT_COMPRESSION),
        ("noop", NOOP),
    ] {
        let mut reclaim = s.reclaim_ix(
            &player.pubkey(),
            &player.pubkey(),
            1,
            Some(&s.player_usdc.clone()),
            s.leaf(),
        );
        replace_account(&mut reclaim, &pk(key), Pubkey::new_unique());
        assert_refused(
            send(&mut s, &player, &[reclaim]),
            "WrongCompressionProgram",
            what,
        );
    }
    s.open_forfeit();
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = s.w.treasury.pubkey();
    for (what, with, reason) in [
        ("a copy of the tree", copy, "WrongCompressedCard"),
        ("a token mint", pk(USDC_MINT), "WrongMerkleTree"),
    ] {
        let mut forfeit = s.forfeit_ix(&caller.pubkey(), &treasury, 1, s.leaf());
        replace_account(&mut forfeit, &s.card.tree, with);
        assert_refused(
            send(&mut s, &caller, &[forfeit]),
            reason,
            &format!("Forfeit, {what}"),
        );
    }
    assert!(s.holds(&s.custody()));
}

#[test]
fn a_stranger_settles_only_into_the_players_claim_account() {
    let mut s = compressed_drawn();
    let deadline = s.loan().unwrap().deadline;
    s.w.h.set_time(deadline);
    let stranger = Keypair::new();
    s.w.h.fund(&stranger.pubkey(), 5_000_000_000);
    let sale = CardSale::new(copy_keypair(&stranger), copy_keypair(&stranger), 50 * USDC);
    let mut ixs = s.sale_ixs(&sale, s.leaf());
    let theirs = player_token_for(&mut s.w, &stranger.pubkey());
    let claim = claim_token_address(&s.player.pubkey());
    replace_account(ixs.last_mut().unwrap(), &claim, theirs);
    assert_refused(
        s.w.h.send_logs(&stranger, &[], &ixs),
        "WrongClaimToken",
        "the stranger's own account",
    );
    assert!(s.holds(&s.custody()));

    let ixs = s.sale_ixs(&sale, s.leaf());
    s.w.h
        .send_logs(&stranger, &[], &ixs)
        .expect("into the Claim account");
    assert_eq!(s.w.h.token_balance(&claim), 50 * USDC - DEBT);
}

#[test]
fn a_destination_the_quote_was_not_signed_for_is_refused_even_when_collector_crypt_allows_it() {
    let mut s = compressed_drawn();
    let player = s.player_key();
    let sale = CardSale::new(copy_keypair(&player), copy_keypair(&player), 50 * USDC);
    let mut ixs = s.sale_ixs(&sale, s.leaf());
    let other = pk("MidJLFXyuVs6s7kKuc9BtwZ22jzJ9zNz6T32RKHen4u");
    replace_account(ixs.last_mut().unwrap(), &pk(DESTINATION_OWNER), other);
    let error =
        s.w.h
            .send_logs(&player, &[], &ixs)
            .expect_err("another allow-listed destination");
    assert!(
        error.contains("Ed25519MessageMismatch"),
        "cc_buyback refuses the Quote it did not sign, though both destinations are allow-listed:\n{error}"
    );
    assert!(
        s.holds(&s.custody()),
        "the leaf's move is undone with the rest"
    );
    assert_eq!(s.loan().unwrap().state, LoanState::Drawn);
}

#[test]
fn a_quote_memo_longer_than_a_compressed_transaction_fits_is_refused() {
    let mut s = compressed_deposited();
    let d = CardDraw {
        memo_len: Some(kasor::quote::PNFT_SETTLE_MEMO_MAX_LEN + 1),
        ..CardDraw::valid()
    };
    let ixs = s.draw_ixs(&d);
    assert_refused(send_draw(&mut s, &ixs), "MemoTooLong", "Draw");

    let ixs = s.draw_ixs(&CardDraw::valid());
    send_draw(&mut s, &ixs).unwrap();
    let player = s.player_key();
    let mut sale = CardSale::new(copy_keypair(&player), copy_keypair(&player), 50 * USDC);
    sale.memo_len = Some(kasor::quote::PNFT_SETTLE_MEMO_MAX_LEN + 1);
    let ixs = s.sale_ixs(&sale, s.leaf());
    assert_refused(s.w.h.send_logs(&player, &[], &ixs), "MemoTooLong", "Settle");
}

#[test]
fn compute_units_of_the_compressed_deposit_draw_reclaim_and_forfeit() {
    let mut s = compressed_setup();
    let deposit = s.deposit().unwrap();
    let ixs = s.draw_ixs(&CardDraw::valid());
    let draw = send_draw(&mut s, &ixs).unwrap();
    let player = s.player_key();
    s.w.h.set_token_amount(&s.player_usdc.clone(), DEBT);
    let reclaim = s.reclaim_ix(
        &player.pubkey(),
        &player.pubkey(),
        1,
        Some(&s.player_usdc.clone()),
        s.leaf(),
    );
    let reclaim = send(&mut s, &player, &[reclaim]).unwrap();
    assert!(s.holds(&player.pubkey()), "the Player has the Card back");

    let mut f = compressed_drawn();
    let l = f.loan().unwrap();
    f.w.h
        .set_time(l.window_end.max(l.drawn_at + 259_200) + 604_800);
    let caller = Keypair::new();
    f.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let treasury = f.w.treasury.pubkey();
    let ix = f.forfeit_ix(&caller.pubkey(), &treasury, 1, f.leaf());
    let forfeit = send(&mut f, &caller, &[ix]).unwrap();
    assert!(f.holds(&treasury), "the Treasury has the Card");

    for (name, logs) in [
        ("deposit", deposit),
        ("draw", draw),
        ("reclaim", reclaim),
        ("forfeit", forfeit),
    ] {
        let units = program_cu(&logs);
        println!("{name}_compressed: {units} CU");
        assert!(
            units < u64::from(COMPRESSED_UNITS),
            "{name} fits the 600,000 units the tests ask for"
        );
    }
}
