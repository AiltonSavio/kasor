//! A funded Mystery Pack Room on a VM: the rooms program as built, the real Core program and USDC accounts from
//! devnet, `vrf_stub` at the VRF program's address and a test key standing in for the Vault's pack signer. Each case
//! is a row of ADR 0026's tables: who holds what before and after, and which error refuses the other way out.
mod world;

use world::*;

#[test]
fn a_locked_room_holds_75_of_entries_in_its_slots_and_75_of_reserve_in_its_vault() {
    let mut world = World::new(300 * USDC);
    world.open("friends").expect("open");
    assert_eq!(world.ledger(), (6_250, 10_000, 30_000, 0));
    assert_eq!(world.balance(&vault_address("friends")), ENTRY);
    assert_eq!(world.pool().reserved, 0);

    world.join("friends").expect("join");
    let room = world.room("friends");
    assert_eq!(room.state, RoomState::Locked);
    assert_eq!(room.seats[1].player, world.ben.pubkey());
    assert_eq!(room.order_cutoff, NOW + ORDER_SECS);
    assert_eq!(room.request_cutoff, NOW + REQUEST_SECS);
    assert_eq!(room.reserve_left, 75 * USDC);
    assert_eq!(world.pool().reserved, 75 * USDC);
    assert_eq!(world.ledger(), (6_250, 6_250, 22_500, 0));
    assert_eq!(world.balance(&slot_usdc("friends", 0)), 25 * USDC);
    assert_eq!(world.balance(&slot_usdc("friends", 1)), 50 * USDC);
    assert_eq!(world.balance(&vault_address("friends")), 75 * USDC);
}

#[test]
fn both_cards_delivered_leaves_each_player_their_card_and_the_pool_whole_for_either_result() {
    for (randomness, first_assignee_is_ana) in [(EVEN, true), (ODD, false)] {
        let mut world = World::new(300 * USDC);
        world.assigned("friends", randomness);
        let (ana, ben) = (world.ana.pubkey(), world.ben.pubkey());
        let (first, second) = if first_assignee_is_ana {
            (ana, ben)
        } else {
            (ben, ana)
        };
        assert_eq!(world.assignee("friends", 0), first);
        assert_eq!(world.assignee("friends", 1), second);
        let card_a = world.card_owned_by(&slot_address("friends", 0));
        let card_b = world.card_owned_by(&slot_address("friends", 1));

        world.deliver("friends", 0, &card_a).expect("deliver 0");
        assert_eq!(world.ledger(), (6_250, 6_250, 25_000, 7_500));
        world.deliver("friends", 1, &card_b).expect("deliver 1");

        assert_eq!(world.card_owner(&card_a), first);
        assert_eq!(world.card_owner(&card_b), second);
        assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));
        let room = world.room("friends");
        assert_eq!(room.slots[0].state, SlotState::Delivered);
        assert_eq!(room.slots[0].card, card_a);
        assert_eq!(room.slots[1].card, card_b);
        world.settled("friends");
    }
}

#[test]
fn a_250_and_500_room_reserves_750_and_ends_like_any_other_pair() {
    const TOP: [u64; 2] = [250 * USDC, 500 * USDC];
    let mut world = World::priced(750 * USDC, TOP);
    world.assigned("friends", EVEN);
    let (ana, ben) = (world.ana.pubkey(), world.ben.pubkey());
    assert_eq!(world.room("friends").entry, 375 * USDC);
    assert_eq!(world.pool().reserved, 750 * USDC);
    assert_eq!(world.ledger(), (0, 0, 0, 75_000));
    assert_eq!(world.balance(&vault_address("friends")), 750 * USDC);

    let card = world.card_owned_by(&slot_address("friends", 0));
    world.deliver("friends", 0, &card).expect("deliver");
    assert_eq!(world.card_owner(&card), ana);
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    world.compensate("friends", 1).expect("compensate");
    world.pay_owed("friends", 1).expect("pay_owed");

    assert_eq!(world.usdc(&ben), 500 * USDC);
    assert_eq!(world.ledger(), (0, 50_000, 25_000, 75_000));
    world.settled("friends");
}

#[test]
fn a_pool_one_unit_short_of_the_two_prices_refuses_the_second_entry() {
    let mut world = World::priced(750 * USDC - 1, [250 * USDC, 500 * USDC]);
    world.open("friends").expect("open");
    refused(world.join("friends"), "PoolCannotBackRoom");
}

#[test]
fn the_assignee_can_deliver_their_own_card_and_nobody_else_can() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    let card = world.card_owned_by(&slot_address("friends", 1));
    let (ana, ben, stranger) = (
        world.ana.insecure_clone(),
        world.ben.insecure_clone(),
        world.stranger.insecure_clone(),
    );
    refused(
        world.deliver_to("friends", 1, &card, &ana, &ben.pubkey()),
        "NotServerOrAssignee",
    );
    refused(
        world.deliver_to("friends", 1, &card, &stranger, &ben.pubkey()),
        "NotServerOrAssignee",
    );
    world
        .deliver_to("friends", 1, &card, &ben, &ben.pubkey())
        .expect("Ben delivers his own Card");
    assert_eq!(world.card_owner(&card), ben.pubkey());
}

