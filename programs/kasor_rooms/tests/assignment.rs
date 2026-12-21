//! The room's life on a VM: the rooms program as built, with `vrf_stub` standing at the VRF program's address. The stub
//! delivers whatever a test names, as a faulty or hostile oracle could, so each refusal here is the program's own.
#[allow(dead_code)]
#[path = "../../kasor/tests/common/svm.rs"]
mod svm;

use anchor_lang::{
    prelude::Pubkey, AccountDeserialize, Discriminator, InstructionData, ToAccountMetas,
};
use kasor_rooms::{pack_of_seat, terms::ANSWER_TIME, vrf, Allocation, Pack, Seat, State, Terms};
use solana_sdk::{
    clock::Clock,
    instruction::{AccountMeta, Instruction},
    signature::{Keypair, Signer},
    system_program, sysvar,
    transaction::Transaction,
};
use std::path::PathBuf;
use svm::{Call, Svm};

const NOW: i64 = 1_795_000_000;
const CUTOFF: i64 = NOW + 600;
const EVEN: [u8; 32] = [0xfe; 32];
const ODD: [u8; 32] = [0x01; 32];

fn built_program(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/deploy")
        .join(format!("{name}.so"));
    std::fs::read(&path)
        .unwrap_or_else(|_| panic!("run ./scripts/build.sh first: {}", path.display()))
}

fn code(text: &str) -> [u8; 32] {
    let mut padded = [0; 32];
    padded[..text.len()].copy_from_slice(text.as_bytes());
    padded
}

fn allocation_address(room: [u8; 32]) -> Pubkey {
    let seeds: [&[u8]; 3] = [
        kasor_rooms::ALLOCATION_SEED,
        &[kasor_rooms::terms::KIND_FIXTURE],
        &room,
    ];
    Pubkey::find_program_address(&seeds, &kasor_rooms::ID).0
}

struct World {
    svm: Svm,
    payer: Keypair,
    /// A second copy of the stub at an address that is not the VRF program's.
    impostor: Pubkey,
}

impl World {
    fn new() -> Self {
        let mut svm = Svm::new();
        let stub = built_program("vrf_stub");
        let impostor = Pubkey::new_unique();
        svm.add_program(kasor_rooms::ID, &built_program("kasor_rooms"));
        svm.add_program(vrf::VRF_PROGRAM, &stub);
        svm.add_program(impostor, &stub);
        let payer = Keypair::new();
        svm.airdrop(&payer.pubkey(), 10_000_000_000)
            .expect("an airdrop");
        let mut world = Self {
            svm,
            payer,
            impostor,
        };
        world.at(NOW);
        world
    }

    fn at(&mut self, now: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp = now;
        self.svm.set_sysvar(&clock);
    }

    fn send(&mut self, ix: Instruction) -> Result<Vec<Call>, String> {
        let tx = Transaction::new_signed_with_payer(
            &[ix],
            Some(&self.payer.pubkey()),
            &[&self.payer],
            self.svm.latest_blockhash(),
        );
        let result = self.svm.send_transaction(tx);
        self.svm.expire_blockhash();
        result
            .map(|landed| landed.calls)
            .map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")))
    }

    fn terms(&self, name: &str) -> Terms {
        let mut room = [0; 32];
        room[..name.len()].copy_from_slice(name.as_bytes());
        Terms {
            kind: kasor_rooms::terms::KIND_FIXTURE,
            rule_version: kasor_rooms::terms::RULE_VERSION,
            room,
            seats: [
                Seat {
                    player: Pubkey::new_from_array([1; 32]),
                    mint: Pubkey::new_from_array([7; 32]),
                },
                Seat {
                    player: Pubkey::new_from_array([2; 32]),
                    mint: Pubkey::new_from_array([7; 32]),
                },
            ],
            packs: [
                Pack {
                    code: code("eionepiece_25"),
                    price: 25_000_000,
                },
                Pack {
                    code: code("eionepiece_50"),
                    price: 50_000_000,
                },
            ],
            entry: 37_500_000,
            cutoff: CUTOFF,
        }
    }

