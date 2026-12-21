mod common;

use common::split::*;
use common::*;
use solana_sdk::signature::{Keypair, Signer};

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
    assert_eq!(split.state, kasor::state::SplitState::Full);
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
        kasor::state::SplitState::Cancelled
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
        kasor::state::SplitState::Refunding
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

use anchor_spl::associated_token::get_associated_token_address;
use kasor::state::SplitState;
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
fn a_long_pack_memo_pays_and_keeps_the_open_prefix() {
    let mut s = splits();
    s.full(&PRICES);
    let cc = s.cc.insecure_clone();
    let mut pack = s.pack_for(0);
    pack.memo = format!("{MEMO}:v22564:c{}", "a".repeat(64));
    try_pay(&mut s, &cc, &pack, &pack.memo, NOW + 600).unwrap();
    let split = pack_split(&s.w, 0);
    assert_eq!(split.state, SplitState::Paid);
    assert_eq!(&split.memo[..], MEMO.as_bytes());
}

#[test]
fn a_payment_cannot_change_the_last_byte_of_the_signed_terms() {
    let mut s = splits();
    s.full(&PRICES);
    let cc = s.cc.insecure_clone();
    let mut pack = s.pack_for(0);
    let prefix = format!("{MEMO}:v22564:c{}", "a".repeat(63));
    pack.memo = format!("{prefix}a");
    refused(
        try_pay(&mut s, &cc, &pack, &format!("{prefix}b"), NOW + 600),
        "MemoMismatch",
        "a different terms hash",
    );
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

fn paid(terms: kasor::state::SplitTerms) -> (Splits, Vec<Keypair>) {
    let (mut s, players) = paid_split(terms);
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
    assert!(kasor::instructions::split_delivery::price_in_answer(
        &split, 1, 25_500_000
    ));
    assert!(!kasor::instructions::split_delivery::price_in_answer(
        &split, 0, 25_500_000
    ));
    assert!(kasor::instructions::split_delivery::price_in_answer(
        &split, 0, 25_499_999
    ));
    assert!(
        kasor::instructions::split_delivery::price_in_answer(&split, 3, 425_000_000),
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

#[test]
fn a_legacy_card_named_to_the_core_confirmation_is_refused() {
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
    assert_eq!(pack_split(&s.w, 0).state, kasor::state::SplitState::Paid);
    assert_eq!(
        s.w.h.token_balance(&ata(&split, &mint)),
        1,
        "the Card stays with the split"
    );
}

fn funded_caller(s: &mut Splits) -> Keypair {
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    caller
}

fn close(s: &mut Splits, caller: &Keypair, opener: &Pubkey) -> Result<(), String> {
    let ix = close_split_ix(&caller.pubkey(), 0, opener);
    s.w.h.send(caller, &[], &[ix])
}

fn assert_split_closed(s: &Splits) {
    assert!(closed(&s.w, &split_address(0)), "the split is closed");
    assert!(closed(&s.w, &escrow_address(0)));
    assert!(closed(&s.w, &reserve_address(0)));
}

#[test]
fn a_cancelled_split_closes_with_its_rent_to_its_opener_and_to_nobody_else() {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    let (mallory, _) = stranger(&mut s.w, 0);
    let caller = funded_caller(&mut s);
    s.open(&ana, &PRICES, 0).unwrap();
    s.w.h
        .send(&ana, &[], &[cancel_split_ix(&ana.pubkey(), 0)])
        .unwrap();
    refused(
        close(&mut s, &caller, &mallory.pubkey()),
        "ConstraintHasOne",
        "Mallory named as the opener",
    );
    let rent_before = s.w.h.svm.get_account(&ana.pubkey()).unwrap().lamports;
    close(&mut s, &caller, &ana.pubkey()).unwrap();
    assert_split_closed(&s);
    assert!(
        s.w.h.svm.get_account(&ana.pubkey()).unwrap().lamports > rent_before,
        "the rent went back to Ana"
    );
}

#[test]
fn a_refunding_split_closes_only_once_every_held_answer_is_refunded() {
    let mut s = splits();
    let (ana, ana_token) = stranger(&mut s.w, 50 * USDC);
    let (ben, _) = stranger(&mut s.w, 50 * USDC);
    let caller = funded_caller(&mut s);
    s.open(&ana, &PRICES, 0).unwrap();
    s.join(&ben, 1, PRICES[1]).unwrap();
    s.w.h.set_time(NOW + 1_801);
    let refund = |answer: u8, holder: &Pubkey| refund_stake_ix(&caller.pubkey(), 0, answer, holder);
    s.w.h
        .send(&caller, &[], &[refund(1, &ben.pubkey())])
        .unwrap();
    assert_eq!(pack_split(&s.w, 0).state, SplitState::Refunding);
    refused(
        close(&mut s, &caller, &ana.pubkey()),
        "SplitNotClosable",
        "Ana's stake still in the escrow",
    );
    s.w.h
        .send(&caller, &[], &[refund(0, &ana.pubkey())])
        .unwrap();
    close(&mut s, &caller, &ana.pubkey()).unwrap();
    assert_split_closed(&s);
    assert_eq!(s.w.h.token_balance(&ana_token), 50 * USDC);
}

#[test]
fn only_the_opener_cancels_a_split() {
    let mut s = splits();
    let (ana, _) = stranger(&mut s.w, 50 * USDC);
    let (ben, ben_token) = stranger(&mut s.w, 0);
    s.open(&ana, &PRICES, 0).unwrap();
    refused(
        s.w.h.send(&ben, &[], &[cancel_split_ix(&ben.pubkey(), 0)]),
        "ConstraintHasOne",
        "Ben cancelling Ana's split to take her stake",
    );
    assert_eq!(pack_split(&s.w, 0).state, SplitState::Open);
    assert_eq!(s.w.h.token_balance(&escrow_address(0)), 13 * USDC);
    assert_eq!(s.w.h.token_balance(&ben_token), 0);
}

#[test]
fn a_reimbursement_goes_only_to_the_answers_recorded_holder() {
    let mut s = splits();
    let players = s.full(&PRICES);
    s.pay(0).unwrap();
    let caller = funded_caller(&mut s);
    let (ana, ben) = (players[0].pubkey(), players[1].pubkey());
    s.w.h.set_time(NOW + 86_401);
    let ana_token = get_associated_token_address(&ana, &pk(USDC_MINT));
    let before = s.w.h.token_balance(&ana_token);
    refused(
        s.w.h.send(
            &caller,
            &[],
            &[reimburse_stake_ix(&caller.pubkey(), 0, 1, &ana, &ana)],
        ),
        "NotTheHolder",
        "Ben's stake sent to Ana",
    );
    assert_eq!(s.w.h.token_balance(&ana_token), before);
    s.w.h
        .send(
            &caller,
            &[],
            &[reimburse_stake_ix(&caller.pubkey(), 0, 1, &ben, &ana)],
        )
        .unwrap();
    let ben_token = get_associated_token_address(&ben, &pk(USDC_MINT));
    assert_eq!(
        s.w.h.token_balance(&ben_token),
        50 * USDC,
        "Ben's stake came back to Ben"
    );
}

fn genuine_payment(s: &Splits) -> Vec<Instruction> {
    let message = pack_message(&s.cc.pubkey(), &s.pack_for(0));
    s.payment(0, &s.cc, message, MEMO, NOW + 600)
}

#[test]
fn a_payment_made_from_inside_another_program_is_refused() {
    let mut s = splits();
    s.full(&PRICES);
    let relay = s.w.h.add_cpi_relay();
    let mut ixs = genuine_payment(&s);
    let pay = ixs.pop().unwrap();
    ixs.push(through_relay(&relay, pay));
    refused(
        s.w.h.send(&s.server, &[], &ixs),
        "NotTopLevel",
        "pay_pack called by another program",
    );
    assert_eq!(s.w.h.token_balance(&escrow_address(0)), 25 * USDC);
}

#[test]
fn a_payment_with_an_instruction_after_it_is_refused() {
    let mut s = splits();
    s.full(&PRICES);
    let mut ixs = genuine_payment(&s);
    ixs.push(solana_sdk::system_instruction::transfer(
        &s.server.pubkey(),
        &Pubkey::new_unique(),
        1_000_000,
    ));
    refused(
        s.w.h.send(&s.server, &[], &ixs),
        "UnexpectedInstruction",
        "an instruction after pay_pack",
    );
    assert_eq!(s.w.h.token_balance(&escrow_address(0)), 25 * USDC);
}

const ED25519_AT: usize = 1;
const MEMO_AT: u16 = 2;

#[test]
fn a_payment_whose_ed25519_instruction_names_an_instruction_index_is_refused() {
    for (what, slot) in [("signature", 1usize), ("public key", 3), ("message", 6)] {
        let mut s = splits();
        s.full(&PRICES);
        let message = pack_message(&s.cc.pubkey(), &s.pack_for(0));
        let signature: [u8; 64] = s.cc.sign_message(&message).as_ref().try_into().unwrap();
        let mut ixs = s.payment(0, &s.cc, message.clone(), MEMO, NOW + 600);
        assert_eq!(ixs[ED25519_AT].program_id, pk(ED25519_PROGRAM));
        let mut spec = Ed25519Spec::standard(s.cc.pubkey(), signature, message);
        spec.offsets[slot] = ED25519_AT as u16;
        ixs[ED25519_AT] = spec.instruction();
        refused(
            s.w.h.send(&s.server, &[], &ixs),
            "Ed25519ReferencesAnotherInstruction",
            what,
        );
    }
}

#[test]
fn a_payment_whose_signed_bytes_are_another_instructions_is_refused() {
    let mut s = splits();
    s.full(&PRICES);
    let message = pack_message(&s.cc.pubkey(), &s.pack_for(0));
    let mut ixs = s.payment(0, &s.cc, message.clone(), MEMO, NOW + 600);
    assert_eq!(ixs[MEMO_AT as usize].data, MEMO.as_bytes());
    let memo_signature: [u8; 64] =
        s.cc.sign_message(MEMO.as_bytes())
            .as_ref()
            .try_into()
            .unwrap();
    let mut spec = Ed25519Spec::standard(s.cc.pubkey(), memo_signature, message);
    spec.offsets[4] = 0;
    spec.offsets[5] = MEMO.len() as u16;
    spec.offsets[6] = MEMO_AT;
    ixs[ED25519_AT] = spec.instruction();
    refused(
        s.w.h.send(&s.server, &[], &ixs),
        "Ed25519ReferencesAnotherInstruction",
        "Collector Crypt's signature over the memo, not over the pack message",
    );
}

#[test]
fn a_confirmation_of_a_pot_never_counted_in_flight_is_refused_with_its_own_error() {
    let (mut s, players) = paid(attested_terms());
    set_in_flight(&mut s.w, 0);
    let ix = confirm_delivery_ix(&s.server.pubkey(), 0, &players[1].pubkey(), 1, None, 0);
    refused(
        s.w.h.send(&s.server, &[], &[ix]),
        "InFlightBelowZero",
        "a confirmation that would take in_flight below zero",
    );
}

#[test]
fn a_reimbursement_of_a_pot_never_counted_in_flight_is_refused_with_its_own_error() {
    let mut s = splits();
    let players = s.full(&PRICES);
    s.pay(0).unwrap();
    let caller = funded_caller(&mut s);
    s.w.h.set_time(NOW + 86_401);
    set_in_flight(&mut s.w, 0);
    let ana = players[0].pubkey();
    let reimburse = |answer: usize, holder: &Keypair| {
        reimburse_stake_ix(&caller.pubkey(), 0, answer as u8, &holder.pubkey(), &ana)
    };
    let (last, owed) = players.split_last().unwrap();
    for (answer, p) in owed.iter().enumerate() {
        s.w.h.send(&caller, &[], &[reimburse(answer, p)]).unwrap();
    }
    refused(
        s.w.h.send(&caller, &[], &[reimburse(owed.len(), last)]),
        "InFlightBelowZero",
        "the last reimbursement taking in_flight below zero",
    );
}
#[test]
fn a_pack_message_whose_length_fields_exceed_its_bytes_is_malformed() {
    let huge = [0xff, 0xff, 0x7f];
    let mut many_keys = vec![2, 1, 0];
    many_keys.extend_from_slice(&huge);
    let mut many_accounts = vec![2, 1, 0, 2];
    many_accounts.extend_from_slice(&[1; 32 * 3]);
    many_accounts.extend_from_slice(&[4, 0]);
    many_accounts.extend_from_slice(&huge);
    for (what, message) in [
        ("two million keys", many_keys),
        ("two million accounts", many_accounts),
    ] {
        let mut s = splits();
        s.full(&PRICES);
        let cc = s.cc.insecure_clone();
        let ixs = s.payment(0, &cc, message, MEMO, NOW + 600);
        refused(s.w.h.send(&s.server, &[], &ixs), "PackMalformed", what);
    }
}