#[test]
fn a_card_goes_only_to_its_slots_assignee_and_only_from_its_own_slot() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    let server = world.server.insecure_clone();
    let (ana, ben) = (world.ana.pubkey(), world.ben.pubkey());
    let card_a = world.card_owned_by(&slot_address("friends", 0));
    let card_b = world.card_owned_by(&slot_address("friends", 1));
    refused(
        world.deliver_to("friends", 0, &card_a, &server, &ben),
        "WrongRecipient",
    );
    refused(
        world.deliver_to("friends", 0, &card_b, &server, &ana),
        "CardNotInSlot",
    );
    let elsewhere = world.card_owned_by(&world.stranger.pubkey());
    refused(
        world.deliver_to("friends", 0, &elsewhere, &server, &ana),
        "CardNotInSlot",
    );
    let other_collection = world.card_owned_by(&slot_address("friends", 0));
    world.patch(&other_collection, |data| {
        data[34..66].copy_from_slice(&[9; 32])
    });
    refused(
        world.deliver_to("friends", 0, &other_collection, &server, &ana),
        "CardNotTheVaults",
    );
    world.deliver("friends", 0, &card_a).expect("deliver");
    let second = world.card_owned_by(&slot_address("friends", 0));
    refused(world.deliver("friends", 0, &second), "SlotNotPaid");
    assert_eq!(world.card_owner(&card_b), slot_address("friends", 1));
}

#[test]
fn no_card_moves_before_the_result_arrives() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    world.pay("friends", 0).expect("pay");
    let card = world.card_owned_by(&slot_address("friends", 0));
    let (server, ana) = (world.server.insecure_clone(), world.ana.pubkey());
    refused(
        world.deliver_to("friends", 0, &card, &server, &ana),
        "NotAssigned",
    );
    world.pay("friends", 1).expect("pay");
    world.request_room_assignment("friends").expect("request");
    refused(
        world.deliver_to("friends", 0, &card, &server, &ana),
        "NotAssigned",
    );
    refused(world.compensate("friends", 0), "NotAssigned");
}

#[test]
fn the_first_seat_leaves_or_is_refunded_when_nobody_joins() {
    let mut world = World::new(300 * USDC);
    world.open("left").expect("open");
    let (ana, ben) = (world.ana.insecure_clone(), world.ben.insecure_clone());
    refused(world.leave("left", &ben), "NotThisSeat");
    world.leave("left", &ana).expect("leave");
    assert_eq!(world.room("left").state, RoomState::Closed);
    assert_eq!(world.ledger(), (10_000, 10_000, 30_000, 0));
    refused(world.join("left"), "RoomNotOpen");
    refused(world.leave("left", &ana), "RoomNotOpen");

    world.open("quiet").expect("open");
    refused(world.expire("quiet"), "CutoffNotReached");
    world.at(NOW + JOIN_SECS);
    refused(world.expire("quiet"), "CutoffNotReached");
    world.at(NOW + JOIN_SECS + 1);
    refused(world.join("quiet"), "PastCutoff");
    world.expire("quiet").expect("expire");
    assert_eq!(world.ledger(), (10_000, 10_000, 30_000, 0));
    refused(world.expire("quiet"), "RoomNotOpen");
    assert_eq!(world.pool().reserved, 0);
}

#[test]
fn an_expired_room_pays_the_first_seat_even_after_they_closed_their_usdc_account() {
    let mut world = World::new(300 * USDC);
    world.open("quiet").expect("open");
    let ana_usdc = usdc_of(&world.ana.pubkey());
    world
        .svm
        .set_account(ana_usdc, Account::default())
        .expect("closed");
    world.at(NOW + JOIN_SECS + 1);
    world.expire("quiet").expect("expire");
    assert_eq!(world.balance(&ana_usdc), ENTRY);
}

#[test]
fn a_seat_is_a_second_wallet_that_the_server_agreed_to() {
    let mut world = World::new(300 * USDC);
    world.open("friends").expect("open");
    let (ana, ben, stranger) = (
        world.ana.insecure_clone(),
        world.ben.insecure_clone(),
        world.stranger.insecure_clone(),
    );
    refused(world.join_by("friends", &ana), "SamePlayerTwice");
    let mut without_server = world.join_ix("friends", &ben.pubkey());
    without_server.accounts[1] = AccountMeta::new(stranger.pubkey(), true);
    refused(
        world.send(&stranger, &[&ben], without_server),
        "NotTheServer",
    );
    let open = world.open_ix("other", &ben.pubkey(), &stranger.pubkey(), packs());
    refused(world.send(&stranger, &[&ben], open), "NotTheServer");
    assert_eq!(world.ledger(), (6_250, 10_000, 30_000, 0));
}

#[test]
fn a_room_opens_only_for_two_different_named_packs_the_entries_pay_exactly() {
    let mut world = World::new(300 * USDC);
    let (ana, server) = (world.ana.insecure_clone(), world.server.insecure_clone());
    let try_open = |world: &mut World, name: &str, packs: [Pack; 2]| {
        let ix = world.open_ix(name, &ana.pubkey(), &server.pubkey(), packs);
        world.send(&server, &[&ana], ix)
    };
    let mut cheap = packs();
    cheap[1].price = 49 * USDC;
    refused(try_open(&mut world, "a", cheap), "EntriesDoNotCoverPacks");
    let mut same = packs();
    same[1].code = same[0].code;
    refused(try_open(&mut world, "b", same), "SamePackTwice");
    let mut unnamed = packs();
    unnamed[0].code = [0; 32];
    refused(try_open(&mut world, "c", unnamed), "PackNotNamed");
    let mut settings = world.settings();
    settings.largest_price = 49 * USDC;
    world.set_pool(settings).expect("set_pool");
    refused(try_open(&mut world, "d", packs()), "PackPriceTooHigh");
    assert_eq!(world.usdc(&ana.pubkey()), 100 * USDC);
}

