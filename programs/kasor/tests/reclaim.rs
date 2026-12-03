mod common;

use common::*;
use solana_sdk::signature::{Keypair, Signer};

fn player_key(s: &Setup) -> Keypair {
    Keypair::from_bytes(&s.player.to_bytes()).unwrap()
}

fn reclaim(s: &mut Setup) -> Result<Vec<String>, String> {
    let player = player_key(s);
    let ix = reclaim_paid_ix(&player.pubkey(), &s.card, &s.collection, 1, &s.player_token);
    s.w.h.send_logs(&player, &[], &[ix])
}

/// Baseline for the refactor of ticket 34: the compute units of both Reclaims, printed (run with `--nocapture`).
#[test]
fn compute_units_of_a_reclaim() {
    let mut s = setup_with_player(fixed_player());
    let player = player_key(&s);
    let ix = reclaim_ix(&player.pubkey(), &s.card, &s.collection, 1);
    let logs = s.w.h.send_logs(&player, &[], &[ix]).unwrap();
    println!("CU reclaim of a Loan never drawn: {}", program_cu(&logs));

    let mut s = drawn_with_player(fixed_player());
    s.w.h.set_token_amount(&s.player_token, DEBT);
    let logs = reclaim(&mut s).unwrap();
    println!("CU reclaim of a drawn Loan: {}", program_cu(&logs));
}
