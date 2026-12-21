#[path = "../../kasor/tests/cases/mod.rs"]
mod cases;

use anchor_lang::prelude::Pubkey;
use kasor_rooms::{
    bit_of, pack_of_seat,
    terms::{ANSWER_TIME, MAX_WAIT},
    Pack, Seat, Terms,
};
use serde_json::Value;
use std::str::FromStr;

const NOW: i64 = 1_795_000_000;

fn bytes32(hex: &str) -> [u8; 32] {
    let bytes: Vec<u8> = (0..hex.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&hex[at..at + 2], 16).expect("hex"))
        .collect();
    bytes.try_into().expect("32 bytes")
}

fn code(text: &str) -> [u8; 32] {
    let mut padded = [0; 32];
    padded[..text.len()].copy_from_slice(text.as_bytes());
    padded
}

fn key(v: &Value) -> Pubkey {
    Pubkey::from_str(v.as_str().expect("an address")).expect("an address")
}

fn terms_of(v: &Value) -> Terms {
    let seat = |at: usize| Seat {
        player: key(&v["seats"][at]["player"]),
        mint: key(&v["seats"][at]["mint"]),
    };
    let pack = |at: usize| Pack {
        code: code(v["packs"][at]["code"].as_str().expect("code")),
        price: cases::int(&v["packs"][at], "price"),
    };
    Terms {
        kind: cases::int(v, "kind"),
        rule_version: cases::int(v, "ruleVersion"),
        room: bytes32(v["room"].as_str().expect("room")),
        seats: [seat(0), seat(1)],
        packs: [pack(0), pack(1)],
        entry: cases::int(v, "entry"),
        cutoff: cases::int(v, "cutoff"),
    }
}

fn fixture() -> Terms {
    terms_of(&cases::read("assignment")[0].given["terms"])
}

#[test]
fn the_hash_and_the_bit_rule_give_every_shared_case_its_expected_answer() {
    let all = cases::read("assignment");
    assert!(!all.is_empty());
    for case in all {
        let terms = terms_of(&case.given["terms"]);
        let randomness = bytes32(case.given["randomness"].as_str().expect("randomness"));
        let bit = bit_of(&randomness);
        assert_eq!(
            terms.hash().expect("a hash"),
            bytes32(case.expect["termsHash"].as_str().expect("termsHash")),
            "{}",
            case.name
        );
        assert_eq!(bit, cases::int::<u8>(&case.expect, "bit"), "{}", case.name);
        let packs = [pack_of_seat(bit, 0), pack_of_seat(bit, 1)];
        let expected: Vec<u8> = case.expect["packOfSeat"]
            .as_array()
            .expect("packOfSeat")
            .iter()
            .map(|v| u8::try_from(v.as_u64().expect("a Pack")).expect("0 or 1"))
            .collect();
        assert_eq!(packs.to_vec(), expected, "{}", case.name);
    }
}

#[test]
fn each_bit_hands_out_each_pack_exactly_once() {
    for bit in [0, 1] {
        let mut packs = [pack_of_seat(bit, 0), pack_of_seat(bit, 1)];
        packs.sort_unstable();
        assert_eq!(packs, [0, 1], "bit {bit}");
    }
    assert_eq!([pack_of_seat(0, 0), pack_of_seat(0, 1)], [0, 1]);
    assert_eq!([pack_of_seat(1, 0), pack_of_seat(1, 1)], [1, 0]);
}

#[test]
fn the_fixture_roster_is_allowed() {
    fixture().check(NOW).expect("the fixture roster");
}

fn refused(change: impl FnOnce(&mut Terms), now: i64, reason: &str) {
    let mut terms = fixture();
    change(&mut terms);
    let error = terms.check(now).expect_err(reason);
    assert_eq!(cases::error_name(&error), reason);
}

#[test]
fn a_roster_that_is_not_a_fixture_is_refused() {
    refused(|t| t.kind = 1, NOW, "FundedRoomsNotOpen");
}

#[test]
fn another_rule_version_is_refused() {
    refused(|t| t.rule_version = 2, NOW, "UnknownRuleVersion");
}

#[test]
fn one_player_in_both_seats_is_refused() {
    refused(
        |t| t.seats[1].player = t.seats[0].player,
        NOW,
        "SamePlayerTwice",
    );
}

#[test]
fn a_pack_whose_code_is_not_written_the_one_way_or_the_same_pack_twice_is_refused() {
    refused(|t| t.packs[1].code = [0; 32], NOW, "PackNotNamed");
    refused(|t| t.packs[1].code[20] = b'x', NOW, "PackNotNamed");
    refused(|t| t.packs[1].code[3] = b' ', NOW, "PackNotNamed");
    refused(|t| t.packs[1].code[3] = 0xc3, NOW, "PackNotNamed");
    let mut full = fixture();
    full.packs[1].code = [b'a'; 32];
    full.check(NOW).expect("a code of 32 characters");
    refused(|t| t.packs[1].code = t.packs[0].code, NOW, "SamePackTwice");
}

#[test]
fn entries_that_do_not_pay_for_exactly_the_two_packs_are_refused() {
    refused(|t| t.entry += 1, NOW, "EntriesDoNotCoverPacks");
    refused(|t| t.entry -= 1, NOW, "EntriesDoNotCoverPacks");
    refused(
        |t| {
            t.packs[0].price = 0;
            t.entry = t.packs[1].price / 2;
        },
        NOW,
        "EntriesDoNotCoverPacks",
    );
    refused(
        |t| {
            t.packs[0].price = u64::MAX;
            t.packs[1].price = u64::MAX;
            t.entry = u64::MAX;
        },
        NOW,
        "EntriesDoNotCoverPacks",
    );
}

#[test]
fn a_cutoff_under_a_minute_or_over_an_hour_away_is_refused() {
    let cutoff = fixture().cutoff;
    refused(|_| (), cutoff, "CutoffOutOfBounds");
    refused(|_| (), cutoff - ANSWER_TIME + 1, "CutoffOutOfBounds");
    refused(|_| (), cutoff - MAX_WAIT - 1, "CutoffOutOfBounds");
    fixture()
        .check(cutoff - ANSWER_TIME)
        .expect("a minute ahead");
    fixture().check(cutoff - MAX_WAIT).expect("an hour ahead");
}