#[test]
fn a_pause_stops_new_rooms_and_no_exit_and_new_settings_never_reach_an_open_room() {
    let mut world = World::new(300 * USDC);
    world.open("friends").expect("open");
    let mut settings = world.settings();
    settings.paused = true;
    world.set_pool(settings).expect("set_pool");
    refused(
        world.open_by("later", &world.ben.insecure_clone()),
        "NewRoomsPaused",
    );
    settings.parties.server = Pubkey::new_unique();
    settings.parties.vault_signer = Pubkey::new_unique();
    settings.parties.treasury = Pubkey::new_unique();
    world.set_pool(settings).expect("set_pool");

    refused(
        world.open_by("later", &world.ben.insecure_clone()),
        "NotTheServer",
    );
    world
        .join("friends")
        .expect("join, signed by the server the room copied");
    world
        .pay("friends", 0)
        .expect("pay, signed by the Vault key the room copied");
    world.pay("friends", 1).expect("pay");
    world.request_room_assignment("friends").expect("request");
    world.answer("friends", EVEN).expect("the result");
    let card = world.card_owned_by(&slot_address("friends", 0));
    world.deliver("friends", 0, &card).expect("deliver");
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    world.compensate("friends", 1).expect("compensate");
    world.pay_owed("friends", 1).expect("pay_owed");
    world.sweep_slot("friends", 1).expect("sweep_slot");
    world.sweep_room("friends").expect("sweep_room");
    assert_eq!(world.ledger(), (6_250, 11_250, 25_000, 7_500));
    assert_eq!(world.room("friends").parties.treasury, world.treasury);
}

#[test]
fn only_the_pools_admin_changes_its_settings_and_only_the_upgrade_authority_made_it() {
    let mut world = World::new(300 * USDC);
    let stranger = world.stranger.insecure_clone();
    let settings = world.settings();
    let set = Instruction {
        program_id: kasor_rooms::ID,
        accounts: kasor_rooms::accounts::SetPool {
            admin: stranger.pubkey(),
            pool: pool_address(),
        }
        .to_account_metas(None),
        data: kasor_rooms::instruction::SetPool {
            settings,
            admin: stranger.pubkey(),
        }
        .data(),
    };
    refused(world.send(&stranger, &[], set), "NotPoolAdmin");
    let withdraw = |admin: &Pubkey, amount: u64| Instruction {
        program_id: kasor_rooms::ID,
        accounts: kasor_rooms::accounts::WithdrawPool {
            admin: *admin,
            pool: pool_address(),
            pool_usdc: pool_usdc(),
            destination: usdc_of(admin),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: kasor_rooms::instruction::WithdrawPool { amount }.data(),
    };
    refused(
        world.send(&stranger, &[], withdraw(&stranger.pubkey(), USDC)),
        "NotPoolAdmin",
    );
    world.locked("friends");
    let admin = world.admin.insecure_clone();
    world
        .send(&admin, &[], withdraw(&admin.pubkey(), 225 * USDC))
        .expect("the admin takes what no room reserved");
    let error = world
        .send(&admin, &[], withdraw(&admin.pubkey(), 1))
        .expect_err("a room's reserve is not in the pool's account");
    assert!(error.contains("Error: insufficient funds"), "{error}");
    assert_eq!(world.balance(&vault_address("friends")), 75 * USDC);
}

#[test]
fn a_pool_that_cannot_back_a_room_refuses_its_second_entry_and_the_first_leaves_whole() {
    let mut world = World::new(100 * USDC);
    world.locked("one");
    assert_eq!(world.balance(&pool_usdc()), 25 * USDC);

    let (carla, dan) = (Keypair::new(), Keypair::new());
    for wallet in [&carla, &dan] {
        world
            .svm
            .airdrop(&wallet.pubkey(), 1_000_000_000)
            .expect("SOL");
        world.give_usdc(&wallet.pubkey(), 100 * USDC);
    }
    world.open_by("two", &carla).expect("open");
    refused(world.join_by("two", &dan), "PoolCannotBackRoom");
    assert_eq!(world.usdc(&dan.pubkey()), 100 * USDC);
    assert_eq!(world.room("two").state, RoomState::Open);
    world.leave("two", &carla).expect("leave");
    assert_eq!(world.usdc(&carla.pubkey()), 100 * USDC);
    assert_eq!(world.balance(&pool_usdc()), 25 * USDC);
    assert_eq!(world.pool().reserved, 75 * USDC);
}

#[test]
fn two_rooms_lock_against_150_and_each_keeps_its_own_reserve_when_both_fail_completely() {
    let mut world = World::new(150 * USDC);
    let (carla, dan) = (Keypair::new(), Keypair::new());
    for wallet in [&carla, &dan] {
        world
            .svm
            .airdrop(&wallet.pubkey(), 1_000_000_000)
            .expect("SOL");
        world.give_usdc(&wallet.pubkey(), 100 * USDC);
    }
    world.assigned("one", EVEN);
    world.open_by("two", &carla).expect("open");
    world.join_by("two", &dan).expect("join");
    world.pay("two", 0).expect("pay");
    world.pay("two", 1).expect("pay");
    world.request_room_assignment("two").expect("request");
    world.answer("two", ODD).expect("the result");
    assert_eq!(world.balance(&pool_usdc()), 0);
    assert_eq!(world.pool().reserved, 150 * USDC);

    world.at(NOW + SLOT_LIMIT_SECS + 1);
    for name in ["one", "two"] {
        for index in [0, 1] {
            world.compensate(name, index).expect("compensate");
        }
        for seat in [0, 1] {
            world.pay_owed(name, seat).expect("pay_owed");
        }
        world.settled(name);
    }
    assert_eq!(world.ledger(), (8_750, 11_250, 0, 15_000));
    assert_eq!(world.usdc(&carla.pubkey()), 11_250 * 10_000);
    assert_eq!(world.usdc(&dan.pubkey()), 8_750 * 10_000);
    assert_eq!(world.pool().reserved, 0);
}

#[test]
fn a_payment_moves_exactly_the_slots_price_to_the_vault_once_with_the_vaults_own_message() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    let vault_signer = world.vault_signer.insecure_clone();
    let memo = MEMOS[0];

    let forger = Keypair::new();
    let order = world.order("friends", 0);
    refused(
        world.pay_with("friends", 0, &order, &forger, memo),
        "PackNotSignedByVault",
    );
    let other_slot = world.order("friends", 1);
    refused(
        world.pay_with("friends", 0, &other_slot, &vault_signer, MEMOS[1]),
        "PackNotForSlot",
    );
    let mut other_buyer = world.order("friends", 0);
    other_buyer.buyer = world.stranger.pubkey();
    refused(
        world.pay_with("friends", 0, &other_buyer, &vault_signer, memo),
        "PackNotForSlot",
    );
    let mut other_price = world.order("friends", 0);
    other_price.amount = 24 * USDC;
    refused(
        world.pay_with("friends", 0, &other_price, &vault_signer, memo),
        "PackPriceMismatch",
    );
    let mut other_destination = world.order("friends", 0);
    other_destination.destination = usdc_of(&world.stranger.pubkey());
    refused(
        world.pay_with("friends", 0, &other_destination, &vault_signer, memo),
        "PackNotForVault",
    );
    refused(
        world.pay_with("friends", 0, &order, &vault_signer, MEMOS[1]),
        "MemoMismatch",
    );
    let mut short_memo = world.order("friends", 0);
    short_memo.memo = "cc-5f90fd5e-f32d-402e-b013-55a3aa701628:open".to_string();
    refused(
        world.pay_with("friends", 0, &short_memo, &vault_signer, &short_memo.memo),
        "PackMalformed",
    );
    assert_eq!(world.balance(&pk(VAULT_TREASURY)), 0);

    world.pay("friends", 0).expect("pay");
    let room = world.room("friends");
    let slot = &room.slots[0];
    assert_eq!(slot.state, SlotState::Paid);
    assert_eq!(slot.limit, NOW + SLOT_LIMIT_SECS);
    assert_eq!(&slot.memo[..usize::from(slot.memo_len)], memo.as_bytes());
    assert_eq!(world.balance(&pk(VAULT_TREASURY)), 25 * USDC);
    assert_eq!(world.balance(&slot_usdc("friends", 0)), 0);
    refused(world.pay("friends", 0), "SlotAlreadyPaid");
    assert_eq!(world.balance(&pk(VAULT_TREASURY)), 25 * USDC);
}

