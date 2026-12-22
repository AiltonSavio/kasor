//! A Pack Battle on the funded room's VM: the same $25 Pack twice, and both Cards to the higher signed value. Each
//! case is a row or a rule of ADR 0030. Amounts in `ledger` are cents: Ana, Ben, the pool, the Vault.
mod world;

use kasor_rooms::SignedPrice;
use world::{battle::*, *};

/// Both slots' Core Cards, each at its slot.
fn cards(world: &mut World, name: &str) -> [Pubkey; 2] {
    [0, 1].map(|index| world.card_owned_by(&slot_address(name, index)))
}

/// Everything a player could be paid is out, in a transaction each.
fn pay_seat(world: &mut World, name: &str, seat: u8) {
    world.pay_owed(name, seat).expect("what the seat is owed");
}

#[test]
fn a_battle_locks_two_equal_entries_and_starts_with_its_second_payment() {
    let mut world = World::battles();
    world.open_battle("duel", packs()[0]).expect("open");
    assert_eq!(world.ledger(), (7_500, 10_000, 30_000, 0));
    world.join_battle("duel").expect("join");
    let room = world.room("duel");
    assert_eq!(
        (room.mode, room.state, room.entry, room.packs[0]),
        (Mode::Battle, RoomState::Locked, 25 * USDC, room.packs[1])
    );
    assert_eq!(world.ledger(), (7_500, 7_500, 25_000, 0));
    assert_eq!(world.pool().reserved, 50 * USDC);

    // the second slot may be the first one paid
    world.pay_battle("duel", 1).expect("pay 1");
    let room = world.room("duel");
    assert_eq!(room.state, RoomState::Locked);
    assert_eq!(room.slots.map(|slot| slot.limit), [0, 0]);
    world.at(NOW + ORDER_SECS);
    world.pay_battle("duel", 0).expect("pay 0 at the cutoff");
    let room = world.room("duel");
    assert_eq!(room.state, RoomState::Battle);
    assert_eq!(room.slots.map(|slot| slot.limit), [LIMIT + ORDER_SECS; 2]);
    assert_eq!(world.ledger(), (7_500, 7_500, 25_000, 5_000));
}

#[test]
fn the_higher_value_wins_both_cards_whoever_sends_them() {
    for (values, winner_is_ana) in [([31, 22], true), ([22, 31], false)] {
        let mut world = World::battles();
        world.fought("duel");
        let cards = cards(&mut world, "duel");
        let (ana, ben) = (world.ana.pubkey(), world.ben.pubkey());
        let (winner, loser) = if winner_is_ana {
            (ana, ben)
        } else {
            (ben, ana)
        };
        let (server, stranger) = (
            world.server.insecure_clone(),
            world.stranger.insecure_clone(),
        );

        world
            .value("duel", 0, &cards[0], values[0] * USDC)
            .expect("value 0");
        for index in [0, 1] {
            refused(
                world.deliver_to("duel", index, &cards[usize::from(index)], &server, &winner),
                "NotDecided",
            );
        }
        world
            .value("duel", 1, &cards[1], values[1] * USDC)
            .expect("value 1");

        for index in [0, 1] {
            let card = &cards[usize::from(index)];
            refused(
                world.deliver_to("duel", index, card, &server, &loser),
                "WrongRecipient",
            );
            world
                .deliver_to("duel", index, card, &stranger, &winner)
                .expect("a stranger sends it");
            assert_eq!(world.card_owner(card), winner);
            refused(
                world.deliver_to("duel", index, card, &stranger, &winner),
                "CardNotInSlot",
            );
        }
        assert_eq!(world.ledger(), (7_500, 7_500, 30_000, 5_000));
        world.settled("duel");
    }
}

