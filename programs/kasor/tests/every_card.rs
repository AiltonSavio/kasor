//! The engine's rules, proven once for each Card standard: every test here runs as `<rule>::core`, `<rule>::pnft` and
//! `<rule>::legacy_nft` through `CardUnderTest` (`common/card.rs`). What only one standard does (its transfer, its rule
//! set, its TokenRecord, its Rent destination, its lookup table) stays in that standard's own files.
mod common;

#[path = "every_card/draw.rs"]
mod draw;
#[path = "every_card/forfeit.rs"]
mod forfeit;
#[path = "every_card/reclaim.rs"]
mod reclaim;
#[path = "every_card/settle.rs"]
mod settle;

use common::*;
use kasor::state::LoanState;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

/// The Floor of the valid Draw: the Quote's price, 50 USDC.
const FLOOR: u64 = 50 * USDC;
const PRICE_BIG: u64 = 60 * USDC;
const DAY: i64 = 86_400;

fn u64_at(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}

fn event(logs: &[String], name: &str) -> Vec<u8> {
    event_data(logs, name).unwrap_or_else(|| panic!("a {name} event"))
}

/// Everything a refused instruction must leave as it was.
#[derive(Debug, PartialEq)]
struct Snapshot {
    config: Vec<u8>,
    pool: u64,
    claim: u64,
    player_usdc: u64,
    receipt: u64,
    in_custody: bool,
    drawn: bool,
}

fn snapshot<C: CardUnderTest>(c: &C) -> Snapshot {
    Snapshot {
        config: config_bytes(c.world()),
        pool: c.usdc(&pool_token()),
        claim: c.claim_balance(),
        player_usdc: c.usdc(&c.player_usdc()),
        receipt: c.usdc(&c.receipt()),
        in_custody: c.holds_card(&c.custody()),
        drawn: c.loan().is_some_and(|l| l.state == LoanState::Drawn),
    }
}

/// `result` is refused with `reason`, and the Card, the Loan, the totals and the USDC are as they were before.
fn refused_and_unchanged<C: CardUnderTest>(
    c: &C,
    before: &Snapshot,
    result: Result<Vec<String>, String>,
    reason: &str,
) {
    let error = result.expect_err(reason);
    assert!(error.contains(reason), "expected {reason}, got\n{error}");
    assert_eq!(&snapshot(c), before, "{reason}: nothing changed");
}

/// Which error comes back when a request has two faults at once: `first` must appear and `second` must not.
fn only_the_first_error(error: &str, first: &str, second: &str) {
    assert!(error.contains(first), "expected {first}, got\n{error}");
    assert!(
        !error.contains(second),
        "{second} must come after {first}, got\n{error}"
    );
}

/// The Loan's `version` byte.
const VERSION_AT: usize = 8;
/// The Loan's `standard` byte.
const STANDARD_AT: usize = 12;

/// The `standard` bytes a Loan of `C` could be patched to: the other two standards and one no standard uses.
fn other_standards<C: CardUnderTest>() -> impl Iterator<Item = u8> {
    [
        kasor::state::STANDARD_CORE,
        kasor::state::STANDARD_PNFT,
        kasor::state::STANDARD_LEGACY,
        255,
    ]
    .into_iter()
    .filter(|s| *s != C::STANDARD)
}

/// Makes `key` an executable account owned by the upgradeable loader, as if its keypair had been used as a program id
/// after the wallet was emptied.
fn make_executable<C: CardUnderTest>(c: &mut C, key: &Pubkey) {
    let mut account = c.world().h.svm.get_account(key).unwrap();
    account.executable = true;
    account.owner = solana_sdk::bpf_loader_upgradeable::id();
    account.data = [vec![2, 0, 0, 0], program_data_address().to_bytes().to_vec()].concat();
    c.world_mut().h.svm.set_account(*key, account).unwrap();
}

/// A USDC account at the Custody's receipt address, holding `amount`.
fn put_receipt<C: CardUnderTest>(c: &mut C, amount: u64) -> Pubkey {
    let (token, custody) = (c.receipt(), c.custody());
    set_token_account(
        &mut c.world_mut().h.svm,
        &token,
        &pk(USDC_MINT),
        &custody,
        amount,
    );
    token
}

fn is_closed<C: CardUnderTest>(c: &C, key: &Pubkey) -> bool {
    c.world()
        .h
        .svm
        .get_account(key)
        .is_none_or(|a| a.data.is_empty() && a.lamports == 0)
}

/// Repays the debt from the Player's USDC account: tops it up to `DEBT` and reclaims.
fn reclaim_paying<C: CardUnderTest>(c: &mut C, loan_number: u64) -> Result<Vec<String>, String> {
    let usdc = c.player_usdc();
    c.world_mut().h.set_token_amount(&usdc, DEBT);
    c.reclaim(loan_number)
}