#[test]
fn a_payment_is_the_servers_alone_at_the_top_level_with_nothing_after_it() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    let (server, stranger, vault_signer) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
        world.vault_signer.insecure_clone(),
    );
    let order = world.order("friends", 0);
    let message = order.message(&vault_signer.pubkey());
    let memo = Instruction {
        program_id: pk(MEMO_PROGRAM),
        accounts: vec![],
        data: order.memo.as_bytes().to_vec(),
    };
    let proof = ed25519_proof(&vault_signer, &message);

    let by_stranger = world.pay_ix("friends", 0, &stranger.pubkey());
    refused(
        world.send_all(&stranger, &[], &[proof.clone(), memo.clone(), by_stranger]),
        "NotTheServer",
    );
    let pay = world.pay_ix("friends", 0, &server.pubkey());
    refused(
        world.send_all(
            &server,
            &[],
            &[proof.clone(), memo.clone(), pay.clone(), memo.clone()],
        ),
        "UnexpectedInstruction",
    );
    refused(
        world.send_all(&server, &[], &[memo.clone(), proof.clone(), pay.clone()]),
        "UnexpectedInstruction",
    );
    refused(
        world.send_all(&server, &[], &[proof.clone(), pay.clone()]),
        "UnexpectedInstruction",
    );
    world
        .send_all(&server, &[], &[proof, memo, pay])
        .expect("the payment without a compute budget");
}

#[test]
fn a_pack_is_never_paid_for_after_the_order_cutoff() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    world.at(NOW + ORDER_SECS);
    world.pay("friends", 0).expect("pay at the cutoff");
    world.at(NOW + ORDER_SECS + 1);
    refused(world.pay("friends", 1), "PastCutoff");
}

#[test]
fn the_result_is_requested_once_and_only_for_two_paid_packs() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    refused(world.request_room_assignment("friends"), "PacksNotPaid");
    world.pay("friends", 0).expect("pay");
    refused(world.request_room_assignment("friends"), "PacksNotPaid");
    world.pay("friends", 1).expect("pay");
    world.request_room_assignment("friends").expect("request");

    let room = world.room("friends");
    let allocation = world.allocation("friends");
    assert_eq!(room.state, RoomState::Requested);
    assert_eq!(allocation.state, State::Requested);
    assert_eq!(allocation.terms.kind, KIND_FUNDED);
    assert_eq!(allocation.terms.room, room.room);
    assert_eq!(allocation.terms.seats, room.seats);
    assert_eq!(allocation.terms.packs, room.packs);
    assert_eq!(allocation.terms.entry, ENTRY);
    assert_eq!(allocation.terms.cutoff, NOW + ASSIGNMENT_SECS);
    assert_eq!(
        allocation.terms_hash,
        allocation.terms.hash().expect("a hash")
    );
    let error = world
        .request_room_assignment("friends")
        .expect_err("a second request");
    assert!(error.contains("already in use"), "{error}");
    refused(world.unwind("friends"), "CutoffNotReached");
}

