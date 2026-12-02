// Ticket 77, ADRs 0006 and 0007: a Pack Split. One pack, one question with 2 to 6 answers, one Player per answer at the
// price Kasor's server set. This file covers what happens before the pack is bought: the settings, opening, joining,
// cancelling and the refunds when an answer stays empty.
mod common;

use common::split::*;
use common::*;
use solana_sdk::signature::{Keypair, Signer};

const PRICES: [u64; 4] = [13 * USDC, 7_500_000, 2_750_000, 1_750_000];

// ---------------------------------------------------------------- settings

#[test]
fn only_the_admin_creates_the_split_settings_and_only_once_the_treasury_is_set() {
    let mut w = initialized();
    let s = Keypair::new();
    let stranger = Keypair::new();
    w.h.fund(&stranger.pubkey(), 1_000_000_000);
    refused(
        w.h.send(
            &w.admin,
            &[],
            &[init_split_config_ix(
                &w.admin.pubkey(),
                settings(&s.pubkey()),
            )],
        ),
        "TreasuryNotSet",
        "a late Card would have nowhere to go",
    );
    let ix = set_treasury_ix(&w.admin.pubkey(), &w.treasury.pubkey());
    w.h.send(&w.admin, &[&w.treasury], &[ix]).unwrap();
    refused(
        w.h.send(
            &stranger,
            &[],
            &[init_split_config_ix(
                &stranger.pubkey(),
                settings(&s.pubkey()),
            )],
        ),
        "ConstraintHasOne",
        "a stranger",
    );
    w.h.send(
        &w.admin,
        &[],
        &[init_split_config_ix(
            &w.admin.pubkey(),
            settings(&s.pubkey()),
        )],
    )
    .unwrap();
    let c = split_config(&w);
    assert_eq!(c.server, s.pubkey());
    assert_eq!(c.next_split_id, 0);
    assert_eq!(c.in_flight_cap, 250 * USDC);
}

#[test]
fn an_escrow_someone_created_ahead_of_the_split_does_not_block_it() {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    set_token_account(
        &mut s.w.h.svm,
        &escrow_address(0),
        &pk(USDC_MINT),
        &split_address(0),
        0,
    );
    s.open(&ana, &PRICES, 0).unwrap();
    assert_eq!(s.w.h.token_balance(&escrow_address(0)), 13 * USDC);
}

#[test]
fn a_pot_above_the_in_flight_cap_cannot_open_and_a_rotated_server_lets_nobody_join() {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    let mut low_cap = settings_with(&s.server.pubkey(), &s.cc.pubkey(), &s.treasury);
    low_cap.in_flight_cap = 20 * USDC;
    s.w.h
        .send(
            &s.w.admin,
            &[],
            &[set_split_config_ix(&s.w.admin.pubkey(), low_cap, false)],
        )
        .unwrap();
    refused(
        s.open(&ana, &PRICES, 0),
        "PotAboveMax",
        "a $25 pot that could never be paid under a $20 cap",
    );

    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    let (ben, _) = stranger(&mut s.w, 50 * USDC);
    s.open(&ana, &PRICES, 0).unwrap();
    let rotated = settings_with(&Keypair::new().pubkey(), &s.cc.pubkey(), &s.treasury);
    s.w.h
        .send(
            &s.w.admin,
            &[],
            &[set_split_config_ix(&s.w.admin.pubkey(), rotated, false)],
        )
        .unwrap();
    refused(
        s.join(&ben, 1, PRICES[1]),
        "NotSplitServer",
        "a split whose pack could no longer be bought",
    );
}

// ---------------------------------------------------------------- open