    fn freeze(&mut self, terms: Terms) -> Result<Vec<Call>, String> {
        self.send(Instruction {
            program_id: kasor_rooms::ID,
            accounts: kasor_rooms::accounts::FreezeRoster {
                payer: self.payer.pubkey(),
                allocation: allocation_address(terms.room),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: kasor_rooms::instruction::FreezeRoster { terms }.data(),
        })
    }

    fn request_on(
        &mut self,
        room: [u8; 32],
        terms_hash: [u8; 32],
        queue: Pubkey,
    ) -> Result<Vec<Call>, String> {
        self.send(Instruction {
            program_id: kasor_rooms::ID,
            accounts: kasor_rooms::accounts::RequestAssignment {
                payer: self.payer.pubkey(),
                allocation: allocation_address(room),
                program_identity: vrf::PROGRAM_IDENTITY,
                oracle_queue: queue,
                vrf_program: vrf::VRF_PROGRAM,
                slot_hashes: sysvar::slot_hashes::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: kasor_rooms::instruction::RequestAssignment { terms_hash }.data(),
        })
    }

    fn request(&mut self, terms: &Terms) -> Result<Vec<Call>, String> {
        self.request_on(terms.room, terms.hash().expect("a hash"), vrf::QUEUE)
    }

    /// A frozen room whose result has been requested.
    fn requested(&mut self, name: &str) -> Terms {
        let terms = self.terms(name);
        self.freeze(terms).expect("freeze");
        self.request(&terms).expect("request");
        terms
    }

    /// Has `through` (the VRF program, or the impostor) call back into `into` with a result made out for `terms`.
    fn deliver_through(
        &mut self,
        through: Pubkey,
        terms: &Terms,
        into: [u8; 32],
        randomness: [u8; 32],
    ) -> Result<Vec<Call>, String> {
        let identity =
            Pubkey::find_program_address(&[vrf::IDENTITY_SEED, kasor_rooms::ID.as_ref()], &through)
                .0;
        let mut data = vec![255];
        data.extend(
            kasor_rooms::instruction::AcceptAssignment {
                randomness,
                room: terms.room,
                terms_hash: terms.hash().expect("a hash"),
            }
            .data(),
        );
        self.send(Instruction {
            program_id: through,
            accounts: vec![
                AccountMeta::new_readonly(kasor_rooms::ID, false),
                AccountMeta::new_readonly(identity, false),
                AccountMeta::new(allocation_address(into), false),
            ],
            data,
        })
    }

    fn deliver(&mut self, terms: &Terms, randomness: [u8; 32]) -> Result<Vec<Call>, String> {
        self.deliver_through(vrf::VRF_PROGRAM, terms, terms.room, randomness)
    }

    fn expire(&mut self, terms: &Terms) -> Result<Vec<Call>, String> {
        self.send(Instruction {
            program_id: kasor_rooms::ID,
            accounts: kasor_rooms::accounts::Expire {
                allocation: allocation_address(terms.room),
            }
            .to_account_metas(None),
            data: kasor_rooms::instruction::Expire {}.data(),
        })
    }

    fn allocation(&self, terms: &Terms) -> Allocation {
        let account = self
            .svm
            .get_account(&allocation_address(terms.room))
            .expect("the Allocation");
        Allocation::try_deserialize(&mut account.data.as_slice()).expect("an Allocation")
    }
}

fn refused(result: Result<Vec<Call>, String>, reason: &str) {
    let error = result.map(|_| ()).expect_err(reason);
    assert!(
        error.contains(&format!("Error Code: {reason}")) || error.contains(reason),
        "expected {reason}, got\n{error}"
    );
}

#[test]
fn a_frozen_roster_holds_its_seats_packs_and_cutoff() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    let allocation = world.allocation(&terms);
    assert_eq!(allocation.state, State::Frozen);
    assert_eq!(allocation.terms, terms);
    assert_eq!(allocation.terms_hash, terms.hash().expect("a hash"));
    assert_eq!(allocation.frozen_by, world.payer.pubkey());
    assert_eq!(allocation.frozen_at, NOW);
}

#[test]
fn a_frozen_roster_cannot_be_frozen_again_with_other_seats() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    let mut swapped = terms;
    swapped.seats.swap(0, 1);
    refused(world.freeze(swapped), "already in use");
    assert_eq!(world.allocation(&terms).terms, terms);
}