#[test]
fn one_base_unit_decides_and_equal_values_leave_each_seat_its_own() {
    for (values, owners) in [
        ([22 * USDC, 22 * USDC], [0, 1]),
        ([22 * USDC + 1, 22 * USDC], [0, 0]),
        ([22 * USDC, 22 * USDC + 1], [1, 1]),
    ] {
        let mut world = World::battles();
        world.fought("duel");
        let cards = cards(&mut world, "duel");
        let seats = [world.ana.pubkey(), world.ben.pubkey()];
        let stranger = world.stranger.insecure_clone();
        for index in [0u8, 1] {
            let at = usize::from(index);
            world
                .value("duel", index, &cards[at], values[at])
                .expect("a value");
        }
        for index in [0u8, 1] {
            let at = usize::from(index);
            world
                .deliver_to("duel", index, &cards[at], &stranger, &seats[owners[at]])
                .expect("deliver");
        }
        assert_eq!(world.ledger(), (7_500, 7_500, 30_000, 5_000));
        world.settled("duel");
    }
}

#[test]
fn a_card_that_went_elsewhere_still_counts_and_its_winner_is_paid_its_price() {
    // Ben's Pack gave a Card that another wallet holds. Worth more, Ben wins Ana's; worth less, Ana keeps hers.
    for (hidden, after) in [(200, (7_500, 10_000)), (10, (10_000, 7_500))] {
        let mut world = World::battles();
        world.fought("duel");
        let own = world.card_owned_by(&slot_address("duel", 0));
        let other = Pubkey::new_unique();
        let gone = world.card_owned_by(&other);
        world
            .value("duel", 0, &own, 31 * USDC)
            .expect("Ana's value");
        let mut price = world.price("duel", 1, &gone, hidden * USDC);
        price.signed.holder = other;
        world
            .record("duel", 1, &price)
            .expect("signed for whoever holds it");

        let (winner, seat) = if hidden == 200 {
            (world.ben.pubkey(), 1)
        } else {
            (world.ana.pubkey(), 0)
        };
        let stranger = world.stranger.insecure_clone();
        world
            .deliver_to("duel", 0, &own, &stranger, &winner)
            .expect("deliver");
        world.at(LIMIT);
        refused(world.compensate("duel", 1), "LimitNotReached");
        world.at(LIMIT + 1);
        world.compensate("duel", 1).expect("compensate");
        refused(world.pay_owed("duel", 1 - seat), "NothingOwed");
        pay_seat(&mut world, "duel", seat);
        assert_eq!(world.ledger(), (after.0, after.1, 27_500, 5_000));
        world.settled("duel");
    }
}

#[test]
fn a_winner_sent_neither_card_in_time_is_paid_both_prices_and_can_swap_back() {
    for (values, winner_is_ana) in [([31, 22], true), ([22, 31], false)] {
        let mut world = World::battles();
        world.fought("duel");
        let cards = cards(&mut world, "duel");
        for index in [0u8, 1] {
            let at = usize::from(index);
            world
                .value("duel", index, &cards[at], values[at] * USDC)
                .expect("a value");
        }
        let (ana, ben) = (world.ana.insecure_clone(), world.ben.insecure_clone());
        let (winner, loser, seat) = if winner_is_ana {
            (ana, ben, 0)
        } else {
            (ben, ana, 1)
        };
        world.at(LIMIT + 1);
        let server = world.server.insecure_clone();
        refused(
            world.deliver_to("duel", 0, &cards[0], &server, &winner.pubkey()),
            "PastLimit",
        );
        world.compensate("duel", 0).expect("compensate 0");
        world.compensate("duel", 1).expect("compensate 1");
        refused(world.compensate("duel", 1), "SlotNotPaid");
        assert_eq!(world.room("duel").owed[usize::from(seat)], 50 * USDC);
        pay_seat(&mut world, "duel", seat);
        let paid = if winner_is_ana {
            (12_500, 7_500)
        } else {
            (7_500, 12_500)
        };
        assert_eq!(world.ledger(), (paid.0, paid.1, 25_000, 5_000));
        world.settled("duel");

        let planted = world.card_owned_by(&slot_address("duel", 0));
        refused(
            world.swap_back("duel", 0, &planted, &winner),
            "NotTheValuedCard",
        );
        refused(world.swap_back("duel", 0, &cards[0], &loser), "NotThisSeat");
        for index in [0u8, 1] {
            let card = &cards[usize::from(index)];
            world
                .swap_back("duel", index, card, &winner)
                .expect("swap back");
            assert_eq!(world.card_owner(card), winner.pubkey());
        }
        assert_eq!(world.ledger(), (7_500, 7_500, 30_000, 5_000));
    }
}