#[test]
fn ana_opens_a_split_at_the_servers_prices_and_pays_for_her_answer() {
    let mut s = splits();
    let (ana, ana_token) = stranger(&mut s.w, 50 * USDC);
    s.open(&ana, &PRICES, 0).unwrap();
    let split = pack_split(&s.w, 0);
    assert_eq!(split.pot, 25 * USDC);
    assert_eq!(split.answer_count, 4);
    assert_eq!(split.answers[0].holder, ana.pubkey());
    assert_eq!(split.answers[1].price, 7_500_000);
    assert_eq!(split.join_deadline, NOW + 1_800);
    assert_eq!(s.w.h.token_balance(&ana_token), 37 * USDC);
    assert_eq!(s.w.h.token_balance(&escrow_address(0)), 13 * USDC);
    assert_eq!(
        split_config(&s.w).next_split_id,
        1,
        "the next split gets the next id"
    );
}

#[test]
fn an_open_is_refused_without_the_server_or_on_prices_the_split_cannot_hold() {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    let stranger_server = Keypair::new();
    refused(
        s.w.h.send(
            &ana,
            &[&stranger_server],
            &[open_split_ix(
                &ana.pubkey(),
                &stranger_server.pubkey(),
                0,
                &PRICES,
                0,
            )],
        ),
        "NotSplitServer",
        "prices not approved by Kasor's server",
    );
    refused(
        s.open(&ana, &[25 * USDC], 0),
        "AnswerCountOutOfBounds",
        "one answer",
    );
    refused(
        s.open(&ana, &[USDC; 7], 0),
        "AnswerCountOutOfBounds",
        "seven answers",
    );
    refused(
        s.open(&ana, &[25 * USDC, 0], 0),
        "ZeroAmount",
        "an answer priced at zero",
    );
    refused(
        s.open(&ana, &[300 * USDC, 1], 0),
        "PotAboveMax",
        "a pot above the cap",
    );
    refused(
        s.open(&ana, &PRICES, 4),
        "NoSuchAnswer",
        "an answer that does not exist",
    );
    let ix = open_split_ix(&ana.pubkey(), &s.server.pubkey(), 5, &PRICES, 0);
    refused(
        s.w.h.send(&ana, &[&s.server], &[ix]),
        "WrongSplitId",
        "an id that is not the next one",
    );
    s.pause(true);
    refused(
        s.open(&ana, &PRICES, 0),
        "Paused",
        "while splits are paused",
    );
}

// ---------------------------------------------------------------- join

#[test]
fn players_take_the_empty_answers_at_their_prices_and_the_split_is_full_when_all_are_held() {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    s.open(&ana, &PRICES, 0).unwrap();
    let mut players = vec![];
    for answer in 1..4u8 {
        let (p, token) = stranger(&mut s.w, 50 * USDC);
        s.w.h.set_time(NOW + 60 * answer as i64);
        s.join(&p, answer, PRICES[answer as usize]).unwrap();
        assert_eq!(
            s.w.h.token_balance(&token),
            50 * USDC - PRICES[answer as usize]
        );
        players.push(p);
    }
    let split = pack_split(&s.w, 0);
    assert_eq!(split.state, card_margin::state::SplitState::Full);
    assert_eq!(
        split.buy_deadline,
        NOW + 180 + 600,
        "the buy window starts when the last answer is taken"
    );
    assert_eq!(
        s.w.h.token_balance(&escrow_address(0)),
        25 * USDC,
        "the pot is exactly one pack"
    );
}

#[test]
fn a_join_is_refused_for_a_taken_answer_a_second_answer_a_wrong_price_or_a_closed_window() {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    let (ben, _) = stranger(&mut s.w, 50 * USDC);
    s.open(&ana, &PRICES, 0).unwrap();
    refused(s.join(&ben, 0, PRICES[0]), "AnswerTaken", "Ana's answer");
    refused(
        s.join(&ana, 1, PRICES[1]),
        "AlreadyHoldsAnswer",
        "Ana taking a second answer",
    );
    refused(
        s.join(&ben, 1, PRICES[1] - 1),
        "PriceMismatch",
        "a price other than the recorded one",
    );
    refused(
        s.join(&ben, 9, PRICES[1]),
        "NoSuchAnswer",
        "an answer that does not exist",
    );
    s.w.h.set_time(NOW + 1_801);
    refused(
        s.join(&ben, 1, PRICES[1]),
        "JoinClosed",
        "after the join window",
    );
}

