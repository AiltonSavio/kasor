//! A funded Mystery Pack Room on a VM: the rooms program as built, the real Core program and USDC accounts from
//! devnet, `vrf_stub` at the VRF program's address and a test key standing in for the Vault's pack signer. Each case
//! is a row of ADR 0026's tables: who holds what before and after, and which error refuses the other way out.
#[allow(dead_code)]
#[path = "../../kasor/tests/common/svm.rs"]
mod svm;

use anchor_lang::{
    prelude::Pubkey, solana_program::bpf_loader_upgradeable, AccountDeserialize, InstructionData,
    ToAccountMetas,
};
use anchor_spl::associated_token::get_associated_token_address;
use kasor_rooms::{
    pool::{MysteryPool, PoolSettings, POOL_SEED, POOL_USDC_SEED},
    room::{
        Parties, Room, RoomState, SlotState, ASSIGNMENT_SECS, JOIN_SECS, ORDER_SECS, REQUEST_SECS,
        ROOM_SEED, ROOM_VAULT_SEED, SLOT_LIMIT_SECS, SLOT_SEED,
    },
    terms::KIND_FUNDED,
    vrf, Allocation, Pack, State, ALLOCATION_SEED,
};
use solana_sdk::{
    account::Account,
    clock::Clock,
    compute_budget::ComputeBudgetInstruction,
    instruction::{AccountMeta, Instruction},
    message::Message,
    signature::{Keypair, Signer},
    system_program, sysvar,
    transaction::Transaction,
};
use std::{path::PathBuf, str::FromStr};
use svm::Svm;

const NOW: i64 = 1_795_000_000;
const USDC: u64 = 1_000_000;
const ENTRY: u64 = 37_500_000;
const PRICES: [u64; 2] = [25 * USDC, 50 * USDC];
const EVEN: [u8; 32] = [0xfe; 32];
const ODD: [u8; 32] = [0x01; 32];
const COLLECTION: &str = "CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac";
const CORE_PROGRAM: &str = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const USDC_MINT: &str = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
const VAULT_TREASURY: &str = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";
const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const ED25519_PROGRAM: &str = "Ed25519SigVerify111111111111111111111111111";
const MEMOS: [&str; 2] = [
    "cc-5f90fd5e-f32d-402e-b013-55a3aa701628:open:v22564:c5ca6f57e371cb40282a94ac96bd9b30fea3e4c6daba68dce47adcd55f31f460e",
    "cc-703ff63a-ddd5-49d9-9e58-e6ea94db6985:open:v22598:cfc36b872945522eb9984d42b8ff0d5dac2f086aeb7dd98d6f5a0356fb4af8c33",
];

fn pk(text: &str) -> Pubkey {
    Pubkey::from_str(text).expect("an address")
}

fn lending_fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../kasor/tests/fixtures")
}

fn built_program(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/deploy")
        .join(format!("{name}.so"));
    std::fs::read(&path)
        .unwrap_or_else(|_| panic!("run ./scripts/build.sh first: {}", path.display()))
}

fn fixture_account(name: &str) -> Account {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let path = lending_fixtures()
        .join("accounts")
        .join(format!("{name}.json"));
    let json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(path).expect("a fixture")).expect("json");
    let account = &json["account"];
    Account {
        lamports: account["lamports"].as_u64().expect("lamports"),
        data: STANDARD
            .decode(account["data"][0].as_str().expect("data"))
            .expect("base64"),
        owner: pk(account["owner"].as_str().expect("owner")),
        executable: false,
        rent_epoch: 0,
    }
}

fn code(text: &str) -> [u8; 32] {
    let mut padded = [0; 32];
    padded[..text.len()].copy_from_slice(text.as_bytes());
    padded
}

fn packs() -> [Pack; 2] {
    [
        Pack {
            code: code("eionepiece_25"),
            price: PRICES[0],
        },
        Pack {
            code: code("eionepiece_50"),
            price: PRICES[1],
        },
    ]
}

fn room_id(name: &str) -> [u8; 32] {
    code(name)
}