#[test]
fn a_funded_roster_cannot_be_frozen_by_anyone_ahead_of_its_room() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    let room = world.room("friends");
    let terms = kasor_rooms::Terms {
        kind: KIND_FUNDED,
        rule_version: room.rule_version,
        room: room.room,
        seats: room.seats,
        packs: room.packs,
        entry: room.entry,
        cutoff: NOW + 600,
    };
    let stranger = world.stranger.insecure_clone();
    let freeze = Instruction {
        program_id: kasor_rooms::ID,
        accounts: kasor_rooms::accounts::FreezeRoster {
            payer: stranger.pubkey(),
            allocation: allocation_address("friends"),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: kasor_rooms::instruction::FreezeRoster { terms }.data(),
    };
    refused(world.send(&stranger, &[], freeze), "FundedRoomsNotOpen");
}

#[test]
fn a_pack_that_cannot_be_bought_returns_both_entries_and_keeps_the_paid_pack_for_kasor() {
    // (the paid slot, the pool afterwards, what the Vault received), in whole USDC
    for (paid, pool_after, vault_got) in [(Some(0u8), 275, 25), (Some(1), 250, 50), (None, 300, 0)]
    {
        let mut world = World::new(300 * USDC);
        world.locked("friends");
        if let Some(index) = paid {
            world.pay("friends", index).expect("pay");
        }
        refused(world.unwind("friends"), "CutoffNotReached");
        world.at(NOW + ORDER_SECS);
        refused(world.unwind("friends"), "CutoffNotReached");
        world.at(NOW + ORDER_SECS + 1);
        world.unwind("friends").expect("unwind");
        assert_eq!(world.room("friends").state, RoomState::Unwound);
        assert_eq!(world.room("friends").owed, [ENTRY, ENTRY]);
        refused(world.unwind("friends"), "RoomNotLocked");
        refused(world.request_room_assignment("friends"), "RoomNotLocked");
        if let Some(index) = paid {
            refused(world.pay("friends", 1 - index), "RoomNotLocked");
        }

        world.pay_owed("friends", 1).expect("pay Ben");
        refused(world.pay_owed("friends", 1), "NothingOwed");
        world.pay_owed("friends", 0).expect("pay Ana");
        assert_eq!(
            world.ledger(),
            (10_000, 10_000, pool_after * 100, vault_got * 100)
        );
        world.settled("friends");

        if let Some(index) = paid {
            let card = world.card_owned_by(&slot_address("friends", index));
            let (ana, treasury) = (world.ana.pubkey(), world.treasury);
            refused(
                world.release("friends", index, &card, &ana),
                "WrongRecipient",
            );
            world
                .release("friends", index, &card, &treasury)
                .expect("release");
            assert_eq!(world.card_owner(&card), treasury);
            assert_eq!(
                world.room("friends").slots[usize::from(index)].state,
                SlotState::Released
            );
            let unpaid = world.card_owned_by(&slot_address("friends", 1 - index));
            refused(
                world.release("friends", 1 - index, &unpaid, &treasury),
                "CardNotKasors",
            );
        }
    }
}

#[test]
fn two_paid_packs_whose_result_is_never_requested_return_both_entries() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    world.pay("friends", 0).expect("pay");
    world.pay("friends", 1).expect("pay");
    world.at(NOW + REQUEST_SECS);
    refused(world.unwind("friends"), "CutoffNotReached");
    world.at(NOW + REQUEST_SECS + 1);
    refused(world.request_room_assignment("friends"), "PastCutoff");
    world.unwind("friends").expect("unwind");
    world.pay_owed("friends", 0).expect("pay Ana");
    world.pay_owed("friends", 1).expect("pay Ben");
    assert_eq!(world.ledger(), (10_000, 10_000, 22_500, 7_500));
    world.settled("friends");
}

#[test]
fn a_request_with_no_result_by_its_cutoff_returns_both_entries_and_takes_no_late_result() {
    let mut world = World::new(300 * USDC);
    world.requested("friends");
    world.at(NOW + ASSIGNMENT_SECS);
    refused(world.unwind("friends"), "CutoffNotReached");
    world.at(NOW + ASSIGNMENT_SECS + 1);
    refused(world.answer("friends", EVEN), "PastCutoff");
    world.unwind("friends").expect("unwind");
    refused(world.answer("friends", EVEN), "PastCutoff");
    world.pay_owed("friends", 0).expect("pay Ana");
    world.pay_owed("friends", 1).expect("pay Ben");
    assert_eq!(world.ledger(), (10_000, 10_000, 22_500, 7_500));
    world.settled("friends");

    let treasury = world.treasury;
    for index in [0, 1] {
        let card = world.card_owned_by(&slot_address("friends", index));
        let server = world.server.insecure_clone();
        let ana = world.ana.pubkey();
        refused(
            world.deliver_to("friends", index, &card, &server, &ana),
            "RoomNotRequested",
        );
        world
            .release("friends", index, &card, &treasury)
            .expect("release");
        assert_eq!(world.card_owner(&card), treasury);
    }
}

#[test]
fn a_result_at_the_cutoff_assigns_and_the_room_can_no_longer_be_unwound() {
    let mut world = World::new(300 * USDC);
    world.requested("friends");
    world.at(NOW + ASSIGNMENT_SECS);
    world
        .answer("friends", ODD)
        .expect("the result at the cutoff");
    world.at(NOW + ASSIGNMENT_SECS + 1);
    refused(world.unwind("friends"), "AlreadyAssigned");
    refused(world.answer("friends", EVEN), "AlreadyAssigned");
    assert_eq!(world.assignee("friends", 0), world.ben.pubkey());
}

