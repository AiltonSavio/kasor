//! One Config, one set of counters, one cap, two standards: a Core Loan and a pNFT Loan side by side.
mod common;

use common::*;
use solana_sdk::signature::{Keypair, Signer};

#[test]
fn core_and_pnft_loans_share_the_numbering_the_cap_and_the_totals() {
    let mut core = setup();
    // The cap: 70 USDC open plus forfeited in all.
    let ix = update_config_ix(
        &core.w.admin.pubkey(),
        core.w.attestor,
        card_margin::state::Limits {
            max_loan: 50 * USDC,
            max_outstanding: 70 * USDC,
            ..default_limits()
        },
    );
    core.w.h.send(&core.w.admin, &[], &[ix]).unwrap();
    let attempt = Attempt::valid(&core);
    run(&mut core, &attempt).expect("the Core Draw of 30 USDC");
    assert_eq!(loan(&core.w, &core.card).unwrap().loan_number, 1);

    let (core_player, core_card, core_collection, core_token) = (
        Keypair::from_bytes(&core.player.to_bytes()).unwrap(),
        core.card,
        core.collection,
        core.player_token,
    );
    let mut s = pnft_on(core.w, Keypair::new());
    s.deposit().expect("the pNFT Deposit");
    let pnft_loan = s.loan().unwrap();
    assert_eq!(pnft_loan.loan_number, 2, "the numbering is shared");
    assert_eq!(config(&s.w).next_loan_number, 3);

    // 30 open; a pNFT Draw of 41 would make 71 against a cap of 70, one of 40 is exactly the cap.
    let mut too_much = PnftDraw::valid();
    too_much.principal = 41 * USDC;
    too_much.price = 60 * USDC;
    assert_refused(
        s.draw(&too_much),
        "AboveTotalCap",
        "71 USDC against a cap of 70",
    );
    let mut at_cap = PnftDraw::valid();
    at_cap.principal = 40 * USDC;
    at_cap.price = 60 * USDC;
    s.draw(&at_cap).expect("exactly the cap");
    assert_eq!(config(&s.w).outstanding_principal, 70 * USDC);

    // The pNFT is forfeited: its principal moves from open to forfeited and still counts against the cap.
    let caller = s.funded(5_000_000_000);
    let at = s.opening();
    s.w.h.set_time(at);
    s.forfeit(&caller, 2).expect("the pNFT forfeiture");
    let c = config(&s.w);
    assert_eq!(
        (c.outstanding_principal, c.forfeited_unpaid),
        (30 * USDC, 40 * USDC)
    );

    // The Core Loan is reclaimed: open falls to zero, forfeited stays.
    s.w.h.set_token_amount(&core_token, DEBT);
    let ix = reclaim_paid_ix(
        &core_player.pubkey(),
        &core_card,
        &core_collection,
        1,
        &core_token,
    );
    s.w.h
        .send(&core_player, &[], &[ix])
        .expect("the Core Reclaim");
    let c = config(&s.w);
    assert_eq!(
        (c.outstanding_principal, c.forfeited_unpaid),
        (0, 40 * USDC)
    );
    assert!(loan(&s.w, &core_card).is_none());
    assert!(s.loan().is_none());
}