fn pool_address() -> Pubkey {
    Pubkey::find_program_address(&[POOL_SEED], &kasor_rooms::ID).0
}

fn pool_usdc() -> Pubkey {
    Pubkey::find_program_address(&[POOL_USDC_SEED], &kasor_rooms::ID).0
}

fn room_address(name: &str) -> Pubkey {
    Pubkey::find_program_address(&[ROOM_SEED, &room_id(name)], &kasor_rooms::ID).0
}

fn vault_address(name: &str) -> Pubkey {
    Pubkey::find_program_address(
        &[ROOM_VAULT_SEED, room_address(name).as_ref()],
        &kasor_rooms::ID,
    )
    .0
}

fn slot_address(name: &str, index: u8) -> Pubkey {
    Pubkey::find_program_address(
        &[SLOT_SEED, room_address(name).as_ref(), &[index]],
        &kasor_rooms::ID,
    )
    .0
}

fn usdc_of(wallet: &Pubkey) -> Pubkey {
    get_associated_token_address(wallet, &pk(USDC_MINT))
}

fn slot_usdc(name: &str, index: u8) -> Pubkey {
    usdc_of(&slot_address(name, index))
}

fn allocation_address(name: &str) -> Pubkey {
    Pubkey::find_program_address(
        &[ALLOCATION_SEED, &[KIND_FUNDED], &room_id(name)],
        &kasor_rooms::ID,
    )
    .0
}

fn program_data() -> Pubkey {
    Pubkey::find_program_address(&[kasor_rooms::ID.as_ref()], &bpf_loader_upgradeable::id()).0
}

/// A pack message as the Vault writes it: compute limit, memo, the transfer from the buyer's USDC account, compute
/// price, with the Vault as fee payer and the buyer as second signer.
struct PackOrder {
    buyer: Pubkey,
    source: Pubkey,
    destination: Pubkey,
    amount: u64,
    memo: String,
}

impl PackOrder {
    fn message(&self, fee_payer: &Pubkey) -> Vec<u8> {
        let transfer = anchor_spl::token::spl_token::instruction::transfer_checked(
            &anchor_spl::token::ID,
            &self.source,
            &pk(USDC_MINT),
            &self.destination,
            &self.buyer,
            &[&self.buyer],
            self.amount,
            6,
        )
        .expect("a transfer");
        let memo = Instruction {
            program_id: pk(MEMO_PROGRAM),
            accounts: vec![],
            data: self.memo.as_bytes().to_vec(),
        };
        Message::new(
            &[
                ComputeBudgetInstruction::set_compute_unit_limit(80_000),
                memo,
                transfer,
                ComputeBudgetInstruction::set_compute_unit_price(20_000),
            ],
            Some(fee_payer),
        )
        .serialize()
    }
}

fn ed25519_proof(signer: &Keypair, message: &[u8]) -> Instruction {
    let signature = signer.sign_message(message);
    let mut data = Vec::new();
    let size = u16::try_from(message.len()).expect("a short message");
    for field in [1u16, 48, u16::MAX, 16, u16::MAX, 112, size, u16::MAX] {
        data.extend_from_slice(&field.to_le_bytes());
    }
    data.extend_from_slice(&signer.pubkey().to_bytes());
    data.extend_from_slice(signature.as_ref());
    data.extend_from_slice(message);
    Instruction {
        program_id: pk(ED25519_PROGRAM),
        accounts: vec![],
        data,
    }
}

type Sent = Result<Vec<String>, String>;

struct World {
    svm: Svm,
    admin: Keypair,
    server: Keypair,
    vault_signer: Keypair,
    treasury: Pubkey,
    ana: Keypair,
    ben: Keypair,
    stranger: Keypair,
    rooms: Vec<String>,
}