#[test]
fn a_pack_that_never_opens_pays_its_price_to_its_assignee_at_the_limit_and_not_before() {
    // (the slot that fails, Ana, Ben, the pool) for the result that gives Ana the $25 Pack
    for (failed, ana_after, ben_after, pool_after) in
        [(1u8, 6_250, 11_250, 25_000), (0, 8_750, 6_250, 27_500)]
    {
        let mut world = World::new(300 * USDC);
        world.assigned("friends", EVEN);
        let landed = 1 - failed;
        let card = world.card_owned_by(&slot_address("friends", landed));
        world.deliver("friends", landed, &card).expect("deliver");

        world.at(NOW + SLOT_LIMIT_SECS);
        refused(world.compensate("friends", failed), "LimitNotReached");
        world.at(NOW + SLOT_LIMIT_SECS + 1);
        refused(world.compensate("friends", landed), "SlotNotPaid");
        world.compensate("friends", failed).expect("compensate");
        refused(world.compensate("friends", failed), "SlotNotPaid");
        let late = world.card_owned_by(&slot_address("friends", failed));
        refused(world.deliver("friends", failed, &late), "SlotNotPaid");

        world.pay_owed("friends", failed).expect("pay the assignee");
        refused(world.pay_owed("friends", failed), "NothingOwed");
        refused(world.pay_owed("friends", landed), "NothingOwed");
        assert_eq!(world.ledger(), (ana_after, ben_after, pool_after, 7_500));
        world.settled("friends");
    }
}

#[test]
fn a_card_cannot_be_delivered_after_its_slots_limit() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    let card = world.card_owned_by(&slot_address("friends", 0));
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    refused(world.deliver("friends", 0, &card), "PastLimit");
    world.at(NOW + SLOT_LIMIT_SECS);
    world
        .deliver("friends", 0, &card)
        .expect("deliver at the limit");
}

#[test]
fn two_packs_that_never_open_pay_each_assignee_their_packs_price() {
    for (randomness, ana_after, ben_after) in [(EVEN, 8_750, 11_250), (ODD, 11_250, 8_750)] {
        let mut world = World::new(300 * USDC);
        world.assigned("friends", randomness);
        world.at(NOW + SLOT_LIMIT_SECS + 1);
        world.compensate("friends", 0).expect("compensate");
        world.compensate("friends", 1).expect("compensate");
        world.pay_owed("friends", 0).expect("pay");
        world.pay_owed("friends", 1).expect("pay");
        assert_eq!(world.ledger(), (ana_after, ben_after, 22_500, 7_500));
        world.settled("friends");
    }
}

#[test]
fn a_late_card_waits_for_its_assignee_who_pays_the_price_back_for_it_before_or_after_being_paid() {
    for swap_first in [false, true] {
        let mut world = World::new(300 * USDC);
        world.assigned("friends", EVEN);
        let card_a = world.card_owned_by(&slot_address("friends", 0));
        world.deliver("friends", 0, &card_a).expect("deliver");
        world.at(NOW + SLOT_LIMIT_SECS + 1);
        world.compensate("friends", 1).expect("compensate");
        let card_b = world.card_owned_by(&slot_address("friends", 1));
        let (ana, ben) = (world.ana.insecure_clone(), world.ben.insecure_clone());

        refused(world.swap_back("friends", 1, &card_b, &ana), "NotThisSeat");
        if swap_first {
            world
                .swap_back("friends", 1, &card_b, &ben)
                .expect("swap back");
            world.pay_owed("friends", 1).expect("pay");
        } else {
            world.pay_owed("friends", 1).expect("pay");
            assert_eq!(world.ledger(), (6_250, 11_250, 25_000, 7_500));
            world.at(NOW + 30 * 86_400);
            world
                .swap_back("friends", 1, &card_b, &ben)
                .expect("swap back a month later");
        }
        assert_eq!(world.card_owner(&card_b), ben.pubkey());
        assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));
        assert_eq!(world.room("friends").slots[1].state, SlotState::Delivered);
        let another = world.card_owned_by(&slot_address("friends", 1));
        refused(
            world.swap_back("friends", 1, &another, &ben),
            "SlotNotCompensated",
        );
        world.settled("friends");
    }
}

#[test]
fn a_compensated_card_reaches_kasors_treasury_only_once_its_assignee_signs_it_away() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    world.compensate("friends", 1).expect("compensate");
    world.pay_owed("friends", 1).expect("pay");
    let card = world.card_owned_by(&slot_address("friends", 1));
    let (ana, ben, treasury) = (
        world.ana.insecure_clone(),
        world.ben.insecure_clone(),
        world.treasury,
    );
    refused(
        world.release("friends", 1, &card, &treasury),
        "CardNotKasors",
    );
    assert_eq!(world.card_owner(&card), slot_address("friends", 1));
    refused(world.give_up("friends", 1, &ana), "NotThisSeat");
    refused(world.give_up("friends", 0, &ana), "SlotNotCompensated");
    world.give_up("friends", 1, &ben).expect("give up");
    refused(
        world.swap_back("friends", 1, &card, &ben),
        "SlotNotCompensated",
    );
    world
        .release("friends", 1, &card, &treasury)
        .expect("release");
    assert_eq!(world.card_owner(&card), treasury);
    assert_eq!(world.ledger().1, 11_250);
}

#[test]
fn one_seats_frozen_usdc_account_never_stops_the_other_seat_or_the_other_slot() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    let ben_usdc = usdc_of(&world.ben.pubkey());
    world.patch(&ben_usdc, |data| data[108] = 2);
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    world.compensate("friends", 0).expect("compensate");
    world.compensate("friends", 1).expect("compensate");
    let error = world
        .pay_owed("friends", 1)
        .expect_err("Ben's account is frozen");
    assert!(error.contains("Error: Account is frozen"), "{error}");
    world.pay_owed("friends", 0).expect("Ana is paid");
    assert_eq!(world.usdc(&world.ana.pubkey()), 8_750 * 10_000);
    assert_eq!(world.room("friends").owed, [0, 50 * USDC]);
    world.patch(&ben_usdc, |data| data[108] = 1);
    world
        .pay_owed("friends", 1)
        .expect("Ben is paid once his account thaws");
    world.settled("friends");
}

