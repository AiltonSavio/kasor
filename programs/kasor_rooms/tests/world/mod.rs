//! The funded room's test VM and its helpers, shared by the test files.
#![allow(dead_code, unused_imports)]
pub mod battle;
#[allow(dead_code)]
#[path = "../../../kasor/tests/common/svm.rs"]
pub mod svm;

pub use anchor_lang::{
    prelude::Pubkey, solana_program::bpf_loader_upgradeable, AccountDeserialize, InstructionData,
    ToAccountMetas,
};
pub use anchor_spl::associated_token::get_associated_token_address;
pub use kasor_rooms::{
    pool::{MysteryPool, PoolSettings, POOL_SEED, POOL_USDC_SEED},
    room::{
        Mode, Parties, Room, RoomState, SlotState, ASSIGNMENT_SECS, JOIN_SECS, ORDER_SECS,
        REQUEST_SECS, ROOM_SEED, ROOM_VAULT_SEED, SLOT_LIMIT_SECS, SLOT_SEED,
    },
    terms::KIND_FUNDED,
    vrf, Allocation, Pack, State, ALLOCATION_SEED,
};
pub use solana_sdk::{
    account::Account,
    clock::Clock,
    compute_budget::ComputeBudgetInstruction,
    instruction::{AccountMeta, Instruction},
    message::Message,
    signature::{Keypair, Signer},
    system_program, sysvar,
    transaction::Transaction,
};
pub use std::{path::PathBuf, str::FromStr};
pub use svm::Svm;

pub const NOW: i64 = 1_795_000_000;
pub const USDC: u64 = 1_000_000;
pub const ENTRY: u64 = 37_500_000;
pub const PRICES: [u64; 2] = [25 * USDC, 50 * USDC];
pub const EVEN: [u8; 32] = [0xfe; 32];
pub const ODD: [u8; 32] = [0x01; 32];
pub const COLLECTION: &str = "CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac";
pub const CORE_PROGRAM: &str = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
pub const USDC_MINT: &str = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
pub const VAULT_TREASURY: &str = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";
pub const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
pub const ED25519_PROGRAM: &str = "Ed25519SigVerify111111111111111111111111111";
pub const MEMOS: [&str; 2] = [
    "cc-5f90fd5e-f32d-402e-b013-55a3aa701628:open:v22564:c5ca6f57e371cb40282a94ac96bd9b30fea3e4c6daba68dce47adcd55f31f460e",
    "cc-703ff63a-ddd5-49d9-9e58-e6ea94db6985:open:v22598:cfc36b872945522eb9984d42b8ff0d5dac2f086aeb7dd98d6f5a0356fb4af8c33",
];

pub fn pk(text: &str) -> Pubkey {
    Pubkey::from_str(text).expect("an address")
}

pub fn lending_fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../kasor/tests/fixtures")
}

pub fn built_program(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/deploy")
        .join(format!("{name}.so"));
    std::fs::read(&path)
        .unwrap_or_else(|_| panic!("run ./scripts/build.sh first: {}", path.display()))
}