impl World {
    /// Ana and Ben hold 100 USDC each and the pool holds `pool` USDC.
    fn new(pool: u64) -> Self {
        let mut svm = Svm::new();
        let rooms_program = built_program("kasor_rooms");
        svm.add_program(kasor_rooms::ID, &rooms_program);
        svm.add_program(vrf::VRF_PROGRAM, &built_program("vrf_stub"));
        svm.add_program(
            pk(CORE_PROGRAM),
            &std::fs::read(lending_fixtures().join("programs/mpl_core.so")).expect("mpl_core"),
        );
        for (address, file) in [
            (COLLECTION, "collection"),
            (USDC_MINT, "usdc_mint"),
            (VAULT_TREASURY, "lane_treasury"),
        ] {
            svm.set_account(pk(address), fixture_account(file))
                .expect("a fixture account");
        }
        let mut world = Self {
            svm,
            admin: Keypair::new(),
            server: Keypair::new(),
            vault_signer: Keypair::new(),
            treasury: Pubkey::new_unique(),
            ana: Keypair::new(),
            ben: Keypair::new(),
            stranger: Keypair::new(),
            rooms: Vec::new(),
        };
        world.make_upgradeable(&rooms_program);
        world.at(NOW);
        for wallet in [
            world.admin.pubkey(),
            world.server.pubkey(),
            world.ana.pubkey(),
            world.ben.pubkey(),
            world.stranger.pubkey(),
        ] {
            world.svm.airdrop(&wallet, 10_000_000_000).expect("SOL");
            world.give_usdc(&wallet, 0);
        }
        world.give_usdc(&world.ana.pubkey(), 100 * USDC);
        world.give_usdc(&world.ben.pubkey(), 100 * USDC);
        world.give_usdc(&world.admin.pubkey(), pool);
        world.set_balance(&pk(VAULT_TREASURY), 0);
        let admin = world.admin.insecure_clone();
        world
            .send(
                &admin,
                &[],
                Instruction {
                    program_id: kasor_rooms::ID,
                    accounts: kasor_rooms::accounts::InitPool {
                        admin: admin.pubkey(),
                        program: kasor_rooms::ID,
                        program_data: program_data(),
                        pool: pool_address(),
                        pool_usdc_mint: pk(USDC_MINT),
                        pool_usdc: pool_usdc(),
                        token_program: anchor_spl::token::ID,
                        system_program: system_program::ID,
                    }
                    .to_account_metas(None),
                    data: kasor_rooms::instruction::InitPool {
                        settings: world.settings(),
                    }
                    .data(),
                },
            )
            .expect("init_pool");
        world
            .send(
                &admin,
                &[],
                Instruction {
                    program_id: kasor_rooms::ID,
                    accounts: kasor_rooms::accounts::FundPool {
                        funder: admin.pubkey(),
                        pool: pool_address(),
                        pool_usdc: pool_usdc(),
                        funder_usdc: usdc_of(&admin.pubkey()),
                        usdc_mint: pk(USDC_MINT),
                        token_program: anchor_spl::token::ID,
                    }
                    .to_account_metas(None),
                    data: kasor_rooms::instruction::FundPool { amount: pool }.data(),
                },
            )
            .expect("fund_pool");
        world
    }

    fn settings(&self) -> PoolSettings {
        PoolSettings {
            parties: Parties {
                server: self.server.pubkey(),
                usdc_mint: pk(USDC_MINT),
                vault_signer: self.vault_signer.pubkey(),
                vault_treasury: pk(VAULT_TREASURY),
                collection: pk(COLLECTION),
                treasury: self.treasury,
            },
            largest_price: 250 * USDC,
            paused: false,
        }
    }

    fn make_upgradeable(&mut self, elf: &[u8]) {
        let loader = bpf_loader_upgradeable::id();
        let mut program = vec![2, 0, 0, 0];
        program.extend_from_slice(program_data().as_ref());
        let mut data = vec![3, 0, 0, 0];
        data.extend_from_slice(&0u64.to_le_bytes());
        data.push(1);
        data.extend_from_slice(self.admin.pubkey().as_ref());
        data.extend_from_slice(elf);
        let account = |data: Vec<u8>, executable| Account {
            lamports: 1_000_000_000,
            data,
            owner: loader,
            executable,
            rent_epoch: 0,
        };
        self.svm
            .set_account(program_data(), account(data, false))
            .expect("program data");
        self.svm
            .set_account(kasor_rooms::ID, account(program, true))
            .expect("the program");
    }