// ---------------------------------------------------------------- cancel and refunds

#[test]
fn ana_cancels_while_alone_and_not_once_someone_joined() {
    let mut s = splits();
    let (ana, ana_token) = stranger(&mut s.w, 50 * USDC);
    s.open(&ana, &PRICES, 0).unwrap();
    s.w.h
        .send(&ana, &[], &[cancel_split_ix(&ana.pubkey(), 0)])
        .unwrap();
    assert_eq!(s.w.h.token_balance(&ana_token), 50 * USDC);
    assert_eq!(
        pack_split(&s.w, 0).state,
        card_margin::state::SplitState::Cancelled
    );

    let (carla, _) = stranger(&mut s.w, 50 * USDC);
    let (dan, _) = stranger(&mut s.w, 50 * USDC);
    s.open(&carla, &PRICES, 0).unwrap();
    s.w.h
        .send(&dan, &[], &[join_split_ix(&dan.pubkey(), 1, 1, PRICES[1])])
        .unwrap();
    refused(
        s.w.h
            .send(&carla, &[], &[cancel_split_ix(&carla.pubkey(), 1)]),
        "SplitNotCancellable",
        "after Dan joined",
    );
}

#[test]
fn when_an_answer_stays_empty_each_holder_takes_back_exactly_their_own_price_once() {
    let mut s = splits();
    let (ana, ana_token) = stranger(&mut s.w, 50 * USDC);
    let (ben, ben_token) = stranger(&mut s.w, 50 * USDC);
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    s.open(&ana, &PRICES, 0).unwrap();
    s.join(&ben, 1, PRICES[1]).unwrap();
    refused(
        s.w.h.send(
            &caller,
            &[],
            &[refund_stake_ix(&caller.pubkey(), 0, 0, &ana.pubkey())],
        ),
        "RefundNotOpen",
        "inside the join window",
    );
    s.w.h.set_time(NOW + 1_801);
    s.w.h
        .send(
            &caller,
            &[],
            &[refund_stake_ix(&caller.pubkey(), 0, 1, &ben.pubkey())],
        )
        .unwrap();
    assert_eq!(
        s.w.h.token_balance(&ben_token),
        50 * USDC,
        "Ben's own price, sent by anyone"
    );
    assert_eq!(
        pack_split(&s.w, 0).state,
        card_margin::state::SplitState::Refunding
    );
    refused(
        s.w.h.send(
            &caller,
            &[],
            &[refund_stake_ix(&caller.pubkey(), 0, 1, &ben.pubkey())],
        ),
        "AlreadyRefunded",
        "Ben twice",
    );
    refused(
        s.w.h.send(
            &caller,
            &[],
            &[refund_stake_ix(&caller.pubkey(), 0, 0, &ben.pubkey())],
        ),
        "NotTheHolder",
        "Ana's price sent to Ben",
    );
    refused(
        s.w.h.send(
            &caller,
            &[],
            &[refund_stake_ix(&caller.pubkey(), 0, 2, &ben.pubkey())],
        ),
        "AnswerNotHeld",
        "an answer nobody held",
    );
    s.w.h
        .send(
            &caller,
            &[],
            &[refund_stake_ix(&caller.pubkey(), 0, 0, &ana.pubkey())],
        )
        .unwrap();
    assert_eq!(s.w.h.token_balance(&ana_token), 50 * USDC);
    assert_eq!(s.w.h.token_balance(&escrow_address(0)), 0);
}

// ---------------------------------------------------------------- the pack payment

use anchor_spl::associated_token::get_associated_token_address;
use card_margin::state::SplitState;
use solana_sdk::instruction::Instruction;
use solana_sdk::pubkey::Pubkey;

fn try_pay(
    s: &mut Splits,
    signer: &Keypair,
    pack: &Pack,
    memo: &str,
    expiry: i64,
) -> Result<(), String> {
    let message = pack_message(&signer.pubkey(), pack);
    let ixs = s.payment(0, signer, message, memo, expiry);
    s.w.h.send(&s.server, &[], &ixs)
}