#[test]
fn a_roster_that_is_not_a_fixture_cannot_be_frozen_at_its_own_address_or_a_fixtures() {
    let mut world = World::new();
    let mut terms = world.terms("paid");
    terms.kind = 1;
    refused(world.freeze(terms), "ConstraintSeeds");
    let own: [&[u8]; 3] = [kasor_rooms::ALLOCATION_SEED, &[1], &terms.room];
    let freeze = Instruction {
        program_id: kasor_rooms::ID,
        accounts: kasor_rooms::accounts::FreezeRoster {
            payer: world.payer.pubkey(),
            allocation: Pubkey::find_program_address(&own, &kasor_rooms::ID).0,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: kasor_rooms::instruction::FreezeRoster { terms }.data(),
    };
    refused(world.send(freeze), "FundedRoomsNotOpen");
}

#[test]
fn the_request_is_one_call_to_the_vrf_program_bound_to_the_room_and_roster() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    let calls = world.request(&terms).expect("request");
    let hash = terms.hash().expect("a hash");
    let allocation = allocation_address(terms.room);

    let mut data = vec![10, 0, 0, 0, 0, 0, 0, 0];
    data.extend(hash);
    data.extend(kasor_rooms::ID.to_bytes());
    data.extend(8u32.to_le_bytes());
    data.extend(kasor_rooms::instruction::AcceptAssignment::DISCRIMINATOR);
    data.extend(1u32.to_le_bytes());
    data.extend(allocation.to_bytes());
    data.extend([0, 1]);
    data.extend(64u32.to_le_bytes());
    data.extend(terms.room);
    data.extend(hash);
    let to_vrf: Vec<&Call> = calls
        .iter()
        .filter(|call| call.program == vrf::VRF_PROGRAM)
        .collect();
    assert_eq!(to_vrf.len(), 1);
    assert_eq!(to_vrf[0].data, data);
    assert_eq!(
        to_vrf[0].accounts,
        [
            world.payer.pubkey(),
            vrf::PROGRAM_IDENTITY,
            vrf::QUEUE,
            system_program::ID,
            sysvar::slot_hashes::ID
        ]
    );
    let state = world.allocation(&terms);
    assert_eq!(state.state, State::Requested);
    assert_eq!(state.requested_at, NOW);
}

#[test]
fn each_bit_assigns_one_of_each_pack_and_reads_the_same_again() {
    for (randomness, bit, packs) in [(EVEN, 0, [0, 1]), (ODD, 1, [1, 0])] {
        let mut world = World::new();
        let terms = world.requested("friends");
        world.at(NOW + 5);
        world.deliver(&terms, randomness).expect("the result");
        let allocation = world.allocation(&terms);
        assert_eq!(allocation.state, State::Assigned);
        assert_eq!(allocation.randomness, randomness);
        assert_eq!(allocation.bit, bit);
        assert_eq!(allocation.ended_at, NOW + 5);
        assert_eq!(
            [
                pack_of_seat(allocation.bit, 0),
                pack_of_seat(allocation.bit, 1)
            ],
            packs
        );
        let again = world.allocation(&terms);
        assert_eq!(
            (again.bit, again.randomness, again.terms),
            (bit, randomness, terms)
        );
    }
}

#[test]
fn a_request_naming_a_changed_roster_is_refused() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    let mut swapped = terms;
    swapped.seats.swap(0, 1);
    refused(world.request(&swapped), "RosterChanged");
    assert_eq!(world.allocation(&terms).state, State::Frozen);
}

#[test]
fn a_request_for_a_room_that_was_never_frozen_is_refused() {
    let mut world = World::new();
    let terms = world.terms("nobody");
    refused(world.request(&terms), "AccountNotInitialized");
}

#[test]
fn a_request_through_another_queue_is_refused() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    let hash = terms.hash().expect("a hash");
    refused(
        world.request_on(terms.room, hash, Pubkey::new_unique()),
        "WrongQueue",
    );
}

#[test]
fn a_result_for_a_room_that_never_asked_is_refused() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    refused(world.deliver(&terms, ODD), "NotRequested");
    assert_eq!(world.allocation(&terms).state, State::Frozen);
}

#[test]
fn another_rooms_result_is_refused() {
    let mut world = World::new();
    let friends = world.requested("friends");
    let strangers = world.requested("strangers");
    refused(
        world.deliver_through(vrf::VRF_PROGRAM, &strangers, friends.room, ODD),
        "WrongRoom",
    );
    assert_eq!(world.allocation(&friends).state, State::Requested);
}