#[test]
fn a_card_signed_away_reaches_the_treasury_only_if_it_is_the_valued_one() {
    let mut world = World::battles();
    world.fought("duel");
    let cards = cards(&mut world, "duel");
    world
        .value("duel", 0, &cards[0], 31 * USDC)
        .expect("value 0");
    world
        .value("duel", 1, &cards[1], 22 * USDC)
        .expect("value 1");
    world.at(LIMIT + 1);
    world.compensate("duel", 1).expect("compensate");
    let (ana, ben, treasury) = (
        world.ana.insecure_clone(),
        world.ben.insecure_clone(),
        world.treasury,
    );
    refused(
        world.release("duel", 1, &cards[1], &treasury),
        "CardNotKasors",
    );
    refused(world.give_up("duel", 1, &ben), "NotThisSeat");
    world
        .give_up("duel", 1, &ana)
        .expect("the winner signs it away");
    let planted = world.card_owned_by(&slot_address("duel", 1));
    refused(
        world.release("duel", 1, &planted, &treasury),
        "NotTheValuedCard",
    );
    world
        .release("duel", 1, &cards[1], &treasury)
        .expect("release");
    assert_eq!(world.card_owner(&cards[1]), treasury);
}

#[test]
fn before_both_packs_are_paid_for_both_entries_come_back() {
    let mut world = World::battles();
    world.open_battle("left", packs()[0]).expect("open");
    let ana = world.ana.insecure_clone();
    world.leave("left", &ana).expect("Ana leaves");
    assert_eq!(world.ledger(), (10_000, 10_000, 30_000, 0));

    world.open_battle("alone", packs()[0]).expect("open");
    world.at(NOW + JOIN_SECS + 1);
    refused(world.join_battle("alone"), "PastCutoff");
    world.expire("alone").expect("nobody came");
    assert_eq!(world.ledger(), (10_000, 10_000, 30_000, 0));

    for (paid, pool, vault) in [
        (None, 30_000, 0),
        (Some(0u8), 27_500, 2_500),
        (Some(1), 27_500, 2_500),
    ] {
        let mut world = World::battles();
        world.met("duel");
        if let Some(index) = paid {
            world.pay_battle("duel", index).expect("one Pack");
        }
        world.at(NOW + ORDER_SECS);
        refused(world.unwind("duel"), "CutoffNotReached");
        world.at(NOW + ORDER_SECS + 1);
        refused(
            world.pay_battle("duel", 1 - paid.unwrap_or(0)),
            "PastCutoff",
        );
        world.unwind("duel").expect("unwind");
        pay_seat(&mut world, "duel", 0);
        pay_seat(&mut world, "duel", 1);
        assert_eq!(world.ledger(), (10_000, 10_000, pool, vault));
        world.settled("duel");

        let Some(index) = paid else { continue };
        // an unwound Battle has no winner and takes no value: the paid Pack's Card is Kasor's
        let card = world.card_owned_by(&slot_address("duel", index));
        refused(
            world.value("duel", index, &card, 31 * USDC),
            "RoomNotInBattle",
        );
        world.at(LIMIT + 1);
        let server = world.server.insecure_clone();
        let (ana, treasury) = (world.ana.pubkey(), world.treasury);
        refused(
            world.deliver_to("duel", index, &card, &server, &ana),
            "RoomNotInBattle",
        );
        refused(world.compensate("duel", index), "RoomNotInBattle");
        world
            .release("duel", index, &card, &treasury)
            .expect("release");
        assert_eq!(world.card_owner(&card), treasury);
    }
}