#[test]
fn the_server_pays_collector_crypt_for_a_pack_asked_for_by_the_split_and_backs_it_from_kasors_pool()
{
    let mut s = splits();
    s.full(&PRICES);
    s.pay(0).unwrap();
    assert_eq!(s.w.h.token_balance(&s.treasury), 25 * USDC);
    assert_eq!(s.w.h.token_balance(&escrow_address(0)), 0);
    assert_eq!(
        s.w.h.token_balance(&reserve_address(0)),
        25 * USDC,
        "every paid pot is backed"
    );
    assert_eq!(s.w.h.token_balance(&reimburse_pool()), 475 * USDC);
    let split = pack_split(&s.w, 0);
    assert_eq!(split.state, SplitState::Paid);
    assert_eq!(&split.memo[..], MEMO.as_bytes());
    assert_eq!(split.decide_deadline, NOW + 86_400);
    assert_eq!(split_config(&s.w).in_flight, 25 * USDC);
    refused(s.pay(0), "SplitNotFull", "paying twice");
}

#[test]
fn a_payment_is_refused_unless_collector_crypt_signed_a_pack_asked_for_by_this_split_at_its_pot() {
    let mut s = splits();
    s.full(&PRICES);
    let cc = s.cc.insecure_clone();
    let genuine = s.pack_for(0);
    let mallory = Keypair::new();
    refused(
        try_pay(&mut s, &mallory, &genuine, MEMO, NOW + 600),
        "NotCcSigned",
        "a message Mallory signed",
    );
    let for_mallory = Pack {
        requester: mallory.pubkey(),
        ..s.pack_for(0)
    };
    refused(
        try_pay(&mut s, &cc, &for_mallory, MEMO, NOW + 600),
        "PackNotForSplit",
        "a pack asked for by another wallet",
    );
    let cheaper = Pack {
        amount: 24 * USDC,
        ..s.pack_for(0)
    };
    refused(
        try_pay(&mut s, &cc, &cheaper, MEMO, NOW + 600),
        "PackAmountMismatch",
        "a pack priced below the pot",
    );
    let elsewhere = Pubkey::new_unique();
    set_token_account(
        &mut s.w.h.svm,
        &elsewhere,
        &pk(USDC_MINT),
        &Pubkey::new_unique(),
        0,
    );
    let other_treasury = Pack {
        destination: elsewhere,
        ..s.pack_for(0)
    };
    refused(
        try_pay(&mut s, &cc, &other_treasury, MEMO, NOW + 600),
        "PackWrongTreasury",
        "another treasury",
    );
    let other_memo = "cc-00000000-0000-0000-0000-000000000000:open";
    refused(
        try_pay(&mut s, &cc, &genuine, other_memo, NOW + 600),
        "MemoMismatch",
        "the transaction's memo is another pack's",
    );
    refused(
        try_pay(&mut s, &cc, &genuine, MEMO, NOW),
        "ReservationExpired",
        "an expired reservation",
    );

    let mut ixs = s.payment(
        0,
        &cc,
        pack_message(&cc.pubkey(), &genuine),
        MEMO,
        NOW + 600,
    );
    let extra: Instruction = solana_sdk::system_instruction::transfer(
        &s.server.pubkey(),
        &Pubkey::new_unique(),
        1_000_000,
    );
    ixs.insert(1, extra);
    refused(
        s.w.h.send(&s.server, &[], &ixs),
        "UnexpectedInstruction",
        "an instruction a payment may not hold",
    );

    assert_eq!(
        s.w.h.token_balance(&escrow_address(0)),
        25 * USDC,
        "no refusal moved the pot"
    );
    assert_eq!(s.w.h.token_balance(&s.treasury), 0);
}

