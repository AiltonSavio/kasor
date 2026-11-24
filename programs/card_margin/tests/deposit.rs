mod common;

use card_margin::state::{Loan, LoanState};
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

const FROZEN_OFFSET_FROM_PLUGIN: usize = 1;
const PERMANENT_FREEZE_AT: usize = 179;

struct Deposit {
    w: World,
    player: Keypair,
    card: Pubkey,
    collection: Pubkey,
}

fn setup() -> Deposit {
    let mut w = initialized();
    let player = Keypair::new();
    w.h.fund(&player.pubkey(), 1_000_000_000);
    w.h.place_card(&player.pubkey());
    Deposit {
        w,
        player,
        card: pk(CARD),
        collection: pk(COLLECTION),
    }
}

impl Deposit {
    fn player_key(&self) -> Keypair {
        Keypair::from_bytes(&self.player.to_bytes()).unwrap()
    }

    fn deposit(&mut self) -> Result<(), String> {
        let ix = deposit_card_ix(&self.player.pubkey(), &self.card, &self.collection);
        self.w.h.send(&self.player, &[], &[ix])
    }

    fn reclaim(&mut self, by: &Keypair) -> Result<(), String> {
        let ix = reclaim_ix(&by.pubkey(), &self.card, &self.collection, 1);
        self.w.h.send(by, &[], &[ix])
    }

    fn card_data(&self) -> Vec<u8> {
        self.w.h.svm.get_account(&self.card).unwrap().data
    }
}

#[test]
fn a_deposit_moves_the_card_to_its_custody_and_opens_a_deposited_loan() {
    let mut d = setup();
    let before = d.card_data();
    d.deposit().unwrap();

    assert_eq!(d.w.h.card_owner(), custody_address(&d.card));
    let l: Loan = loan(&d.w, &d.card).expect("a Loan exists");
    assert_eq!(l.version, card_margin::state::LOAN_VERSION);
    assert_eq!(l.state, LoanState::Deposited);
    assert_eq!(l.standard, 0);
    assert_eq!(l.loan_number, 1);
    assert_eq!(l.pool, config_address());
    assert_eq!(l.player, d.player.pubkey());
    assert_eq!(l.card, d.card);
    assert_eq!([l.principal, l.fee, l.floor], [0, 0, 0]);
    assert_eq!([l.window_end, l.deadline, l.drawn_at], [0, 0, 0]);
    assert_eq!(l.deposited_at, NOW);
    let (_, bump) = Pubkey::find_program_address(&[b"loan", d.card.as_ref()], &card_margin::ID);
    assert_eq!(l.bump, bump);
    let (_, custody_bump) =
        Pubkey::find_program_address(&[b"custody", d.card.as_ref()], &card_margin::ID);
    assert_eq!(l.custody_bump, custody_bump);

    let c = config(&d.w);
    assert_eq!(c.next_loan_number, 2);
    assert_eq!(c.outstanding_principal, 0);

    let after = d.card_data();
    assert_eq!(after.len(), before.len(), "the Custody adds no plugin");
    assert_eq!(&after[33..], &before[33..], "only the holder changed");
}

#[test]
fn a_deposit_is_not_blocked_by_a_pause() {
    let mut d = setup();
    let ix = set_paused_ix(&d.w.admin.pubkey(), true);
    d.w.h.send(&d.w.admin, &[], &[ix]).unwrap();
    d.deposit().unwrap();
    assert_eq!(d.w.h.card_owner(), custody_address(&d.card));
}

#[test]
fn the_player_takes_the_card_back_and_the_loan_closes_with_its_rent() {
    let mut d = setup();
    d.deposit().unwrap();
    let rent =
        d.w.h
            .svm
            .get_account(&loan_address(&d.card))
            .unwrap()
            .lamports;
    let before = d.w.h.svm.get_account(&d.player.pubkey()).unwrap().lamports;
    let player = d.player_key();
    d.reclaim(&player).unwrap();

    assert_eq!(d.w.h.card_owner(), d.player.pubkey());
    assert!(loan(&d.w, &d.card).is_none(), "the Loan is closed");
    let after = d.w.h.svm.get_account(&d.player.pubkey()).unwrap().lamports;
    assert_eq!(
        after,
        before + rent - 5_000,
        "the rent comes back; one signature fee is paid"
    );
    assert_eq!(config(&d.w).outstanding_principal, 0);
}

#[test]
fn a_card_can_be_deposited_again_after_it_was_taken_back() {
    let mut d = setup();
    d.deposit().unwrap();
    let player = d.player_key();
    d.reclaim(&player).unwrap();
    d.deposit().unwrap();
    assert_eq!(d.w.h.card_owner(), custody_address(&d.card));
    assert_eq!(loan(&d.w, &d.card).unwrap().loan_number, 2);
    assert_eq!(config(&d.w).next_loan_number, 3);
}

#[test]
fn only_the_loans_player_can_take_the_card_back() {
    let mut d = setup();
    d.deposit().unwrap();
    let stranger = Keypair::new();
    d.w.h.fund(&stranger.pubkey(), 1_000_000_000);
    let error = d.reclaim(&stranger).expect_err("stranger reclaims");
    assert!(error.contains("NotLoanPlayer"), "{error}");
    assert_eq!(d.w.h.card_owner(), custody_address(&d.card));
    assert!(loan(&d.w, &d.card).is_some());
}