#[test]
fn a_missing_value_means_no_battle_and_each_seat_has_its_own_slot() {
    for with_value in [None, Some(0u8), Some(1)] {
        let mut world = World::battles();
        world.fought("duel");
        let cards = cards(&mut world, "duel");
        let seats = [world.ana.pubkey(), world.ben.pubkey()];
        let (server, stranger) = (
            world.server.insecure_clone(),
            world.stranger.insecure_clone(),
        );
        if let Some(index) = with_value {
            world
                .value("duel", index, &cards[usize::from(index)], 31 * USDC)
                .expect("one value");
        }
        world.at(VALUE_CUTOFF);
        refused(
            world.deliver_to("duel", 0, &cards[0], &server, &seats[0]),
            "NotDecided",
        );
        world.at(VALUE_CUTOFF + 1);
        refused(
            world.value("duel", 1 - with_value.unwrap_or(0), &cards[0], 99 * USDC),
            "PastValueCutoff",
        );
        world.at(LIMIT);
        for index in [0u8, 1] {
            let at = usize::from(index);
            if with_value == Some(index) {
                world
                    .deliver_to("duel", index, &cards[at], &stranger, &seats[at])
                    .expect("a valued Card is anyone's to send");
            } else {
                refused(
                    world.deliver_to("duel", index, &cards[at], &stranger, &seats[at]),
                    "NotServerOrAssignee",
                );
                world
                    .deliver_to("duel", index, &cards[at], &server, &seats[at])
                    .expect("deliver");
            }
        }
        assert_eq!(world.ledger(), (7_500, 7_500, 30_000, 5_000));
        world.settled("duel");
    }
}

#[test]
fn a_value_in_the_last_second_decides_with_an_hour_left_to_hand_over() {
    let mut world = World::battles();
    world.fought("duel");
    let cards = cards(&mut world, "duel");
    world
        .value("duel", 0, &cards[0], 31 * USDC)
        .expect("value 0");
    world.at(VALUE_CUTOFF);
    world
        .value("duel", 1, &cards[1], 32 * USDC)
        .expect("value 1");
    world.at(LIMIT);
    let (stranger, ben) = (world.stranger.insecure_clone(), world.ben.pubkey());
    world
        .deliver_to("duel", 0, &cards[0], &stranger, &ben)
        .expect("deliver 0");
    world
        .deliver_to("duel", 1, &cards[1], &stranger, &ben)
        .expect("deliver 1");
    world.settled("duel");
}

#[test]
fn a_pack_that_never_opens_pays_its_own_seat_its_price() {
    let mut world = World::battles();
    world.fought("duel");
    let own = world.card_owned_by(&slot_address("duel", 0));
    world
        .value("duel", 0, &own, 31 * USDC)
        .expect("Ana's value");
    refused(world.compensate("duel", 1), "NotDecided");
    world.at(LIMIT);
    let ana = world.ana.insecure_clone();
    world
        .deliver_to("duel", 0, &own, &ana, &ana.pubkey())
        .expect("hers");
    world.at(LIMIT + 1);
    world.compensate("duel", 1).expect("compensate");
    pay_seat(&mut world, "duel", 1);
    assert_eq!(world.ledger(), (7_500, 10_000, 27_500, 5_000));
    world.settled("duel");

    let mut world = World::battles();
    world.fought("duel");
    world.at(LIMIT + 1);
    for index in [0, 1] {
        world.compensate("duel", index).expect("compensate");
        pay_seat(&mut world, "duel", index);
    }
    assert_eq!(world.ledger(), (10_000, 10_000, 25_000, 5_000));
    world.settled("duel");
}