#[test]
fn a_payment_is_refused_before_the_split_is_full_after_its_buy_window_above_the_cap_or_by_a_rotated_server(
) {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    s.open(&ana, &PRICES, 0).unwrap();
    refused(s.pay(0), "SplitNotFull", "an answer still empty");

    let mut s = splits();
    s.full(&PRICES);
    s.w.h.set_time(NOW + 601);
    let cc = s.cc.insecure_clone();
    let genuine = s.pack_for(0);
    refused(
        try_pay(&mut s, &cc, &genuine, MEMO, NOW + 1_200),
        "BuyClosed",
        "after the buy window",
    );

    let mut s = splits();
    s.full(&PRICES);
    let mut low_cap = settings_with(&s.server.pubkey(), &s.cc.pubkey(), &s.treasury);
    low_cap.in_flight_cap = 20 * USDC;
    s.w.h
        .send(
            &s.w.admin,
            &[],
            &[set_split_config_ix(&s.w.admin.pubkey(), low_cap, false)],
        )
        .unwrap();
    refused(s.pay(0), "InFlightCapReached", "a $25 pot above a $20 cap");

    let mut s = splits();
    s.full(&PRICES);
    let rotated = settings_with(&Pubkey::new_unique(), &s.cc.pubkey(), &s.treasury);
    s.w.h
        .send(
            &s.w.admin,
            &[],
            &[set_split_config_ix(&s.w.admin.pubkey(), rotated, false)],
        )
        .unwrap();
    refused(s.pay(0), "NotSplitServer", "a server key rotated away");
}

// ---------------------------------------------------------------- the Card

fn paid(terms: card_margin::state::SplitTerms) -> (Splits, Vec<Keypair>) {
    let mut s = splits();
    let players = s.full_with(terms, &PRICES);
    s.pay(0).unwrap();
    // the Card Collector Crypt delivers lands with the split
    s.w.h.place_card(&split_address(0));
    (s, players)
}

#[test]
fn the_server_confirms_the_card_and_its_answer_and_the_card_goes_to_that_answers_holder() {
    let (mut s, players) = paid(attested_terms());
    let ben = &players[1];
    let ix = confirm_delivery_ix(&s.server.pubkey(), 0, &ben.pubkey(), 1, None, 0);
    s.w.h.send(&s.server, &[], &[ix]).unwrap();
    assert_eq!(s.w.h.card_owner(), ben.pubkey(), "the Card is Ben's");
    assert_eq!(
        s.w.h.token_balance(&reimburse_pool()),
        500 * USDC,
        "the backing went back to Kasor's pool"
    );
    assert_eq!(split_config(&s.w).in_flight, 0);
    let split = pack_split(&s.w, 0);
    assert_eq!(split.state, SplitState::Done);
    assert_eq!(split.card, pk(CARD));
    assert_eq!(split.true_answer, 1);

    let ana = players[0].pubkey();
    let rent_before = s.w.h.svm.get_account(&ana).unwrap().lamports;
    s.w.h
        .send(
            &s.server,
            &[],
            &[close_split_ix(&s.server.pubkey(), 0, &ana)],
        )
        .unwrap();
    assert!(closed(&s.w, &split_address(0)), "the split is closed");
    assert!(closed(&s.w, &escrow_address(0)));
    assert!(closed(&s.w, &reserve_address(0)));
    assert!(
        s.w.h.svm.get_account(&ana).unwrap().lamports > rent_before,
        "the rent went back to Ana"
    );
}

#[test]
fn a_value_answer_must_agree_with_collector_crypts_signed_quote() {
    let (mut s, players) = paid(tier_terms());
    let (ben, carla) = (players[1].pubkey(), players[2].pubkey());
    let server = s.server.pubkey();
    // insured $42 at an 85% buyback is a $35.70 Quote: Uncommon ($30 to $55)
    let (quote, ed) = split_quote(&s.w, 0, 35_700_000);
    refused(
        s.w.h.send(
            &s.server,
            &[],
            &[
                ed.clone(),
                confirm_delivery_ix(&server, 0, &carla, 2, Some(quote.clone()), 0),
            ],
        ),
        "AnswerOutOfRange",
        "Rare named for an Uncommon Card",
    );
    refused(
        s.w.h.send(
            &s.server,
            &[],
            &[confirm_delivery_ix(&server, 0, &ben, 1, None, 0)],
        ),
        "QuoteRequired",
        "a value answer with no Quote",
    );
    s.w.h
        .send(
            &s.server,
            &[],
            &[ed, confirm_delivery_ix(&server, 0, &ben, 1, Some(quote), 0)],
        )
        .unwrap();
    assert_eq!(s.w.h.card_owner(), ben);
}