#[test]
fn what_a_room_owes_reaches_a_seat_that_closed_its_usdc_account() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    world.compensate("friends", 1).expect("compensate");
    let ben_usdc = usdc_of(&world.ben.pubkey());
    world
        .svm
        .set_account(ben_usdc, Account::default())
        .expect("closed");
    world.pay_owed("friends", 1).expect("pay");
    assert_eq!(world.balance(&ben_usdc), 50 * USDC);
}

#[test]
fn a_refund_to_a_slot_goes_to_the_pool_and_an_unspent_entry_cannot_be_swept() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    refused(world.sweep_slot("friends", 0), "SlotHoldsAnEntry");
    world.pay("friends", 0).expect("pay");
    world.set_balance(&slot_usdc("friends", 0), 25 * USDC);
    world.sweep_slot("friends", 0).expect("sweep the refund");
    assert_eq!(world.balance(&pool_usdc()), 250 * USDC);
    assert_eq!(world.balance(&slot_usdc("friends", 0)), 0);
    refused(world.sweep_slot("friends", 1), "SlotHoldsAnEntry");
    assert_eq!(world.balance(&slot_usdc("friends", 1)), 50 * USDC);
    assert_eq!(world.ledger().0, 6_250);
}

#[test]
fn usdc_sent_to_a_rooms_vault_goes_to_the_pool_and_never_touches_what_the_room_holds() {
    let mut world = World::new(300 * USDC);
    world.open("friends").expect("open");
    world.set_balance(&vault_address("friends"), ENTRY + 3 * USDC);
    world.sweep_room("friends").expect("sweep");
    assert_eq!(world.balance(&vault_address("friends")), ENTRY);
    world.join("friends").expect("join");
    world.set_balance(&vault_address("friends"), 80 * USDC);
    world.sweep_room("friends").expect("sweep");
    world.sweep_room("friends").expect("nothing more to sweep");
    assert_eq!(world.balance(&vault_address("friends")), 75 * USDC);
    assert_eq!(world.balance(&pool_usdc()), (225 + 3 + 5) * USDC);
}

#[test]
fn a_slot_account_a_stranger_made_and_filled_first_does_not_stop_the_room_or_reach_a_player() {
    let mut world = World::new(300 * USDC);
    world.open("friends").expect("open");
    world.give_usdc(&slot_address("friends", 0), 4 * USDC);
    world.join("friends").expect("join");
    assert_eq!(world.balance(&slot_usdc("friends", 0)), 29 * USDC);
    world.pay("friends", 0).expect("pay");
    assert_eq!(world.balance(&pk(VAULT_TREASURY)), 25 * USDC);
    world.sweep_slot("friends", 0).expect("sweep");
    assert_eq!(world.balance(&pool_usdc()), 229 * USDC);
}

#[test]
fn an_entry_sent_from_inside_another_program_is_refused() {
    let mut world = World::new(300 * USDC);
    let relay = Pubkey::new_unique();
    world.svm.add_program(relay, &built_program("cpi_relay"));
    let through = |ix: Instruction| {
        let mut accounts = vec![AccountMeta::new_readonly(ix.program_id, false)];
        accounts.extend(ix.accounts);
        Instruction {
            program_id: relay,
            accounts,
            data: ix.data,
        }
    };
    let (ana, ben, server) = (
        world.ana.insecure_clone(),
        world.ben.insecure_clone(),
        world.server.insecure_clone(),
    );
    let open = world.open_ix("friends", &ana.pubkey(), &server.pubkey(), packs());
    refused(world.send(&server, &[&ana], through(open)), "NotTopLevel");
    world.open("friends").expect("open");
    let join = world.join_ix("friends", &ben.pubkey());
    refused(world.send(&server, &[&ben], through(join)), "NotTopLevel");
    assert_eq!(world.usdc(&ben.pubkey()), 100 * USDC);
}

#[test]
fn a_stranger_cannot_release_their_own_cheap_card_in_place_of_kasors_pull() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    world.pay("friends", 0).expect("pay");
    world.at(NOW + ORDER_SECS + 1);
    world.unwind("friends").expect("unwind");
    let (stranger, treasury) = (world.stranger.insecure_clone(), world.treasury);
    let cheap = world.card_owned_by(&slot_address("friends", 0));
    refused(
        world.release_by("friends", 0, &cheap, &treasury, &stranger),
        "NotTheServer",
    );
    assert_eq!(world.room("friends").slots[0].state, SlotState::Paid);
    let pull = world.card_owned_by(&slot_address("friends", 0));
    world
        .release("friends", 0, &pull, &treasury)
        .expect("release");
    assert_eq!(world.card_owner(&pull), treasury);
}

#[test]
fn a_room_whose_allocation_someone_expired_still_unwinds() {
    let mut world = World::new(300 * USDC);
    world.requested("friends");
    world.at(NOW + ASSIGNMENT_SECS + 1);
    let stranger = world.stranger.insecure_clone();
    let expire = Instruction {
        program_id: kasor_rooms::ID,
        accounts: kasor_rooms::accounts::Expire {
            allocation: allocation_address("friends"),
        }
        .to_account_metas(None),
        data: kasor_rooms::instruction::Expire {}.data(),
    };
    world.send(&stranger, &[], expire).expect("expire");
    assert_eq!(world.allocation("friends").state, State::Expired);
    world.unwind("friends").expect("unwind");
    world.pay_owed("friends", 0).expect("pay Ana");
    world.pay_owed("friends", 1).expect("pay Ben");
    assert_eq!(world.ledger(), (10_000, 10_000, 22_500, 7_500));
    world.settled("friends");
}