    fn at(&mut self, now: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp = now;
        self.svm.set_sysvar(&clock);
    }

    fn give_usdc(&mut self, wallet: &Pubkey, amount: u64) {
        let mut data = vec![0u8; 165];
        data[0..32].copy_from_slice(&pk(USDC_MINT).to_bytes());
        data[32..64].copy_from_slice(&wallet.to_bytes());
        data[64..72].copy_from_slice(&amount.to_le_bytes());
        data[108] = 1;
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        self.svm
            .set_account(
                usdc_of(wallet),
                Account {
                    lamports,
                    data,
                    owner: anchor_spl::token::ID,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .expect("a USDC account");
    }

    fn patch(&mut self, address: &Pubkey, change: impl FnOnce(&mut Vec<u8>)) {
        let mut account = self.svm.get_account(address).expect("an account");
        change(&mut account.data);
        self.svm.set_account(*address, account).expect("patched");
    }

    fn set_balance(&mut self, token: &Pubkey, amount: u64) {
        self.patch(token, |data| {
            data[64..72].copy_from_slice(&amount.to_le_bytes())
        });
    }

    fn balance(&self, token: &Pubkey) -> u64 {
        match self.svm.get_account(token) {
            Some(account) if account.data.len() == 165 => {
                u64::from_le_bytes(account.data[64..72].try_into().expect("8 bytes"))
            }
            _ => 0,
        }
    }

    fn usdc(&self, wallet: &Pubkey) -> u64 {
        self.balance(&usdc_of(wallet))
    }

    /// A Core Card of the Vault's collection at a fresh address, owned by `owner`.
    fn card_owned_by(&mut self, owner: &Pubkey) -> Pubkey {
        let mut card = fixture_account("card");
        card.data[1..33].copy_from_slice(&owner.to_bytes());
        let address = Pubkey::new_unique();
        self.svm.set_account(address, card).expect("a Card");
        address
    }

    fn card_owner(&self, card: &Pubkey) -> Pubkey {
        let data = self.svm.get_account(card).expect("the Card").data;
        Pubkey::new_from_array(data[1..33].try_into().expect("32 bytes"))
    }

    fn send_all(&mut self, payer: &Keypair, extra: &[&Keypair], ixs: &[Instruction]) -> Sent {
        let mut signers = vec![payer];
        signers.extend(extra);
        let tx = Transaction::new_signed_with_payer(
            ixs,
            Some(&payer.pubkey()),
            &signers,
            self.svm.latest_blockhash(),
        );
        let result = self.svm.send_transaction(tx);
        self.svm.expire_blockhash();
        let sent = result
            .map(|landed| landed.logs)
            .map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")));
        self.check_counter();
        sent
    }

    fn send(&mut self, payer: &Keypair, extra: &[&Keypair], ix: Instruction) -> Sent {
        self.send_all(payer, extra, &[ix])
    }

    fn pool(&self) -> MysteryPool {
        let account = self.svm.get_account(&pool_address()).expect("the pool");
        MysteryPool::try_deserialize(&mut account.data.as_slice()).expect("a MysteryPool")
    }

    fn room(&self, name: &str) -> Room {
        let account = self.svm.get_account(&room_address(name)).expect("a room");
        Room::try_deserialize(&mut account.data.as_slice()).expect("a Room")
    }

    fn allocation(&self, name: &str) -> Allocation {
        let account = self
            .svm
            .get_account(&allocation_address(name))
            .expect("the Allocation");
        Allocation::try_deserialize(&mut account.data.as_slice()).expect("an Allocation")
    }

    /// The pool's counter is the sum of what every room's vault is recorded to hold, and each vault holds at least
    /// that, after every transaction, landed or refused.
    fn check_counter(&self) {
        if self.svm.get_account(&pool_address()).is_none() {
            return;
        }
        let mut held = 0;
        for name in &self.rooms {
            if self.svm.get_account(&room_address(name)).is_none() {
                continue;
            }
            let room = self.room(name);
            held += room.held;
            assert!(
                self.balance(&vault_address(name)) >= room.vault_keeps(),
                "room {name}'s vault holds less than it recorded"
            );
        }
        assert_eq!(self.pool().reserved, held, "the pool's counter drifted");
    }

    fn open_ix(
        &self,
        name: &str,
        player: &Pubkey,
        server: &Pubkey,
        packs: [Pack; 2],
    ) -> Instruction {
        Instruction {
            program_id: kasor_rooms::ID,
            accounts: kasor_rooms::accounts::OpenRoom {
                player: *player,
                server: *server,
                pool: pool_address(),
                room: room_address(name),
                vault: vault_address(name),
                player_usdc: usdc_of(player),
                usdc_mint: pk(USDC_MINT),
                token_program: anchor_spl::token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: kasor_rooms::instruction::OpenRoom {
                room_id: room_id(name),
                packs,
                entry: ENTRY,
                mint: Pubkey::new_from_array([7; 32]),
            }
            .data(),
        }
    }

    fn open_by(&mut self, name: &str, player: &Keypair) -> Sent {
        self.rooms.push(name.to_string());
        let server = self.server.insecure_clone();
        let ix = self.open_ix(name, &player.pubkey(), &server.pubkey(), packs());
        self.send(&server, &[player], ix)
    }

    fn open(&mut self, name: &str) -> Sent {
        let ana = self.ana.insecure_clone();
        self.open_by(name, &ana)
    }

    fn leave(&mut self, name: &str, player: &Keypair) -> Sent {
        self.send(
            player,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::LeaveRoom {
                    player: player.pubkey(),
                    room: room_address(name),
                    vault: vault_address(name),
                    player_usdc: usdc_of(&player.pubkey()),
                    usdc_mint: pk(USDC_MINT),
                    token_program: anchor_spl::token::ID,
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::LeaveRoom {}.data(),
            },
        )
    }

    fn expire(&mut self, name: &str) -> Sent {
        let stranger = self.stranger.insecure_clone();
        let player = self.room(name).seats[0].player;
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::ExpireRoom {
                    payer: stranger.pubkey(),
                    room: room_address(name),
                    vault: vault_address(name),
                    player,
                    player_usdc: usdc_of(&player),
                    usdc_mint: pk(USDC_MINT),
                    token_program: anchor_spl::token::ID,
                    associated_token_program: anchor_spl::associated_token::ID,
                    system_program: system_program::ID,
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::ExpireRoom {}.data(),
            },
        )
    }

    fn join_ix(&self, name: &str, player: &Pubkey) -> Instruction {
        Instruction {
            program_id: kasor_rooms::ID,
            accounts: kasor_rooms::accounts::JoinRoom {
                player: *player,
                server: self.server.pubkey(),
                pool: pool_address(),
                pool_usdc: pool_usdc(),
                room: room_address(name),
                vault: vault_address(name),
                player_usdc: usdc_of(player),
                first_slot: slot_address(name, 0),
                first_slot_usdc: slot_usdc(name, 0),
                second_slot: slot_address(name, 1),
                second_slot_usdc: slot_usdc(name, 1),
                usdc_mint: pk(USDC_MINT),
                token_program: anchor_spl::token::ID,
                associated_token_program: anchor_spl::associated_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: kasor_rooms::instruction::JoinRoom {
                mint: Pubkey::new_from_array([8; 32]),
            }
            .data(),
        }
    }

    fn join_by(&mut self, name: &str, player: &Keypair) -> Sent {
        let server = self.server.insecure_clone();
        let ix = self.join_ix(name, &player.pubkey());
        self.send_all(
            &server,
            &[player],
            &[
                ComputeBudgetInstruction::set_compute_unit_limit(400_000),
                ix,
            ],
        )
    }

    fn join(&mut self, name: &str) -> Sent {
        let ben = self.ben.insecure_clone();
        self.join_by(name, &ben)
    }

    fn order(&self, name: &str, index: u8) -> PackOrder {
        PackOrder {
            buyer: slot_address(name, index),
            source: slot_usdc(name, index),
            destination: pk(VAULT_TREASURY),
            amount: PRICES[usize::from(index)],
            memo: MEMOS[usize::from(index)].to_string(),
        }
    }

    fn pay_ix(&self, name: &str, index: u8, server: &Pubkey) -> Instruction {
        Instruction {
            program_id: kasor_rooms::ID,
            accounts: kasor_rooms::accounts::PaySlot {
                server: *server,
                room: room_address(name),
                slot: slot_address(name, index),
                slot_usdc: slot_usdc(name, index),
                vault_treasury: pk(VAULT_TREASURY),
                usdc_mint: pk(USDC_MINT),
                token_program: anchor_spl::token::ID,
                instructions: sysvar::instructions::ID,
            }
            .to_account_metas(None),
            data: kasor_rooms::instruction::PaySlot { index }.data(),
        }
    }

    /// The payment as the server sends it, for an order the Vault's key signed and a memo instruction of `memo`.
    fn pay_with(
        &mut self,
        name: &str,
        index: u8,
        order: &PackOrder,
        signer: &Keypair,
        memo: &str,
    ) -> Sent {
        let server = self.server.insecure_clone();
        let message = order.message(&signer.pubkey());
        let ixs = [
            ComputeBudgetInstruction::set_compute_unit_limit(400_000),
            ed25519_proof(signer, &message),
            Instruction {
                program_id: pk(MEMO_PROGRAM),
                accounts: vec![],
                data: memo.as_bytes().to_vec(),
            },
            self.pay_ix(name, index, &server.pubkey()),
        ];
        self.send_all(&server, &[], &ixs)
    }

    fn pay(&mut self, name: &str, index: u8) -> Sent {
        let order = self.order(name, index);
        let signer = self.vault_signer.insecure_clone();
        let memo = order.memo.clone();
        self.pay_with(name, index, &order, &signer, &memo)
    }

    fn request_room_assignment(&mut self, name: &str) -> Sent {
        let stranger = self.stranger.insecure_clone();
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::RequestRoomAssignment {
                    payer: stranger.pubkey(),
                    room: room_address(name),
                    allocation: allocation_address(name),
                    program_identity: vrf::PROGRAM_IDENTITY,
                    oracle_queue: vrf::QUEUE,
                    vrf_program: vrf::VRF_PROGRAM,
                    slot_hashes: sysvar::slot_hashes::ID,
                    system_program: system_program::ID,
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::RequestRoomAssignment {}.data(),
            },
        )
    }

    /// MagicBlock's answer, delivered by the stub as the real VRF program delivers it.
    fn answer(&mut self, name: &str, randomness: [u8; 32]) -> Sent {
        let allocation = self.allocation(name);
        let identity = Pubkey::find_program_address(
            &[vrf::IDENTITY_SEED, kasor_rooms::ID.as_ref()],
            &vrf::VRF_PROGRAM,
        )
        .0;
        let mut data = vec![255];
        data.extend(
            kasor_rooms::instruction::AcceptAssignment {
                randomness,
                room: allocation.terms.room,
                terms_hash: allocation.terms_hash,
            }
            .data(),
        );
        let stranger = self.stranger.insecure_clone();
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: vrf::VRF_PROGRAM,
                accounts: vec![
                    AccountMeta::new_readonly(kasor_rooms::ID, false),
                    AccountMeta::new_readonly(identity, false),
                    AccountMeta::new(allocation_address(name), false),
                ],
                data,
            },
        )
    }