#[test]
fn the_bound_itself_belongs_to_the_higher_answer() {
    let (s, _) = paid(tier_terms());
    let split = pack_split(&s.w, 0);
    // $30 insured is $25.50 at 85%
    assert!(card_margin::instructions::split_delivery::price_in_answer(
        &split, 1, 25_500_000
    ));
    assert!(!card_margin::instructions::split_delivery::price_in_answer(
        &split, 0, 25_500_000
    ));
    assert!(card_margin::instructions::split_delivery::price_in_answer(
        &split, 0, 25_499_999
    ));
    assert!(
        card_margin::instructions::split_delivery::price_in_answer(&split, 3, 425_000_000),
        "Epic has no top"
    );
}

#[test]
fn a_confirmation_is_refused_for_another_holder_a_card_the_split_does_not_hold_or_after_the_deadline(
) {
    let (mut s, players) = paid(attested_terms());
    let (ana, ben) = (players[0].pubkey(), players[1].pubkey());
    let server = s.server.pubkey();
    refused(
        s.w.h.send(
            &s.server,
            &[],
            &[confirm_delivery_ix(&server, 0, &ana, 1, None, 0)],
        ),
        "NotTheHolder",
        "Ben's answer sent to Ana",
    );
    let stranger_server = Keypair::new();
    s.w.h.fund(&stranger_server.pubkey(), 1_000_000_000);
    refused(
        s.w.h.send(
            &stranger_server,
            &[],
            &[confirm_delivery_ix(
                &stranger_server.pubkey(),
                0,
                &ben,
                1,
                None,
                0,
            )],
        ),
        "NotSplitServer",
        "another key",
    );
    s.w.h.place_card(&ben);
    refused(
        s.w.h.send(
            &s.server,
            &[],
            &[confirm_delivery_ix(&server, 0, &ben, 1, None, 0)],
        ),
        "CardNotHeldBySplit",
        "a Card someone else holds",
    );
    s.w.h.place_card(&split_address(0));
    s.w.h.set_time(NOW + 86_401);
    refused(
        s.w.h.send(
            &s.server,
            &[],
            &[confirm_delivery_ix(&server, 0, &ben, 1, None, 0)],
        ),
        "DecideClosed",
        "after the deadline",
    );

    let mut s = splits();
    s.full(&PRICES);
    s.w.h.place_card(&split_address(0));
    refused(
        s.w.h.send(
            &s.server,
            &[],
            &[confirm_delivery_ix(&s.server.pubkey(), 0, &ben, 1, None, 0)],
        ),
        "SplitNotPaid",
        "before the pack is paid for",
    );
}