#[test]
fn a_result_made_out_for_a_changed_roster_is_refused() {
    let mut world = World::new();
    let terms = world.requested("friends");
    let mut swapped = terms;
    swapped.seats.swap(0, 1);
    refused(world.deliver(&swapped, ODD), "WrongRoom");
    assert_eq!(world.allocation(&terms).state, State::Requested);
}

#[test]
fn a_second_result_is_refused_and_the_first_stands() {
    let mut world = World::new();
    let terms = world.requested("friends");
    world.deliver(&terms, EVEN).expect("the result");
    refused(world.deliver(&terms, ODD), "AlreadyAssigned");
    let allocation = world.allocation(&terms);
    assert_eq!((allocation.bit, allocation.randomness), (0, EVEN));
}

#[test]
fn a_second_request_is_refused_before_and_after_the_result() {
    let mut world = World::new();
    let terms = world.requested("friends");
    refused(world.request(&terms), "AlreadyRequested");
    world.deliver(&terms, EVEN).expect("the result");
    refused(world.request(&terms), "AlreadyAssigned");
    assert_eq!(world.allocation(&terms).bit, 0);
}

#[test]
fn only_the_vrf_program_can_deliver_a_result() {
    let mut world = World::new();
    let terms = world.requested("friends");
    let impostor = world.impostor;
    refused(
        world.deliver_through(impostor, &terms, terms.room, ODD),
        "NotTheVrfProgram",
    );
    let unsigned = Instruction {
        program_id: kasor_rooms::ID,
        accounts: vec![
            AccountMeta::new_readonly(vrf::VRF_IDENTITY, false),
            AccountMeta::new(allocation_address(terms.room), false),
        ],
        data: kasor_rooms::instruction::AcceptAssignment {
            randomness: ODD,
            room: terms.room,
            terms_hash: terms.hash().expect("a hash"),
        }
        .data(),
    };
    refused(world.send(unsigned), "AccountNotSigner");
    assert_eq!(world.allocation(&terms).state, State::Requested);
}

#[test]
fn the_cutoff_second_belongs_to_the_result() {
    let mut world = World::new();
    let terms = world.requested("friends");
    world.at(CUTOFF);
    refused(world.expire(&terms), "CutoffNotReached");
    world.deliver(&terms, ODD).expect("a result on the cutoff");
    world.at(CUTOFF + 1);
    refused(world.expire(&terms), "AlreadyAssigned");
    assert_eq!(world.allocation(&terms).state, State::Assigned);
}

#[test]
fn a_second_past_the_cutoff_the_room_can_only_expire() {
    let mut world = World::new();
    let terms = world.requested("friends");
    world.at(CUTOFF + 1);
    refused(world.deliver(&terms, ODD), "PastCutoff");
    world.expire(&terms).expect("expire");
    let allocation = world.allocation(&terms);
    assert_eq!(allocation.state, State::Expired);
    assert_eq!(allocation.ended_at, CUTOFF + 1);
    assert_eq!(allocation.randomness, [0; 32]);
    refused(world.deliver(&terms, ODD), "AlreadyExpired");
    refused(world.request(&terms), "AlreadyExpired");
    refused(world.expire(&terms), "AlreadyExpired");
}

#[test]
fn a_room_nobody_asked_for_expires_and_takes_no_late_request() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    world.at(CUTOFF + 1);
    refused(world.request(&terms), "TooLateToRequest");
    world.expire(&terms).expect("expire");
    refused(world.request(&terms), "AlreadyExpired");
}

#[test]
fn a_request_leaves_the_oracle_a_minute_before_the_cutoff() {
    let mut world = World::new();
    let terms = world.terms("friends");
    world.freeze(terms).expect("freeze");
    world.at(CUTOFF - ANSWER_TIME + 1);
    refused(world.request(&terms), "TooLateToRequest");
    assert_eq!(world.allocation(&terms).state, State::Frozen);
    world.at(CUTOFF - ANSWER_TIME);
    world.request(&terms).expect("a request a minute ahead");
    assert_eq!(world.allocation(&terms).state, State::Requested);
}