#[test]
fn another_rooms_assignment_or_none_never_stands_in_for_a_rooms_own() {
    let mut world = World::new(300 * USDC);
    let (carla, dan) = (Keypair::new(), Keypair::new());
    for wallet in [&carla, &dan] {
        world
            .svm
            .airdrop(&wallet.pubkey(), 1_000_000_000)
            .expect("SOL");
        world.give_usdc(&wallet.pubkey(), 100 * USDC);
    }
    world.assigned("assigned", EVEN);
    world.open_by("waiting", &carla).expect("open");
    world.join_by("waiting", &dan).expect("join");
    world.pay("waiting", 0).expect("pay");
    world.pay("waiting", 1).expect("pay");
    world.request_room_assignment("waiting").expect("request");
    let other = AccountMeta::new_readonly(allocation_address("assigned"), false);
    let (server, stranger) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
    );

    let card = world.card_owned_by(&slot_address("waiting", 0));
    let mut accounts =
        world.hand_over_accounts("waiting", 0, &card, &server.pubkey(), &world.ana.pubkey());
    accounts[2] = other.clone();
    let deliver = Instruction {
        program_id: kasor_rooms::ID,
        accounts,
        data: kasor_rooms::instruction::DeliverCore { index: 0 }.data(),
    };
    refused(world.send(&server, &[], deliver), "ConstraintSeeds");

    let compensate = Instruction {
        program_id: kasor_rooms::ID,
        accounts: vec![AccountMeta::new(room_address("waiting"), false), other],
        data: kasor_rooms::instruction::Compensate { index: 0 }.data(),
    };
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    refused(world.send(&stranger, &[], compensate), "ConstraintSeeds");

    let mut unwind = Instruction {
        program_id: kasor_rooms::ID,
        accounts: kasor_rooms::accounts::UnwindRoom {
            room: room_address("waiting"),
            allocation: None,
            pool: pool_address(),
            pool_usdc: pool_usdc(),
            first_slot: slot_address("waiting", 0),
            first_slot_usdc: slot_usdc("waiting", 0),
            second_slot: slot_address("waiting", 1),
            second_slot_usdc: slot_usdc("waiting", 1),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: kasor_rooms::instruction::UnwindRoom {}.data(),
    };
    refused(world.send(&stranger, &[], unwind.clone()), "RoomNotLocked");
    unwind.accounts[1] = AccountMeta::new_readonly(allocation_address("assigned"), false);
    refused(world.send(&stranger, &[], unwind), "ConstraintSeeds");
    world
        .unwind("waiting")
        .expect("its own Allocation unwinds it");
}

#[test]
fn an_assigned_slots_card_is_never_kasors_and_an_unwound_room_has_no_assignee() {
    let mut world = World::new(300 * USDC);
    world.assigned("friends", EVEN);
    let treasury = world.treasury;
    let card = world.card_owned_by(&slot_address("friends", 0));
    refused(
        world.release("friends", 0, &card, &treasury),
        "CardNotKasors",
    );

    world.requested("gone");
    world.at(NOW + ASSIGNMENT_SECS + 1);
    world.unwind("gone").expect("unwind");
    world.at(NOW + SLOT_LIMIT_SECS + 1);
    let ana = world.ana.insecure_clone();
    refused(world.compensate("gone", 0), "RoomNotRequested");
    refused(world.give_up("gone", 0, &ana), "RoomNotRequested");
    let late = world.card_owned_by(&slot_address("gone", 0));
    refused(world.swap_back("gone", 0, &late, &ana), "RoomNotRequested");
}

#[test]
fn two_payments_never_share_a_transaction_and_a_room_has_no_third_slot() {
    let mut world = World::new(300 * USDC);
    world.locked("friends");
    let (server, vault_signer) = (
        world.server.insecure_clone(),
        world.vault_signer.insecure_clone(),
    );
    let mut ixs = Vec::new();
    for index in [0u8, 1] {
        let order = world.order("friends", index);
        ixs.push(ed25519_proof(
            &vault_signer,
            &order.message(&vault_signer.pubkey()),
        ));
        ixs.push(Instruction {
            program_id: pk(MEMO_PROGRAM),
            accounts: vec![],
            data: order.memo.into_bytes(),
        });
        ixs.push(world.pay_ix("friends", index, &server.pubkey()));
    }
    refused(world.send_all(&server, &[], &ixs), "UnexpectedInstruction");
    assert_eq!(world.balance(&pk(VAULT_TREASURY)), 0);

    world.at(NOW + ORDER_SECS + 1);
    world.unwind("friends").expect("unwind");
    let stranger = world.stranger.insecure_clone();
    let third = Pubkey::find_program_address(
        &[SLOT_SEED, room_address("friends").as_ref(), &[2]],
        &kasor_rooms::ID,
    )
    .0;
    world.give_usdc(&third, USDC);
    let sweep = Instruction {
        program_id: kasor_rooms::ID,
        accounts: kasor_rooms::accounts::SweepSlot {
            room: room_address("friends"),
            slot: third,
            slot_usdc: usdc_of(&third),
            pool_usdc: pool_usdc(),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: kasor_rooms::instruction::SweepSlot { index: 2 }.data(),
    };
    refused(world.send(&stranger, &[], sweep), "NoSuchSlot");
}