#[test]
fn a_drawn_loan_is_not_reclaimed_without_the_repayment_accounts() {
    let mut d = setup();
    d.deposit().unwrap();
    let address = loan_address(&d.card);
    let mut account = d.w.h.svm.get_account(&address).unwrap();
    account.data[8 + 3] = 1;
    d.w.h.svm.set_account(address, account).unwrap();
    let player = d.player_key();
    let error = d.reclaim(&player).expect_err("drawn loan");
    assert!(error.contains("RepaymentAccountsMissing"), "{error}");
    assert_eq!(d.w.h.card_owner(), custody_address(&d.card));
}

#[test]
fn a_card_that_already_has_a_loan_cannot_be_deposited_again() {
    let mut d = setup();
    d.deposit().unwrap();
    d.w.h.place_card(&d.player.pubkey());
    let error = d.deposit().expect_err("second deposit");
    assert!(error.contains("already in use"), "{error}");
    assert_eq!(loan(&d.w, &d.card).unwrap().loan_number, 1);
    assert_eq!(config(&d.w).next_loan_number, 2);
}

#[test]
fn a_card_the_player_does_not_hold_is_refused() {
    let mut d = setup();
    d.w.h.place_card(&Pubkey::new_unique());
    let error = d.deposit().expect_err("not the holder");
    assert!(error.contains("CardNotHeldByPlayer"), "{error}");
    assert!(loan(&d.w, &d.card).is_none());
}

#[test]
fn an_asset_that_is_not_a_metaplex_core_asset_is_refused() {
    let mut d = setup();
    let mint = pk(USDC_MINT);
    let ix = deposit_card_ix(&d.player.pubkey(), &mint, &d.collection);
    let error = d.w.h.send(&d.player, &[], &[ix]).expect_err("a token mint");
    assert!(error.contains("NotACoreAsset"), "{error}");

    let ix = deposit_card_ix(&d.player.pubkey(), &d.collection, &d.collection);
    let error =
        d.w.h
            .send(&d.player, &[], &[ix])
            .expect_err("a Core collection account");
    assert!(error.contains("NotACoreAsset"), "{error}");
}

#[test]
fn a_collection_that_is_not_the_cards_is_refused() {
    let mut d = setup();
    d.collection = Pubkey::new_unique();
    let error = d.deposit().expect_err("wrong collection");
    assert!(error.contains("CollectionMismatch"), "{error}");
}

#[test]
fn a_listed_and_frozen_card_is_refused() {
    let mut d = setup();
    d.card = d.w.h.place_fixture_card("card_listed", &d.player.pubkey());
    let error = d.deposit().expect_err("listed card");
    assert!(error.contains("CardHasForeignPlugin"), "{error}");
    assert_eq!(d.w.h.card_owner_of(&d.card), d.player.pubkey());
    assert!(loan(&d.w, &d.card).is_none());
}

#[test]
fn a_card_whose_permanent_freeze_is_switched_on_is_refused() {
    let mut d = setup();
    let offset = permanent_freeze_offset(&d.card_data());
    d.w.h
        .patch(&d.card, |data| data[offset + FROZEN_OFFSET_FROM_PLUGIN] = 1);
    let error = d.deposit().expect_err("frozen");
    assert!(error.contains("CardFrozen"), "{error}");
}

#[test]
fn a_card_with_an_external_plugin_adapter_is_refused() {
    let mut d = setup();
    let data = d.card_data();
    let at = data.len() - 4;
    d.w.h.patch(&d.card, |data| data[at] = 1);
    let error = d.deposit().expect_err("external adapter");
    assert!(error.contains("CardHasForeignPlugin"), "{error}");
}

#[test]
fn a_card_that_is_cut_short_is_refused() {
    let mut d = setup();
    d.w.h.truncate(&d.card, 100);
    let error = d.deposit().expect_err("truncated");
    assert!(error.contains("MalformedCard"), "{error}");
}

fn permanent_freeze_offset(data: &[u8]) -> usize {
    assert_eq!(
        data[PERMANENT_FREEZE_AT], 5,
        "the fixture's permanent freeze delegate"
    );
    PERMANENT_FREEZE_AT
}

/// Baseline for the refactor of ticket 34: the compute units of a Deposit, printed (run with `--nocapture`).
#[test]
fn compute_units_of_a_deposit() {
    let mut w = initialized();
    let player = fixed_player();
    w.h.fund(&player.pubkey(), 1_000_000_000);
    w.h.place_card(&player.pubkey());
    let ix = deposit_card_ix(&player.pubkey(), &pk(CARD), &pk(COLLECTION));
    let logs = w.h.send_logs(&player, &[], &[ix]).unwrap();
    println!("CU deposit_card: {}", program_cu(&logs));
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

#[test]
fn order_deposit_checks_the_holder_before_the_collection() {
    let mut d = setup();
    d.w.h.place_card(&Pubkey::new_unique());
    d.collection = Pubkey::new_unique();
    let error = d.deposit().expect_err("two faults");
    only_the_first_error(&error, "CardNotHeldByPlayer", "CollectionMismatch");
}