#[test]
fn a_value_is_written_once_and_an_expired_price_still_counts() {
    let mut world = World::battles();
    world.fought("duel");
    let card = world.card_owned_by(&slot_address("duel", 0));
    let price = world.price("duel", 0, &card, 31 * USDC);
    world.at(price.signed.expires_at + 600);
    world.record("duel", 0, &price).expect("a saved price");
    let room = world.room("duel");
    assert_eq!(room.values, [31 * USDC, 0]);
    assert_eq!(
        (room.slots[0].card, room.slots[0].state),
        (card, SlotState::Paid)
    );
    assert_eq!(world.ledger(), (7_500, 7_500, 25_000, 5_000));

    refused(world.record("duel", 0, &price), "ValueAlreadyWritten");
    refused(
        world.value("duel", 0, &card, 99 * USDC),
        "ValueAlreadyWritten",
    );
    assert_eq!(world.room("duel").values, [31 * USDC, 0]);
}

#[test]
fn only_the_vaults_price_for_this_slots_pack_is_a_value() {
    let mut world = World::battles();
    world.fought("duel");
    let card = world.card_owned_by(&slot_address("duel", 0));
    let good = world.price("duel", 0, &card, 31 * USDC);
    let (vault, stranger) = (
        world.price_signer.insecure_clone(),
        world.stranger.insecure_clone(),
    );
    let mint = pk(USDC_MINT);
    let unsigned = "PriceNotSignedByVault";

    // the other slot's Pack, a Pack of another room, and a memo that is not a price's
    refused(world.record("duel", 1, &good), unsigned);
    for memo in [
        format!("{}:buyback", &MEMOS[1][..39]),
        BATTLE_MEMOS[0].to_string(),
        BATTLE_MEMOS[0][..39].to_string(),
    ] {
        let foreign = Price {
            memo,
            ..good.clone()
        };
        refused(world.record("duel", 0, &foreign), unsigned);
    }

    // someone else's signature, and another USDC
    let record = world.record_ix("duel", 0, good.signed, 0);
    for proof in [
        world.proof(&stranger, &good, &mint),
        world.proof(&vault, &good, &Pubkey::new_unique()),
    ] {
        refused(
            world.send_all(&stranger, &[], &[proof, record.clone()]),
            unsigned,
        );
    }

    // any field changed after signing
    let other = Pubkey::new_unique();
    let signed = good.signed;
    for changed in [
        SignedPrice {
            card: other,
            ..signed
        },
        SignedPrice {
            holder: other,
            ..signed
        },
        SignedPrice {
            destination: other,
            ..signed
        },
        SignedPrice {
            price: signed.price + 1,
            ..signed
        },
        SignedPrice {
            expires_at: signed.expires_at + 1,
            ..signed
        },
        SignedPrice {
            quote_id: signed.quote_id + 1,
            ..signed
        },
    ] {
        let proof = world.proof(&vault, &good, &mint);
        let ix = world.record_ix("duel", 0, changed, 0);
        refused(world.send_all(&stranger, &[], &[proof, ix]), unsigned);
    }

    // no proof where the instruction says it is
    let proof = world.proof(&vault, &good, &mint);
    for at in [1, 9] {
        let ix = world.record_ix("duel", 0, good.signed, at);
        refused(
            world.send_all(&stranger, &[], &[proof.clone(), ix]),
            unsigned,
        );
    }

    // a policy the Vault's program owns, at another address
    let copy = Pubkey::new_unique();
    world.set_policy(copy);
    let mut ix = record.clone();
    ix.accounts[1].pubkey = copy;
    refused(
        world.send_all(&stranger, &[], &[proof.clone(), ix]),
        "NotTheVaultsPolicy",
    );

    refused(world.value("duel", 0, &card, 0), "NoValue");
    let third = world.record_ix("duel", 2, good.signed, 0);
    refused(
        world.send_all(&stranger, &[], &[proof.clone(), third]),
        "NoSuchSlot",
    );
    assert_eq!(world.room("duel").values, [0, 0]);
    world
        .send_all(&stranger, &[], &[proof, record])
        .expect("the price as signed");
}