    fn unwind(&mut self, name: &str) -> Sent {
        let stranger = self.stranger.insecure_clone();
        let requested = self.room(name).state == RoomState::Requested;
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::UnwindRoom {
                    room: room_address(name),
                    allocation: requested.then(|| allocation_address(name)),
                    pool: pool_address(),
                    pool_usdc: pool_usdc(),
                    first_slot: slot_address(name, 0),
                    first_slot_usdc: slot_usdc(name, 0),
                    second_slot: slot_address(name, 1),
                    second_slot_usdc: slot_usdc(name, 1),
                    usdc_mint: pk(USDC_MINT),
                    token_program: anchor_spl::token::ID,
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::UnwindRoom {}.data(),
            },
        )
    }

    fn pay_owed(&mut self, name: &str, seat: u8) -> Sent {
        let stranger = self.stranger.insecure_clone();
        let player = self.room(name).seats[usize::from(seat)].player;
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::PayOwed {
                    payer: stranger.pubkey(),
                    room: room_address(name),
                    vault: vault_address(name),
                    pool: pool_address(),
                    player,
                    player_usdc: usdc_of(&player),
                    usdc_mint: pk(USDC_MINT),
                    token_program: anchor_spl::token::ID,
                    associated_token_program: anchor_spl::associated_token::ID,
                    system_program: system_program::ID,
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::PayOwed { seat }.data(),
            },
        )
    }

    fn hand_over_accounts(
        &self,
        name: &str,
        index: u8,
        card: &Pubkey,
        caller: &Pubkey,
        recipient: &Pubkey,
    ) -> Vec<AccountMeta> {
        let assigned = self.svm.get_account(&allocation_address(name)).is_some();
        kasor_rooms::accounts::HandOverCore {
            caller: *caller,
            room: room_address(name),
            allocation: assigned.then(|| allocation_address(name)),
            slot: slot_address(name, index),
            card: *card,
            collection: pk(COLLECTION),
            recipient: *recipient,
            vault: vault_address(name),
            pool: pool_address(),
            pool_usdc: pool_usdc(),
            caller_usdc: Some(usdc_of(caller)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            core_program: pk(CORE_PROGRAM),
            system_program: system_program::ID,
        }
        .to_account_metas(None)
    }

    fn deliver_to(
        &mut self,
        name: &str,
        index: u8,
        card: &Pubkey,
        caller: &Keypair,
        to: &Pubkey,
    ) -> Sent {
        let accounts = self.hand_over_accounts(name, index, card, &caller.pubkey(), to);
        self.send(
            caller,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts,
                data: kasor_rooms::instruction::DeliverCore { index }.data(),
            },
        )
    }

    /// The server hands slot `index`'s Card to its assignee.
    fn deliver(&mut self, name: &str, index: u8, card: &Pubkey) -> Sent {
        let server = self.server.insecure_clone();
        let to = self.assignee(name, index);
        self.deliver_to(name, index, card, &server, &to)
    }

    fn swap_back(&mut self, name: &str, index: u8, card: &Pubkey, caller: &Keypair) -> Sent {
        let accounts =
            self.hand_over_accounts(name, index, card, &caller.pubkey(), &caller.pubkey());
        self.send(
            caller,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts,
                data: kasor_rooms::instruction::SwapBackCore { index }.data(),
            },
        )
    }

    fn release(&mut self, name: &str, index: u8, card: &Pubkey, to: &Pubkey) -> Sent {
        let server = self.server.insecure_clone();
        self.release_by(name, index, card, to, &server)
    }

    fn release_by(
        &mut self,
        name: &str,
        index: u8,
        card: &Pubkey,
        to: &Pubkey,
        caller: &Keypair,
    ) -> Sent {
        let accounts = self.hand_over_accounts(name, index, card, &caller.pubkey(), to);
        self.send(
            caller,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts,
                data: kasor_rooms::instruction::ReleaseCore { index }.data(),
            },
        )
    }

    fn compensate(&mut self, name: &str, index: u8) -> Sent {
        let stranger = self.stranger.insecure_clone();
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::Compensate {
                    room: room_address(name),
                    allocation: allocation_address(name),
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::Compensate { index }.data(),
            },
        )
    }

    fn give_up(&mut self, name: &str, index: u8, assignee: &Keypair) -> Sent {
        self.send(
            assignee,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::GiveUp {
                    assignee: assignee.pubkey(),
                    room: room_address(name),
                    allocation: allocation_address(name),
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::GiveUp { index }.data(),
            },
        )
    }

    fn sweep_slot(&mut self, name: &str, index: u8) -> Sent {
        let stranger = self.stranger.insecure_clone();
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::SweepSlot {
                    room: room_address(name),
                    slot: slot_address(name, index),
                    slot_usdc: slot_usdc(name, index),
                    pool_usdc: pool_usdc(),
                    usdc_mint: pk(USDC_MINT),
                    token_program: anchor_spl::token::ID,
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::SweepSlot { index }.data(),
            },
        )
    }

    fn sweep_room(&mut self, name: &str) -> Sent {
        let stranger = self.stranger.insecure_clone();
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::SweepRoom {
                    room: room_address(name),
                    vault: vault_address(name),
                    pool_usdc: pool_usdc(),
                    usdc_mint: pk(USDC_MINT),
                    token_program: anchor_spl::token::ID,
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::SweepRoom {}.data(),
            },
        )
    }

    fn set_pool(&mut self, settings: PoolSettings) -> Sent {
        let admin = self.admin.insecure_clone();
        self.send(
            &admin,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::SetPool {
                    admin: admin.pubkey(),
                    pool: pool_address(),
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::SetPool {
                    settings,
                    admin: admin.pubkey(),
                }
                .data(),
            },
        )
    }

    /// The wallet slot `index` was assigned to.
    fn assignee(&self, name: &str, index: u8) -> Pubkey {
        let seat = kasor_rooms::pack_of_seat(self.allocation(name).bit, index);
        self.room(name).seats[usize::from(seat)].player
    }

    /// Ana and Ben are in and the room is locked.
    fn locked(&mut self, name: &str) {
        self.open(name).expect("open");
        self.join(name).expect("join");
    }

    /// Both Packs are paid and the result is requested.
    fn requested(&mut self, name: &str) {
        self.locked(name);
        self.pay(name, 0).expect("pay 0");
        self.pay(name, 1).expect("pay 1");
        self.request_room_assignment(name).expect("request");
    }

    /// The result gave Ana the $25 Pack and Ben the $50 Pack (`EVEN`), or the reverse (`ODD`).
    fn assigned(&mut self, name: &str, randomness: [u8; 32]) {
        self.requested(name);
        self.answer(name, randomness).expect("the result");
        assert_eq!(self.allocation(name).state, State::Assigned);
    }

    /// Ana's USDC, Ben's USDC, the pool's USDC and what the Vault received, in whole USDC cents.
    fn ledger(&self) -> (u64, u64, u64, u64) {
        let cents = |amount: u64| amount / 10_000;
        (
            cents(self.usdc(&self.ana.pubkey())),
            cents(self.usdc(&self.ben.pubkey())),
            cents(self.balance(&pool_usdc())),
            cents(self.balance(&pk(VAULT_TREASURY))),
        )
    }

    /// Nothing is left in the room: its vault and both slot accounts are empty and it holds and owes nothing.
    fn settled(&self, name: &str) {
        let room = self.room(name);
        assert_eq!((room.held, room.owed), (0, [0, 0]));
        assert_eq!(self.balance(&vault_address(name)), 0);
        assert_eq!(self.balance(&slot_usdc(name, 0)), 0);
        assert_eq!(self.balance(&slot_usdc(name, 1)), 0);
    }
}

fn refused(result: Sent, reason: &str) {
    let error = result.map(|_| ()).expect_err(reason);
    assert!(
        error.contains(&format!("Error Code: {reason}")),
        "expected {reason}, got\n{error}"
    );
}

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
    assert_eq!(room.held, 75 * USDC);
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
    assert!(
        world
            .send(&admin, &[], withdraw(&admin.pubkey(), 1))
            .is_err(),
        "a room's reserve is not in the pool's account"
    );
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
    assert!(
        world.request_room_assignment("friends").is_err(),
        "a second request"
    );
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
    assert!(
        world.pay_owed("friends", 1).is_err(),
        "Ben's account is frozen"
    );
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