#[test]
fn with_no_card_by_the_deadline_every_stake_comes_back_from_the_reserve_and_a_late_card_goes_to_the_treasury(
) {
    let mut s = splits();
    let players = s.full(&PRICES);
    s.pay(0).unwrap();
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    let (ana, ben) = (players[0].pubkey(), players[1].pubkey());
    let reimburse = |answer: usize, holder: &Pubkey| {
        reimburse_stake_ix(&caller.pubkey(), 0, answer as u8, holder, &ana)
    };
    refused(
        s.w.h.send(&caller, &[], &[reimburse(1, &ben)]),
        "ReimburseNotOpen",
        "before the deadline",
    );
    s.w.h.set_time(NOW + 86_401);
    // a stray dollar someone sent the reserve must not block the last payout
    s.w.h.set_token_amount(&reserve_address(0), 26 * USDC);
    for (answer, p) in players.iter().enumerate() {
        let token = get_associated_token_address(&p.pubkey(), &pk(USDC_MINT));
        let before = s.w.h.token_balance(&token);
        s.w.h
            .send(&caller, &[], &[reimburse(answer, &p.pubkey())])
            .unwrap();
        assert_eq!(
            s.w.h.token_balance(&token),
            before + PRICES[answer],
            "answer {answer} paid back in full"
        );
        if answer == 0 {
            assert_eq!(
                split_config(&s.w).in_flight,
                25 * USDC,
                "still in flight while stakes are owed"
            );
            assert_eq!(pack_split(&s.w, 0).state, SplitState::Paid);
            refused(
                s.w.h.send(&caller, &[], &[reimburse(0, &ana)]),
                "AlreadyRefunded",
                "Ana twice",
            );
        }
    }
    assert_eq!(
        split_config(&s.w).in_flight,
        0,
        "out of flight after the last stake"
    );
    assert_eq!(
        s.w.h.token_balance(&reimburse_pool()),
        476 * USDC,
        "the stray dollar went to Kasor's pool"
    );
    assert_eq!(pack_split(&s.w, 0).state, SplitState::Reimbursed);
    assert!(
        closed(&s.w, &escrow_address(0)) && closed(&s.w, &reserve_address(0)),
        "their rent went to Ana"
    );
    refused(
        s.w.h
            .send(&caller, &[], &[close_split_ix(&caller.pubkey(), 0, &ana)]),
        "AccountNotInitialized",
        "the split stays as the receipt; its escrow and reserve are already closed",
    );
    s.w.h.place_card(&split_address(0));
    refused(
        s.w.h.send(
            &s.server,
            &[],
            &[confirm_delivery_ix(&s.server.pubkey(), 0, &ben, 1, None, 0)],
        ),
        "AccountNotInitialized",
        "a late Card cannot be awarded after a reimbursement: the reserve it would use is closed",
    );
    let treasury = s.w.treasury.pubkey();
    s.w.h
        .send(
            &caller,
            &[],
            &[release_late_card_ix(&caller.pubkey(), 0, &treasury)],
        )
        .unwrap();
    assert_eq!(s.w.h.card_owner(), treasury, "the late Card is Kasor's");
    // a stray Card released first does not block the pack's own
    s.w.h.place_card(&split_address(0));
    s.w.h
        .send(
            &caller,
            &[],
            &[release_late_card_ix(&caller.pubkey(), 0, &treasury)],
        )
        .unwrap();
    assert_eq!(s.w.h.card_owner(), treasury);
}

/// Ticket 116: a pack can hand out a legacy Token Metadata NFT (mainnet `pokemon_25`, `_50`, `_500`, `_1000`). The split
/// moves only a Core asset (ADR 0006), so a legacy pull lands in the split's token account and is never confirmed: the
/// program refuses it as not a Core asset, the Players are reimbursed from Kasor's pool when the decide window closes, and
/// the Card stays with the split, as a pNFT pull does. The server's runner raises `split-card-not-core` for it.
#[test]
fn a_legacy_pull_is_never_confirmed() {
    let (mut s, players) = paid(attested_terms());
    let ben = players[1].pubkey();
    let (mint, _, _) = place_legacy_card(&mut s.w.h);
    let split = split_address(0);
    set_token_account(&mut s.w.h.svm, &ata(&split, &mint), &mint, &split, 1);
    let server = s.server.pubkey();
    let mut ix = confirm_delivery_ix(&server, 0, &ben, 1, None, 0);
    let at = ix
        .accounts
        .iter()
        .position(|m| m.pubkey == pk(CARD))
        .unwrap();
    ix.accounts[at].pubkey = mint;
    refused(
        s.w.h.send(&s.server, &[], &[ix]),
        "NotACoreAsset",
        "the legacy Card's mint as the delivered Card",
    );
    assert_eq!(
        pack_split(&s.w, 0).state,
        card_margin::state::SplitState::Paid
    );
    assert_eq!(
        s.w.h.token_balance(&ata(&split, &mint)),
        1,
        "the Card stays with the split"
    );
}