#[test]
fn a_strangers_card_sent_to_a_slot_never_stands_in_for_the_pull() {
    let mut world = World::battles();
    world.fought("duel");
    let cards = cards(&mut world, "duel");
    world
        .value("duel", 0, &cards[0], 31 * USDC)
        .expect("value 0");
    world
        .value("duel", 1, &cards[1], 22 * USDC)
        .expect("value 1");
    let planted = world.card_owned_by(&slot_address("duel", 1));
    let (server, ana) = (world.server.insecure_clone(), world.ana.pubkey());
    refused(
        world.deliver_to("duel", 1, &planted, &server, &ana),
        "NotTheValuedCard",
    );
    // nor the other slot's Card
    refused(
        world.deliver_to("duel", 1, &cards[0], &server, &ana),
        "CardNotInSlot",
    );
    world
        .deliver_to("duel", 1, &cards[1], &server, &ana)
        .expect("the pull");
}

#[test]
fn a_stuck_second_handover_leaves_the_winner_fixed_and_only_that_slot_open() {
    let mut world = World::battles();
    world.fought("duel");
    let cards = cards(&mut world, "duel");
    world
        .value("duel", 0, &cards[0], 31 * USDC)
        .expect("value 0");
    world
        .value("duel", 1, &cards[1], 22 * USDC)
        .expect("value 1");
    let (stranger, ana, ben) = (
        world.stranger.insecure_clone(),
        world.ana.pubkey(),
        world.ben.insecure_clone(),
    );
    world
        .deliver_to("duel", 0, &cards[0], &stranger, &ana)
        .expect("the first");
    world.at(VALUE_CUTOFF + 1);
    refused(
        world.deliver_to("duel", 1, &cards[1], &ben, &ben.pubkey()),
        "WrongRecipient",
    );
    refused(world.unwind("duel"), "RoomNotLocked");
    world.at(LIMIT + 1);
    world.compensate("duel", 1).expect("compensate");
    refused(world.pay_owed("duel", 1), "NothingOwed");
    pay_seat(&mut world, "duel", 0);
    assert_eq!(world.ledger(), (10_000, 7_500, 27_500, 5_000));
    assert_eq!(world.card_owner(&cards[0]), ana);
    world.settled("duel");
}

#[test]
fn a_second_pack_on_other_terms_is_never_paid_for() {
    let mut world = World::battles();
    world.met("duel");
    world.pay_battle("duel", 0).expect("pay 0");
    refused(world.pay("duel", 1), "PackTermsDiffer");
    let room = world.room("duel");
    assert_eq!(
        (room.state, room.slots[1].state),
        (RoomState::Locked, SlotState::Unpaid)
    );
    assert_eq!(world.ledger().3, 2_500);
    world.pay_battle("duel", 1).expect("the same machine's");
}

#[test]
fn a_battle_and_a_mystery_pack_room_are_never_taken_for_each_other() {
    let mut world = World::battles();
    world.open_battle("duel", packs()[0]).expect("open");
    refused(world.join("duel"), "NotForABattle");
    world.join_battle("duel").expect("join");
    refused(world.request_room_assignment("duel"), "NotForABattle");
    world.pay_battle("duel", 0).expect("pay 0");
    world.pay_battle("duel", 1).expect("pay 1");
    refused(world.request_room_assignment("duel"), "NotForABattle");
    refused(world.pay_battle("duel", 0), "RoomNotLocked");
    world.at(NOW + REQUEST_SECS + 1);
    refused(world.unwind("duel"), "RoomNotLocked");

    let mut world = World::new(300 * USDC);
    world.open("friends").expect("open");
    refused(world.join_battle("friends"), "NotABattle");
    world.join("friends").expect("join");
    world.pay("friends", 0).expect("pay 0");
    world.pay("friends", 1).expect("pay 1");
    let card = world.card_owned_by(&slot_address("friends", 0));
    refused(world.value("friends", 0, &card, USDC), "RoomNotInBattle");
}