pub fn fixture_account(name: &str) -> Account {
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

pub fn code(text: &str) -> [u8; 32] {
    let mut padded = [0; 32];
    padded[..text.len()].copy_from_slice(text.as_bytes());
    padded
}

pub fn packs() -> [Pack; 2] {
    packs_priced(PRICES)
}

pub fn packs_priced(prices: [u64; 2]) -> [Pack; 2] {
    [
        Pack {
            code: code("eionepiece_25"),
            price: prices[0],
        },
        Pack {
            code: code("eionepiece_50"),
            price: prices[1],
        },
    ]
}

pub fn room_id(name: &str) -> [u8; 32] {
    code(name)
}

pub fn pool_address() -> Pubkey {
    Pubkey::find_program_address(&[POOL_SEED], &kasor_rooms::ID).0
}

pub fn pool_usdc() -> Pubkey {
    Pubkey::find_program_address(&[POOL_USDC_SEED], &kasor_rooms::ID).0
}

pub fn room_address(name: &str) -> Pubkey {
    Pubkey::find_program_address(&[ROOM_SEED, &room_id(name)], &kasor_rooms::ID).0
}

pub fn vault_address(name: &str) -> Pubkey {
    Pubkey::find_program_address(
        &[ROOM_VAULT_SEED, room_address(name).as_ref()],
        &kasor_rooms::ID,
    )
    .0
}

pub fn slot_address(name: &str, index: u8) -> Pubkey {
    Pubkey::find_program_address(
        &[SLOT_SEED, room_address(name).as_ref(), &[index]],
        &kasor_rooms::ID,
    )
    .0
}

pub fn usdc_of(wallet: &Pubkey) -> Pubkey {
    get_associated_token_address(wallet, &pk(USDC_MINT))
}

pub fn slot_usdc(name: &str, index: u8) -> Pubkey {
    usdc_of(&slot_address(name, index))
}

pub fn allocation_address(name: &str) -> Pubkey {
    Pubkey::find_program_address(
        &[ALLOCATION_SEED, &[KIND_FUNDED], &room_id(name)],
        &kasor_rooms::ID,
    )
    .0
}

pub fn program_data() -> Pubkey {
    Pubkey::find_program_address(&[kasor_rooms::ID.as_ref()], &bpf_loader_upgradeable::id()).0
}

/// A pack message as the Vault writes it: compute limit, memo, the transfer from the buyer's USDC account, compute
/// price, with the Vault as fee payer and the buyer as second signer.
pub struct PackOrder {
    pub buyer: Pubkey,
    pub source: Pubkey,
    pub destination: Pubkey,
    pub amount: u64,
    pub memo: String,
}

impl PackOrder {
    pub fn message(&self, fee_payer: &Pubkey) -> Vec<u8> {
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

pub fn ed25519_proof(signer: &Keypair, message: &[u8]) -> Instruction {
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

pub type Sent = Result<Vec<String>, String>;

pub struct World {
    pub svm: Svm,
    pub admin: Keypair,
    pub server: Keypair,
    pub vault_signer: Keypair,
    /// Stands in for the key the Vault's buyback policy names.
    pub price_signer: Keypair,
    pub treasury: Pubkey,
    pub ana: Keypair,
    pub ben: Keypair,
    pub stranger: Keypair,
    pub rooms: Vec<String>,
    pub prices: [u64; 2],
}

impl World {
    /// Ana and Ben hold 100 USDC each and the pool holds `pool` USDC.
    pub fn new(pool: u64) -> Self {
        Self::priced(pool, PRICES)
    }

    /// A world whose rooms hold Packs of `prices`. Ana and Ben hold 100 USDC each, or one entry if that is more.
    pub fn priced(pool: u64, prices: [u64; 2]) -> Self {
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
            price_signer: Keypair::new(),
            treasury: Pubkey::new_unique(),
            ana: Keypair::new(),
            ben: Keypair::new(),
            stranger: Keypair::new(),
            rooms: Vec::new(),
            prices,
        };
        world.make_upgradeable(&rooms_program);
        world.set_policy(kasor_rooms::BUYBACK_POLICY);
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
        let funds = world.entry().max(100 * USDC);
        world.give_usdc(&world.ana.pubkey(), funds);
        world.give_usdc(&world.ben.pubkey(), funds);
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

    pub fn entry(&self) -> u64 {
        (self.prices[0] + self.prices[1]) / 2
    }

    pub fn settings(&self) -> PoolSettings {
        PoolSettings {
            parties: Parties {
                server: self.server.pubkey(),
                usdc_mint: pk(USDC_MINT),
                vault_signer: self.vault_signer.pubkey(),
                vault_treasury: pk(VAULT_TREASURY),
                collection: pk(COLLECTION),
                treasury: self.treasury,
            },
            largest_price: self.prices[1].max(250 * USDC),
            paused: false,
        }
    }

    pub fn make_upgradeable(&mut self, elf: &[u8]) {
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

    pub fn at(&mut self, now: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp = now;
        self.svm.set_sysvar(&clock);
    }

    pub fn give_usdc(&mut self, wallet: &Pubkey, amount: u64) {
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

    pub fn patch(&mut self, address: &Pubkey, change: impl FnOnce(&mut Vec<u8>)) {
        let mut account = self.svm.get_account(address).expect("an account");
        change(&mut account.data);
        self.svm.set_account(*address, account).expect("patched");
    }

    pub fn set_balance(&mut self, token: &Pubkey, amount: u64) {
        self.patch(token, |data| {
            data[64..72].copy_from_slice(&amount.to_le_bytes())
        });
    }

    pub fn balance(&self, token: &Pubkey) -> u64 {
        match self.svm.get_account(token) {
            Some(account) if account.data.len() == 165 => {
                u64::from_le_bytes(account.data[64..72].try_into().expect("8 bytes"))
            }
            _ => 0,
        }
    }

    pub fn usdc(&self, wallet: &Pubkey) -> u64 {
        self.balance(&usdc_of(wallet))
    }

    /// A Core Card of the Vault's collection at a fresh address, owned by `owner`.
    pub fn card_owned_by(&mut self, owner: &Pubkey) -> Pubkey {
        let mut card = fixture_account("card");
        card.data[1..33].copy_from_slice(&owner.to_bytes());
        let address = Pubkey::new_unique();
        self.svm.set_account(address, card).expect("a Card");
        address
    }

    pub fn card_owner(&self, card: &Pubkey) -> Pubkey {
        let data = self.svm.get_account(card).expect("the Card").data;
        Pubkey::new_from_array(data[1..33].try_into().expect("32 bytes"))
    }

    pub fn send_all(&mut self, payer: &Keypair, extra: &[&Keypair], ixs: &[Instruction]) -> Sent {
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

    pub fn send(&mut self, payer: &Keypair, extra: &[&Keypair], ix: Instruction) -> Sent {
        self.send_all(payer, extra, &[ix])
    }

    pub fn pool(&self) -> MysteryPool {
        let account = self.svm.get_account(&pool_address()).expect("the pool");
        MysteryPool::try_deserialize(&mut account.data.as_slice()).expect("a MysteryPool")
    }

    pub fn room(&self, name: &str) -> Room {
        let account = self.svm.get_account(&room_address(name)).expect("a room");
        Room::try_deserialize(&mut account.data.as_slice()).expect("a Room")
    }

    pub fn allocation(&self, name: &str) -> Allocation {
        let account = self
            .svm
            .get_account(&allocation_address(name))
            .expect("the Allocation");
        Allocation::try_deserialize(&mut account.data.as_slice()).expect("an Allocation")
    }

    /// The pool's counter is the sum of what every room's vault is recorded to hold, and each vault holds at least
    /// that, after every transaction, landed or refused.
    pub fn check_counter(&self) {
        if self.svm.get_account(&pool_address()).is_none() {
            return;
        }
        let mut held = 0;
        for name in &self.rooms {
            if self.svm.get_account(&room_address(name)).is_none() {
                continue;
            }
            let room = self.room(name);
            held += room.reserve_left;
            assert!(
                self.balance(&vault_address(name)) >= room.vault_keeps(),
                "room {name}'s vault holds less than it recorded"
            );
        }
        assert_eq!(self.pool().reserved, held, "the pool's counter drifted");
    }

    pub fn open_ix(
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
                entry: self.entry(),
                mint: Pubkey::new_from_array([7; 32]),
            }
            .data(),
        }
    }

    pub fn open_by(&mut self, name: &str, player: &Keypair) -> Sent {
        self.rooms.push(name.to_string());
        let server = self.server.insecure_clone();
        let ix = self.open_ix(
            name,
            &player.pubkey(),
            &server.pubkey(),
            packs_priced(self.prices),
        );
        self.send(&server, &[player], ix)
    }

    pub fn open(&mut self, name: &str) -> Sent {
        let ana = self.ana.insecure_clone();
        self.open_by(name, &ana)
    }

    pub fn leave(&mut self, name: &str, player: &Keypair) -> Sent {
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

    pub fn expire(&mut self, name: &str) -> Sent {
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

    pub fn join_ix(&self, name: &str, player: &Pubkey) -> Instruction {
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

    pub fn join_by(&mut self, name: &str, player: &Keypair) -> Sent {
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

    pub fn join(&mut self, name: &str) -> Sent {
        let ben = self.ben.insecure_clone();
        self.join_by(name, &ben)
    }

    pub fn order(&self, name: &str, index: u8) -> PackOrder {
        PackOrder {
            buyer: slot_address(name, index),
            source: slot_usdc(name, index),
            destination: pk(VAULT_TREASURY),
            amount: self.prices[usize::from(index)],
            memo: MEMOS[usize::from(index)].to_string(),
        }
    }

    pub fn pay_ix(&self, name: &str, index: u8, server: &Pubkey) -> Instruction {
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
    pub fn pay_with(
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

    pub fn pay(&mut self, name: &str, index: u8) -> Sent {
        let order = self.order(name, index);
        let signer = self.vault_signer.insecure_clone();
        let memo = order.memo.clone();
        self.pay_with(name, index, &order, &signer, &memo)
    }

    pub fn request_room_assignment(&mut self, name: &str) -> Sent {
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
    pub fn answer(&mut self, name: &str, randomness: [u8; 32]) -> Sent {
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

    pub fn unwind(&mut self, name: &str) -> Sent {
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

    pub fn pay_owed(&mut self, name: &str, seat: u8) -> Sent {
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

    /// The slot and the room's money, as every handover names them.
    pub fn slot_ledger(
        &self,
        name: &str,
        index: u8,
        caller: &Pubkey,
    ) -> kasor_rooms::accounts::SlotLedger {
        let assigned = self.svm.get_account(&allocation_address(name)).is_some();
        kasor_rooms::accounts::SlotLedger {
            caller: *caller,
            room: room_address(name),
            allocation: assigned.then(|| allocation_address(name)),
            slot: slot_address(name, index),
            vault: vault_address(name),
            pool: pool_address(),
            pool_usdc: pool_usdc(),
            caller_usdc: Some(usdc_of(caller)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
    }

    pub fn hand_over_accounts(
        &self,
        name: &str,
        index: u8,
        card: &Pubkey,
        caller: &Pubkey,
        recipient: &Pubkey,
    ) -> Vec<AccountMeta> {
        kasor_rooms::accounts::HandOverCore {
            ledger: self.slot_ledger(name, index, caller),
            card: *card,
            collection: pk(COLLECTION),
            recipient: *recipient,
            core_program: pk(CORE_PROGRAM),
            system_program: system_program::ID,
        }
        .to_account_metas(None)
    }

    pub fn deliver_to(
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
    pub fn deliver(&mut self, name: &str, index: u8, card: &Pubkey) -> Sent {
        let server = self.server.insecure_clone();
        let to = self.assignee(name, index);
        self.deliver_to(name, index, card, &server, &to)
    }

    pub fn swap_back(&mut self, name: &str, index: u8, card: &Pubkey, caller: &Keypair) -> Sent {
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

    pub fn release(&mut self, name: &str, index: u8, card: &Pubkey, to: &Pubkey) -> Sent {
        let server = self.server.insecure_clone();
        self.release_by(name, index, card, to, &server)
    }

    pub fn release_by(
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

    pub fn compensate(&mut self, name: &str, index: u8) -> Sent {
        let stranger = self.stranger.insecure_clone();
        self.send(
            &stranger,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::Compensate {
                    room: room_address(name),
                    allocation: self.result_account(name),
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::Compensate { index }.data(),
            },
        )
    }

    pub fn give_up(&mut self, name: &str, index: u8, assignee: &Keypair) -> Sent {
        self.send(
            assignee,
            &[],
            Instruction {
                program_id: kasor_rooms::ID,
                accounts: kasor_rooms::accounts::GiveUp {
                    assignee: assignee.pubkey(),
                    room: room_address(name),
                    allocation: self.result_account(name),
                }
                .to_account_metas(None),
                data: kasor_rooms::instruction::GiveUp { index }.data(),
            },
        )
    }

    pub fn sweep_slot(&mut self, name: &str, index: u8) -> Sent {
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

    pub fn sweep_room(&mut self, name: &str) -> Sent {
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

    pub fn set_pool(&mut self, settings: PoolSettings) -> Sent {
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
    pub fn assignee(&self, name: &str, index: u8) -> Pubkey {
        let seat = kasor_rooms::pack_of_seat(self.allocation(name).bit, index);
        self.room(name).seats[usize::from(seat)].player
    }

    /// Ana and Ben are in and the room is locked.
    pub fn locked(&mut self, name: &str) {
        self.open(name).expect("open");
        self.join(name).expect("join");
    }

    /// Both Packs are paid and the result is requested.
    pub fn requested(&mut self, name: &str) {
        self.locked(name);
        self.pay(name, 0).expect("pay 0");
        self.pay(name, 1).expect("pay 1");
        self.request_room_assignment(name).expect("request");
    }

    /// The result gave Ana the $25 Pack and Ben the $50 Pack (`EVEN`), or the reverse (`ODD`).
    pub fn assigned(&mut self, name: &str, randomness: [u8; 32]) {
        self.requested(name);
        self.answer(name, randomness).expect("the result");
        assert_eq!(self.allocation(name).state, State::Assigned);
    }

    /// Ana's USDC, Ben's USDC, the pool's USDC and what the Vault received, in whole USDC cents.
    pub fn ledger(&self) -> (u64, u64, u64, u64) {
        let cents = |amount: u64| amount / 10_000;
        (
            cents(self.usdc(&self.ana.pubkey())),
            cents(self.usdc(&self.ben.pubkey())),
            cents(self.balance(&pool_usdc())),
            cents(self.balance(&pk(VAULT_TREASURY))),
        )
    }

    /// Nothing is left in the room: its vault and both slot accounts are empty and it holds and owes nothing.
    pub fn settled(&self, name: &str) {
        let room = self.room(name);
        assert_eq!((room.reserve_left, room.owed), (0, [0, 0]));
        assert_eq!(self.balance(&vault_address(name)), 0);
        assert_eq!(self.balance(&slot_usdc(name, 0)), 0);
        assert_eq!(self.balance(&slot_usdc(name, 1)), 0);
    }
}

pub fn refused(result: Sent, reason: &str) {
    let error = result.map(|_| ()).expect_err(reason);
    assert!(
        error.contains(&format!("Error Code: {reason}")),
        "expected {reason}, got\n{error}"
    );
}