#[test]
fn a_mystery_pack_rooms_exits_still_need_its_allocation() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    let limit = world.room("friends").slots[0].limit;
    world.at(limit + 1);
    let (ana, stranger) = (world.ana.insecure_clone(), world.stranger.insecure_clone());
    let without = |accounts: Vec<AccountMeta>, data: Vec<u8>| Instruction {
        program_id: kasor_rooms::ID,
        accounts,
        data,
    };
    let compensate = without(
        kasor_rooms::accounts::Compensate {
            room: room_address("friends"),
            allocation: None,
        }
        .to_account_metas(None),
        kasor_rooms::instruction::Compensate { index: 0 }.data(),
    );
    refused(world.send(&stranger, &[], compensate), "NotAssigned");
    world.compensate("friends", 0).expect("with it");
    let give_up = without(
        kasor_rooms::accounts::GiveUp {
            assignee: ana.pubkey(),
            room: room_address("friends"),
            allocation: None,
        }
        .to_account_metas(None),
        kasor_rooms::instruction::GiveUp { index: 0 }.data(),
    );
    refused(world.send(&ana, &[], give_up), "NotAssigned");
}

#[test]
fn a_battle_opens_only_on_a_named_priced_pack_the_pool_allows() {
    let mut world = World::battles();
    let pack = packs()[0];
    for (wrong, reason) in [
        (Pack { price: 0, ..pack }, "EntriesDoNotCoverPacks"),
        (
            Pack {
                code: [0; 32],
                ..pack
            },
            "PackNotNamed",
        ),
        (
            Pack {
                price: 250 * USDC + 1,
                ..pack
            },
            "PackPriceTooHigh",
        ),
    ] {
        refused(world.open_battle("wrong", wrong), reason);
    }
    let mut settings = world.settings();
    settings.paused = true;
    world.set_pool(settings).expect("pause");
    refused(world.open_battle("wrong", pack), "NewRoomsPaused");
    assert_eq!(world.ledger(), (10_000, 10_000, 30_000, 0));
}

#[test]
fn usdc_that_reaches_a_battle_goes_to_the_pool_and_leaves_its_reserve() {
    let mut world = World::battles();
    world.fought("duel");
    world.set_balance(&slot_usdc("duel", 1), 25 * USDC);
    world.sweep_slot("duel", 1).expect("a refund");
    world.set_balance(&vault_address("duel"), 53 * USDC);
    world.sweep_room("duel").expect("the surplus");
    assert_eq!(world.balance(&vault_address("duel")), 50 * USDC);
    assert_eq!(world.ledger().2, 27_800);
}

#[test]
fn a_room_from_before_battles_reads_the_same_byte_for_byte() {
    use anchor_lang::AccountSerialize;
    use base64::{engine::general_purpose::STANDARD, Engine};
    let json: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/mystery-room.json")).expect("json");
    let data = STANDARD
        .decode(json["data"].as_str().expect("data"))
        .expect("base64");
    assert_eq!(data.len(), 926);
    let room = Room::try_deserialize(&mut data.as_slice()).expect("a Room");
    assert_eq!(
        (room.mode, room.state, room.values),
        (Mode::Mystery, RoomState::Requested, [0, 0])
    );
    assert_eq!(room.slots.map(|slot| slot.state), [SlotState::Delivered; 2]);
    assert_eq!(
        room.slots[0].card,
        pk("EZbqvzLJ4K4VEm3fyLp5G7zUBNdMxbTD18kNGaSRVjJp")
    );
    let mut again = Vec::new();
    room.try_serialize(&mut again).expect("bytes");
    assert_eq!(again, data);

    let mut world = World::battles();
    world.met("duel");
    let account = world
        .svm
        .get_account(&room_address("duel"))
        .expect("a room");
    assert_eq!(account.data.len(), 926);
    assert_eq!(
        account.data[926 - 64],
        1,
        "the mode is the first spare byte"
    );
}
