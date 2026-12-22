//! A slot's Card that is not a Core asset, on the funded room's VM with the Card's real programs: a devnet pNFT under
//! Token Metadata and Auth Rules, a mainnet Legacy NFT, and a leaf of the Vault's devnet tree under Bubblegum. Each
//! case is a row of ADR 0026's slot table for that standard.
mod world;

use kasor_rooms::{
    room::{Card, STANDARD_COMPRESSED, STANDARD_LEGACY, STANDARD_PNFT},
    CompressedLeaf, Seat, Terms,
};
use world::*;

const TOKEN_METADATA: &str = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const AUTH_RULES: &str = "auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg";
const BUBBLEGUM: &str = "BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY";
const ACCOUNT_COMPRESSION: &str = "mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW";
const NOOP: &str = "mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3";
const TREE: &str = "CCTREEA8hbsXNCf77tUEgbHaBFV9CmgfuQWfeNXHQ34h";
const TRANSFER_V2: [u8; 8] = [0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31];
const TREE_HEADER: usize = 56;
/// Where the collection names its update authority and its permanent freeze delegate.
const COLLECTION_DELEGATES_AT: [usize; 2] = [1, 288];

fn dumped(dir: &str, file: &str) -> serde_json::Value {
    let path = lending_fixtures().join(dir).join(format!("{file}.json"));
    serde_json::from_slice(&std::fs::read(&path).expect("a fixture")).expect("json")
}

fn dumped_account(dir: &str, file: &str) -> (Pubkey, Account) {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let json = dumped(dir, file);
    (
        pk(json["pubkey"].as_str().expect("pubkey")),
        Account {
            lamports: json["lamports"].as_u64().expect("lamports"),
            data: STANDARD
                .decode(json["data"].as_str().expect("data"))
                .expect("base64"),
            owner: pk(json["owner"].as_str().expect("owner")),
            executable: false,
            rent_epoch: 0,
        },
    )
}

fn program(dir: &str, file: &str) -> Vec<u8> {
    std::fs::read(lending_fixtures().join(dir).join(file)).expect("a program")
}

fn token_record(mint: &Pubkey, token: &Pubkey) -> Pubkey {
    let tm = pk(TOKEN_METADATA);
    Pubkey::find_program_address(
        &[
            b"metadata",
            tm.as_ref(),
            mint.as_ref(),
            b"token_record",
            token.as_ref(),
        ],
        &tm,
    )
    .0
}

fn budget() -> Instruction {
    ComputeBudgetInstruction::set_compute_unit_limit(1_400_000)
}

/// A pNFT or a Legacy NFT: its mint, Metadata, MasterEdition and the rule set it names.
#[derive(Clone, Copy)]
struct Nft {
    mint: Pubkey,
    metadata: Pubkey,
    edition: Pubkey,
    rule_set: Option<Pubkey>,
}

/// A compressed Card as the DAS API describes it: its leaf and its proof below the canopy.
#[derive(Clone)]
struct Leaf {
    id: Pubkey,
    owner: Pubkey,
    delegate: Pubkey,
    nonce: u64,
    index: u32,
    data_hash: [u8; 32],
    creator_hash: [u8; 32],
    asset_data_hash: [u8; 32],
    flags: u8,
    proof: Vec<Pubkey>,
}

fn tree_config() -> Pubkey {
    Pubkey::find_program_address(&[pk(TREE).as_ref()], &pk(BUBBLEGUM)).0
}

impl World {
    fn set_token(&mut self, mint: &Pubkey, owner: &Pubkey, held_at: &Pubkey, amount: u64) {
        let mut data = vec![0u8; 165];
        data[0..32].copy_from_slice(&mint.to_bytes());
        data[32..64].copy_from_slice(&owner.to_bytes());
        data[64..72].copy_from_slice(&amount.to_le_bytes());
        data[108] = 1;
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        let account = Account {
            lamports,
            data,
            owner: anchor_spl::token::ID,
            executable: false,
            rent_epoch: 0,
        };
        self.svm.set_account(*held_at, account).expect("a token");
    }

    /// Whether `wallet`'s own token account holds the NFT.
    fn holds(&self, wallet: &Pubkey, nft: &Nft) -> bool {
        let Some(token) = self
            .svm
            .get_account(&get_associated_token_address(wallet, &nft.mint))
        else {
            return false;
        };
        token.owner == anchor_spl::token::ID
            && token.data[0..32] == nft.mint.to_bytes()
            && token.data[32..64] == wallet.to_bytes()
            && token.data[64..72] == 1u64.to_le_bytes()
    }

    /// A token account at `wallet`'s address for the NFT that another wallet owns: the transfer cannot use it.
    fn block(&mut self, wallet: &Pubkey, nft: &Nft) {
        let stranger = self.stranger.pubkey();
        let at = get_associated_token_address(wallet, &nft.mint);
        self.set_token(&nft.mint, &stranger, &at, 0);
    }

    /// The real Token Metadata and Auth Rules, and the devnet Collector Crypt pNFT with its Foundation rule set and a
    /// clean TokenRecord in `owner`'s token account, as the Vault delivers it.
    fn pnft_at(&mut self, owner: &Pubkey) -> Nft {
        self.svm.add_program(
            pk(TOKEN_METADATA),
            &program("pnft", "mpl_token_metadata.devnet.so"),
        );
        self.svm.add_program(
            pk(AUTH_RULES),
            &program("pnft", "mpl_token_auth_rules.devnet.so"),
        );
        let (mint, mint_account) = dumped_account("pnft", "pnft_mint.devnet");
        let (metadata, metadata_account) = dumped_account("pnft", "pnft_metadata.devnet");
        let (edition, edition_account) = dumped_account("pnft", "pnft_master_edition.devnet");
        let (_, mut token) = dumped_account("pnft", "pnft_token_account.devnet");
        let (_, record) = dumped_account("pnft", "pnft_token_record.devnet");
        let (rule_set, rule_set_account) = dumped_account("pnft", "rule_set.devnet");
        token.data[32..64].copy_from_slice(owner.as_ref());
        let held_at = get_associated_token_address(owner, &mint);
        for (key, account) in [
            (mint, mint_account),
            (metadata, metadata_account),
            (edition, edition_account),
            (held_at, token),
            (token_record(&mint, &held_at), record),
            (rule_set, rule_set_account),
        ] {
            self.svm.set_account(key, account).expect("a pNFT account");
        }
        Nft {
            mint,
            metadata,
            edition,
            rule_set: Some(rule_set),
        }
    }

    /// The mainnet Token Metadata and a mainnet Collector Crypt Legacy NFT in `owner`'s token account.
    fn legacy_at(&mut self, owner: &Pubkey) -> Nft {
        self.svm.add_program(
            pk(TOKEN_METADATA),
            &program("legacy", "mpl_token_metadata.mainnet.so"),
        );
        let mut keys = Vec::new();
        for file in [
            "legacy_mint",
            "legacy_metadata",
            "legacy_edition",
            "collection_mint",
            "collection_metadata",
            "collection_edition",
        ] {
            let (key, account) = dumped_account("legacy", &format!("{file}.mainnet"));
            self.svm
                .set_account(key, account)
                .expect("a Legacy account");
            keys.push(key);
        }
        let nft = Nft {
            mint: keys[0],
            metadata: keys[1],
            edition: keys[2],
            rule_set: None,
        };
        let held_at = get_associated_token_address(owner, &nft.mint);
        self.set_token(&nft.mint, owner, &held_at, 1);
        nft
    }

    fn slot_pnft(&self, name: &str, index: u8, nft: &Nft) -> kasor_rooms::accounts::SlotPnft {
        let slot_token = get_associated_token_address(&slot_address(name, index), &nft.mint);
        kasor_rooms::accounts::SlotPnft {
            card: nft.mint,
            metadata: nft.metadata,
            edition: nft.edition,
            slot_token,
            slot_record: token_record(&nft.mint, &slot_token),
            rule_set: nft.rule_set,
        }
    }

    /// One of the pNFT steps that move the Card, by `caller` to `to`.
    fn pnft(
        &mut self,
        name: &str,
        index: u8,
        nft: &Nft,
        caller: &Keypair,
        to: &Pubkey,
        data: Vec<u8>,
    ) -> Sent {
        let recipient_token = get_associated_token_address(to, &nft.mint);
        let accounts = kasor_rooms::accounts::HandOverPnft {
            ledger: self.slot_ledger(name, index, &caller.pubkey()),
            pnft: self.slot_pnft(name, index, nft),
            recipient: *to,
            recipient_token,
            recipient_record: token_record(&nft.mint, &recipient_token),
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
            sysvar_instructions: sysvar::instructions::ID,
            token_metadata_program: pk(TOKEN_METADATA),
            auth_rules_program: pk(AUTH_RULES),
        }
        .to_account_metas(None);
        let step = Instruction {
            program_id: kasor_rooms::ID,
            accounts,
            data,
        };
        self.send_all(caller, &[], &[budget(), step])
    }

    fn hold_pnft(&mut self, name: &str, index: u8, nft: &Nft, caller: &Keypair) -> Sent {
        let accounts = kasor_rooms::accounts::HoldPnft {
            ledger: self.slot_ledger(name, index, &caller.pubkey()),
            pnft: self.slot_pnft(name, index, nft),
        }
        .to_account_metas(None);
        let step = Instruction {
            program_id: kasor_rooms::ID,
            accounts,
            data: kasor_rooms::instruction::HoldPnft { index }.data(),
        };
        self.send_all(caller, &[], &[budget(), step])
    }

    fn slot_legacy(&self, name: &str, index: u8, nft: &Nft) -> kasor_rooms::accounts::SlotLegacy {
        kasor_rooms::accounts::SlotLegacy {
            card: nft.mint,
            metadata: nft.metadata,
            edition: nft.edition,
            slot_token: get_associated_token_address(&slot_address(name, index), &nft.mint),
        }
    }

    /// One of the Legacy steps that move the Card, by `caller` to `to`.
    fn legacy(
        &mut self,
        name: &str,
        index: u8,
        nft: &Nft,
        caller: &Keypair,
        to: &Pubkey,
        data: Vec<u8>,
    ) -> Sent {
        let accounts = kasor_rooms::accounts::HandOverLegacy {
            ledger: self.slot_ledger(name, index, &caller.pubkey()),
            legacy: self.slot_legacy(name, index, nft),
            recipient: *to,
            recipient_token: get_associated_token_address(to, &nft.mint),
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
            sysvar_instructions: sysvar::instructions::ID,
            token_metadata_program: pk(TOKEN_METADATA),
        }
        .to_account_metas(None);
        let step = Instruction {
            program_id: kasor_rooms::ID,
            accounts,
            data,
        };
        self.send_all(caller, &[], &[budget(), step])
    }

    fn hold_legacy(&mut self, name: &str, index: u8, nft: &Nft, caller: &Keypair) -> Sent {
        let accounts = kasor_rooms::accounts::HoldLegacy {
            ledger: self.slot_ledger(name, index, &caller.pubkey()),
            legacy: self.slot_legacy(name, index, nft),
        }
        .to_account_metas(None);
        let step = Instruction {
            program_id: kasor_rooms::ID,
            accounts,
            data: kasor_rooms::instruction::HoldLegacy { index }.data(),
        };
        self.send_all(caller, &[], &[budget(), step])
    }

    /// Bubblegum, account compression and noop, with the Vault's devnet tree and its collection. Returns the key that
    /// stands in for Collector Crypt's permanent transfer delegate, which delivers a leaf.
    fn use_compressed(&mut self) -> Keypair {
        for (id, file) in [
            (BUBBLEGUM, "mpl_bubblegum.so"),
            (ACCOUNT_COMPRESSION, "mpl_account_compression.so"),
            (NOOP, "mpl_noop.so"),
        ] {
            self.svm.add_program(pk(id), &program("cnft", file));
        }
        let delegate = Keypair::new();
        self.svm
            .airdrop(&delegate.pubkey(), 1_000_000_000)
            .expect("SOL");
        for name in ["tree", "tree_config", "collection"] {
            let (address, mut account) = dumped_account("cnft", name);
            account.lamports = account.lamports.max(
                self.svm
                    .minimum_balance_for_rent_exemption(account.data.len()),
            );
            if name == "collection" {
                for at in COLLECTION_DELEGATES_AT {
                    account.data[at..at + 32].copy_from_slice(delegate.pubkey().as_ref());
                }
            }
            self.svm.set_account(address, account).expect("a fixture");
        }
        delegate
    }

    fn tree_depths(&self) -> (usize, usize) {
        let d = self.svm.get_account(&pk(TREE)).expect("the tree").data;
        let buffer = u32::from_le_bytes(d[2..6].try_into().expect("4 bytes")) as usize;
        let depth = u32::from_le_bytes(d[6..10].try_into().expect("4 bytes")) as usize;
        let canopy_bytes = d.len() - TREE_HEADER - (24 + (buffer + 1) * (40 + 32 * depth));
        let canopy = ((canopy_bytes / 32 + 2) as f64).log2() as usize - 1;
        (depth, canopy)
    }

    fn tree_root(&self) -> [u8; 32] {
        let (depth, _) = self.tree_depths();
        let d = self.svm.get_account(&pk(TREE)).expect("the tree").data;
        let active = u64::from_le_bytes(
            d[TREE_HEADER + 8..TREE_HEADER + 16]
                .try_into()
                .expect("8 bytes"),
        ) as usize;
        let at = TREE_HEADER + 24 + active * (40 + 32 * depth);
        d[at..at + 32].try_into().expect("32 bytes")
    }

    /// Leaf 161 (`asset`) or its neighbour, leaf 162 (`asset2`), as dumped from devnet.
    fn dumped_leaf(&self, file: &str) -> Leaf {
        let a = dumped("cnft", file);
        let c = &a["compression"];
        let key = |v: &serde_json::Value| pk(v.as_str().expect("an address"));
        let (depth, canopy) = self.tree_depths();
        let owner = key(&a["owner"]);
        Leaf {
            id: key(&a["id"]),
            owner,
            delegate: a["delegate"].as_str().map_or(owner, pk),
            nonce: c["leaf_id"].as_u64().expect("leaf_id"),
            index: (a["node_index"].as_u64().expect("node_index") - (1u64 << depth)) as u32,
            data_hash: key(&c["data_hash"]).to_bytes(),
            creator_hash: key(&c["creator_hash"]).to_bytes(),
            asset_data_hash: key(&c["asset_data_hash"]).to_bytes(),
            flags: c["flags"].as_u64().expect("flags") as u8,
            proof: a["proof"]
                .as_array()
                .expect("proof")
                .iter()
                .take(depth - canopy)
                .map(key)
                .collect(),
        }
    }

    /// Collector Crypt's delivery of `leaf` to `to`, by its permanent transfer delegate.
    fn vault_delivers(&mut self, delegate: &Keypair, leaf: &Leaf, to: &Pubkey) -> Leaf {
        let mut data = TRANSFER_V2.to_vec();
        data.extend_from_slice(&self.tree_root());
        data.extend_from_slice(&leaf.data_hash);
        data.extend_from_slice(&leaf.creator_hash);
        data.push(1);
        data.extend_from_slice(&leaf.asset_data_hash);
        data.extend_from_slice(&[1, leaf.flags]);
        data.extend_from_slice(&leaf.nonce.to_le_bytes());
        data.extend_from_slice(&leaf.index.to_le_bytes());
        let mut accounts = vec![
            AccountMeta::new(tree_config(), false),
            AccountMeta::new(delegate.pubkey(), true),
            AccountMeta::new_readonly(delegate.pubkey(), true),
            AccountMeta::new_readonly(leaf.owner, false),
            AccountMeta::new_readonly(leaf.delegate, false),
            AccountMeta::new_readonly(*to, false),
            AccountMeta::new(pk(TREE), false),
            AccountMeta::new_readonly(pk(COLLECTION), false),
            AccountMeta::new_readonly(pk(NOOP), false),
            AccountMeta::new_readonly(pk(ACCOUNT_COMPRESSION), false),
            AccountMeta::new_readonly(system_program::ID, false),
        ];
        accounts.extend(
            leaf.proof
                .iter()
                .map(|node| AccountMeta::new_readonly(*node, false)),
        );
        let transfer = Instruction {
            program_id: pk(BUBBLEGUM),
            accounts,
            data,
        };
        self.send_all(delegate, &[], &[budget(), transfer])
            .expect("the Vault's delegate moves the leaf");
        Leaf {
            owner: *to,
            delegate: *to,
            ..leaf.clone()
        }
    }

    fn leaf_now(&self, leaf: &Leaf) -> CompressedLeaf {
        CompressedLeaf {
            root: self.tree_root(),
            data_hash: leaf.data_hash,
            creator_hash: leaf.creator_hash,
            asset_data_hash: leaf.asset_data_hash,
            flags: leaf.flags,
            nonce: leaf.nonce,
            index: leaf.index,
        }
    }

    /// One of the compressed steps, by `caller` to `to`, naming the Vault's tree and collection and the leaf's
    /// delegate.
    fn compressed(
        &mut self,
        name: &str,
        index: u8,
        leaf: &Leaf,
        caller: &Keypair,
        to: &Pubkey,
        data: Vec<u8>,
    ) -> Sent {
        self.compressed_naming(name, index, leaf, caller, to, data, |_| {})
    }

    /// The same step with some of its accounts swapped by `change`.
    #[allow(clippy::too_many_arguments)]
    fn compressed_naming(
        &mut self,
        name: &str,
        index: u8,
        leaf: &Leaf,
        caller: &Keypair,
        to: &Pubkey,
        data: Vec<u8>,
        change: impl FnOnce(&mut kasor_rooms::accounts::HandOverCompressed),
    ) -> Sent {
        let mut named = kasor_rooms::accounts::HandOverCompressed {
            ledger: self.slot_ledger(name, index, &caller.pubkey()),
            recipient: *to,
            leaf_delegate: leaf.delegate,
            tree_config: tree_config(),
            merkle_tree: pk(TREE),
            collection: pk(COLLECTION),
            system_program: system_program::ID,
            bubblegum_program: pk(BUBBLEGUM),
            compression_program: pk(ACCOUNT_COMPRESSION),
            log_wrapper: pk(NOOP),
        };
        change(&mut named);
        let mut accounts = named.to_account_metas(None);
        accounts.extend(
            leaf.proof
                .iter()
                .map(|node| AccountMeta::new_readonly(*node, false)),
        );
        let step = Instruction {
            program_id: kasor_rooms::ID,
            accounts,
            data,
        };
        self.send_all(caller, &[], &[budget(), step])
    }

    /// Whether the tree holds `leaf` as owned by `who` with no delegate: the Vault's delegate can move exactly that
    /// leaf, and nothing lands.
    fn leaf_owned_by(&self, delegate: &Keypair, leaf: &Leaf, who: &Pubkey) -> bool {
        let mut probe = Self::probe(self, delegate, leaf, who);
        probe.message.recent_blockhash = self.svm.latest_blockhash();
        self.svm.simulates(probe)
    }

    fn probe(&self, delegate: &Keypair, leaf: &Leaf, who: &Pubkey) -> Transaction {
        let held = Leaf {
            owner: *who,
            delegate: *who,
            ..leaf.clone()
        };
        let mut data = TRANSFER_V2.to_vec();
        data.extend_from_slice(&self.tree_root());
        data.extend_from_slice(&held.data_hash);
        data.extend_from_slice(&held.creator_hash);
        data.push(1);
        data.extend_from_slice(&held.asset_data_hash);
        data.extend_from_slice(&[1, held.flags]);
        data.extend_from_slice(&held.nonce.to_le_bytes());
        data.extend_from_slice(&held.index.to_le_bytes());
        let mut accounts = vec![
            AccountMeta::new(tree_config(), false),
            AccountMeta::new(delegate.pubkey(), true),
            AccountMeta::new_readonly(delegate.pubkey(), true),
            AccountMeta::new_readonly(held.owner, false),
            AccountMeta::new_readonly(held.delegate, false),
            AccountMeta::new_readonly(delegate.pubkey(), false),
            AccountMeta::new(pk(TREE), false),
            AccountMeta::new_readonly(pk(COLLECTION), false),
            AccountMeta::new_readonly(pk(NOOP), false),
            AccountMeta::new_readonly(pk(ACCOUNT_COMPRESSION), false),
            AccountMeta::new_readonly(system_program::ID, false),
        ];
        accounts.extend(
            held.proof
                .iter()
                .map(|node| AccountMeta::new_readonly(*node, false)),
        );
        let transfer = Instruction {
            program_id: pk(BUBBLEGUM),
            accounts,
            data,
        };
        Transaction::new_signed_with_payer(
            &[budget(), transfer],
            Some(&delegate.pubkey()),
            &[delegate],
            self.svm.latest_blockhash(),
        )
    }

    /// The room is assigned with Ana on the $25 Pack; a Core Card settles slot 1 for Ben, so the case is about slot 0.
    fn ana_waits_for_slot_0(&mut self, name: &str) -> Pubkey {
        self.assigned(name, EVEN);
        let other = self.card_owned_by(&slot_address(name, 1));
        self.deliver(name, 1, &other).expect("slot 1's Core Card");
        self.ana.pubkey()
    }

    /// Slot 0 was compensated at its limit and Ana was paid its price.
    fn ana_was_compensated(&mut self, name: &str) {
        let limit = self.room(name).slots[0].limit;
        self.at(limit + 1);
        self.compensate(name, 0).expect("compensate");
        self.pay_owed(name, 0).expect("Ana's 25");
    }

    /// The room was unwound with both Packs paid: nobody is assigned either Card.
    fn unwound_with_paid_packs(&mut self, name: &str) {
        self.requested(name);
        let cutoff = self.allocation(name).terms.cutoff;
        self.at(cutoff + 1);
        self.unwind(name).expect("unwind");
    }
}

#[test]
fn a_pnft_goes_to_its_assignee_in_one_step_and_the_pool_is_whole() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let slot = slot_address("friends", 0);
    let nft = world.pnft_at(&slot);
    let (server, stranger) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
    );
    let deliver = || kasor_rooms::instruction::DeliverPnft { index: 0 }.data();

    refused(
        world.pnft("friends", 0, &nft, &stranger, &ana, deliver()),
        "NotServerOrAssignee",
    );
    refused(
        world.pnft("friends", 0, &nft, &server, &stranger.pubkey(), deliver()),
        "WrongRecipient",
    );
    world
        .pnft("friends", 0, &nft, &server, &ana, deliver())
        .expect("deliver the pNFT");

    assert!(world.holds(&ana, &nft));
    let slot_token = get_associated_token_address(&slot, &nft.mint);
    assert!(world.svm.get_account(&slot_token).is_none());
    assert!(world
        .svm
        .get_account(&token_record(&nft.mint, &slot_token))
        .is_none());
    let kept = world.room("friends").slots[0];
    assert_eq!(
        (kept.state, kept.standard, kept.card),
        (SlotState::Delivered, STANDARD_PNFT, nft.mint)
    );
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));
    world.settled("friends");
    refused(
        world.pnft("friends", 0, &nft, &server, &ana, deliver()),
        "CardNotInSlot",
    );
}

#[test]
fn a_pnft_its_assignee_blocks_is_held_for_them_and_never_pays_cash() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let slot = slot_address("friends", 0);
    let nft = world.pnft_at(&slot);
    world.block(&ana, &nft);
    let (server, stranger, ana_key) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
        world.ana.insecure_clone(),
    );
    let deliver = || kasor_rooms::instruction::DeliverPnft { index: 0 }.data();
    let send = || kasor_rooms::instruction::SendPnft { index: 0 }.data();

    refused(
        world.pnft("friends", 0, &nft, &server, &ana, deliver()),
        "RecipientAccountUnusable",
    );
    refused(
        world.pnft("friends", 0, &nft, &server, &ana, send()),
        "SlotNotHeld",
    );
    refused(
        world.hold_pnft("friends", 0, &nft, &stranger),
        "NotServerOrAssignee",
    );
    world
        .hold_pnft("friends", 0, &nft, &server)
        .expect("hold the pNFT");

    let kept = world.room("friends").slots[0];
    assert_eq!(
        (kept.state, kept.standard, kept.card),
        (SlotState::Held, STANDARD_PNFT, nft.mint)
    );
    assert!(world.holds(&slot, &nft));
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));

    world.at(kept.limit + 1);
    refused(world.compensate("friends", 0), "SlotNotPaid");
    refused(world.hold_pnft("friends", 0, &nft, &server), "SlotNotPaid");
    refused(
        world.pnft("friends", 0, &nft, &server, &ana, deliver()),
        "SlotNotPaid",
    );
    refused(
        world.pnft("friends", 0, &nft, &stranger, &ana, send()),
        "RecipientAccountUnusable",
    );
    let other_wallet = Pubkey::new_unique();
    refused(
        world.pnft("friends", 0, &nft, &stranger, &other_wallet, send()),
        "WrongRecipient",
    );
    world
        .pnft("friends", 0, &nft, &ana_key, &other_wallet, send())
        .expect("Ana names another wallet of hers");

    assert!(world.holds(&other_wallet, &nft) && !world.holds(&slot, &nft));
    assert_eq!(world.room("friends").slots[0].state, SlotState::Delivered);
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));
    world.settled("friends");
}

#[test]
fn anyone_sends_a_held_pnft_once_its_assignee_clears_their_account() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let nft = world.pnft_at(&slot_address("friends", 0));
    world.block(&ana, &nft);
    let (stranger, ana_key) = (world.stranger.insecure_clone(), world.ana.insecure_clone());
    world
        .hold_pnft("friends", 0, &nft, &ana_key)
        .expect("the assignee may hold it too");

    let blocked = get_associated_token_address(&ana, &nft.mint);
    world.set_token(&nft.mint, &ana, &blocked, 0);
    world
        .pnft(
            "friends",
            0,
            &nft,
            &stranger,
            &ana,
            kasor_rooms::instruction::SendPnft { index: 0 }.data(),
        )
        .expect("anyone sends it");
    assert!(world.holds(&ana, &nft));
}

#[test]
fn a_pnft_is_not_held_after_its_slots_limit_or_before_the_result() {
    let mut world = World::new(300 * USDC);
    world.requested("friends");
    let nft = world.pnft_at(&slot_address("friends", 0));
    let server = world.server.insecure_clone();
    refused(world.hold_pnft("friends", 0, &nft, &server), "NotAssigned");

    world.answer("friends", EVEN).expect("the result");
    let limit = world.room("friends").slots[0].limit;
    world.at(limit + 1);
    refused(world.hold_pnft("friends", 0, &nft, &server), "PastLimit");
}

#[test]
fn a_late_pnft_is_swapped_back_for_the_price_by_its_compensated_assignee() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    world.ana_was_compensated("friends");
    assert_eq!(world.ledger(), (8_750, 6_250, 27_500, 7_500));
    let nft = world.pnft_at(&slot_address("friends", 0));
    let (ana_key, ben_key) = (world.ana.insecure_clone(), world.ben.insecure_clone());
    let swap = || kasor_rooms::instruction::SwapBackPnft { index: 0 }.data();

    refused(
        world.pnft("friends", 0, &nft, &ben_key, &ben_key.pubkey(), swap()),
        "NotThisSeat",
    );
    world
        .pnft("friends", 0, &nft, &ana_key, &ana, swap())
        .expect("swap back");
    assert!(world.holds(&ana, &nft));
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));
    world.settled("friends");
}

#[test]
fn a_pnft_nobody_is_assigned_goes_to_kasors_treasury_by_the_server_alone() {
    let mut world = World::new(300 * USDC);
    world.unwound_with_paid_packs("friends");
    let nft = world.pnft_at(&slot_address("friends", 0));
    let (server, stranger, treasury) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
        world.treasury,
    );
    let release = || kasor_rooms::instruction::ReleasePnft { index: 0 }.data();

    refused(
        world.pnft("friends", 0, &nft, &stranger, &treasury, release()),
        "NotTheServer",
    );
    refused(
        world.pnft("friends", 0, &nft, &server, &server.pubkey(), release()),
        "WrongRecipient",
    );
    world
        .pnft("friends", 0, &nft, &server, &treasury, release())
        .expect("release");
    assert!(world.holds(&treasury, &nft));
    let kept = world.room("friends").slots[0];
    assert_eq!(
        (kept.state, kept.standard),
        (SlotState::Released, STANDARD_PNFT)
    );
}

#[test]
fn a_legacy_nft_goes_to_its_assignee_in_one_step_and_the_pool_is_whole() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let slot = slot_address("friends", 0);
    let nft = world.legacy_at(&slot);
    let (server, stranger) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
    );
    let deliver = || kasor_rooms::instruction::DeliverLegacy { index: 0 }.data();

    refused(
        world.legacy("friends", 0, &nft, &stranger, &ana, deliver()),
        "NotServerOrAssignee",
    );
    refused(
        world.legacy("friends", 0, &nft, &server, &stranger.pubkey(), deliver()),
        "WrongRecipient",
    );
    world
        .legacy("friends", 0, &nft, &server, &ana, deliver())
        .expect("deliver the Legacy NFT");

    assert!(world.holds(&ana, &nft) && !world.holds(&slot, &nft));
    let kept = world.room("friends").slots[0];
    assert_eq!(
        (kept.state, kept.standard, kept.card),
        (SlotState::Delivered, STANDARD_LEGACY, nft.mint)
    );
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));
    world.settled("friends");
}

#[test]
fn a_legacy_nft_its_assignee_blocks_is_held_then_sent_where_they_say() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let slot = slot_address("friends", 0);
    let nft = world.legacy_at(&slot);
    world.block(&ana, &nft);
    let (server, stranger, ana_key) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
        world.ana.insecure_clone(),
    );
    let send = || kasor_rooms::instruction::SendLegacy { index: 0 }.data();

    refused(
        world.legacy(
            "friends",
            0,
            &nft,
            &server,
            &ana,
            kasor_rooms::instruction::DeliverLegacy { index: 0 }.data(),
        ),
        "RecipientAccountUnusable",
    );
    refused(
        world.hold_legacy("friends", 0, &nft, &stranger),
        "NotServerOrAssignee",
    );
    world
        .hold_legacy("friends", 0, &nft, &server)
        .expect("hold the Legacy NFT");
    let kept = world.room("friends").slots[0];
    assert_eq!(
        (kept.state, kept.standard, kept.card),
        (SlotState::Held, STANDARD_LEGACY, nft.mint)
    );
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));

    world.at(kept.limit + 1);
    refused(world.compensate("friends", 0), "SlotNotPaid");
    let other_wallet = Pubkey::new_unique();
    refused(
        world.legacy("friends", 0, &nft, &stranger, &other_wallet, send()),
        "WrongRecipient",
    );
    world
        .legacy("friends", 0, &nft, &ana_key, &other_wallet, send())
        .expect("Ana names another wallet of hers");
    assert!(world.holds(&other_wallet, &nft) && !world.holds(&slot, &nft));
    world.settled("friends");
}

#[test]
fn a_late_legacy_nft_is_swapped_back_and_an_unassigned_one_goes_to_the_treasury() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    world.ana_was_compensated("friends");
    let nft = world.legacy_at(&slot_address("friends", 0));
    let ana_key = world.ana.insecure_clone();
    world
        .legacy(
            "friends",
            0,
            &nft,
            &ana_key,
            &ana,
            kasor_rooms::instruction::SwapBackLegacy { index: 0 }.data(),
        )
        .expect("swap back");
    assert!(world.holds(&ana, &nft));
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));

    let mut world = World::new(300 * USDC);
    world.unwound_with_paid_packs("friends");
    let nft = world.legacy_at(&slot_address("friends", 1));
    let (server, stranger, treasury) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
        world.treasury,
    );
    let release = || kasor_rooms::instruction::ReleaseLegacy { index: 1 }.data();
    refused(
        world.legacy("friends", 1, &nft, &stranger, &treasury, release()),
        "NotTheServer",
    );
    world
        .legacy("friends", 1, &nft, &server, &treasury, release())
        .expect("release");
    assert!(world.holds(&treasury, &nft));
}

#[test]
fn a_compressed_card_goes_to_its_assignee_in_one_step_and_the_pool_is_whole() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let vault = world.use_compressed();
    let slot = slot_address("friends", 0);
    let dumped = world.dumped_leaf("asset");
    let leaf = world.vault_delivers(&vault, &dumped, &slot);
    let (server, stranger) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
    );
    let deliver = |world: &World| {
        kasor_rooms::instruction::DeliverCompressed {
            index: 0,
            leaf: world.leaf_now(&leaf),
        }
        .data()
    };

    let step = deliver(&world);
    refused(
        world.compressed("friends", 0, &leaf, &stranger, &ana, step),
        "NotServerOrAssignee",
    );
    let step = deliver(&world);
    refused(
        world.compressed("friends", 0, &leaf, &server, &stranger.pubkey(), step),
        "WrongRecipient",
    );
    let listed = Leaf {
        delegate: stranger.pubkey(),
        ..leaf.clone()
    };
    let step = deliver(&world);
    refused(
        world.compressed("friends", 0, &listed, &server, &ana, step),
        "CardNotInSlot",
    );
    let step = deliver(&world);
    world
        .compressed("friends", 0, &leaf, &server, &ana, step)
        .expect("deliver the compressed Card");

    assert!(world.leaf_owned_by(&vault, &leaf, &ana));
    assert!(!world.leaf_owned_by(&vault, &leaf, &slot));
    let kept = world.room("friends").slots[0];
    assert_eq!(
        (kept.state, kept.standard, kept.card),
        (SlotState::Delivered, STANDARD_COMPRESSED, leaf.id)
    );
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));
    world.settled("friends");
}

#[test]
fn a_compressed_card_the_slot_does_not_own_is_never_handed_over() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let vault = world.use_compressed();
    let slot = slot_address("friends", 0);
    let dumped = world.dumped_leaf("asset");
    let elsewhere = world.vault_delivers(&vault, &dumped, &world.stranger.pubkey());
    let claimed = Leaf {
        owner: slot,
        delegate: slot,
        ..elsewhere
    };
    let server = world.server.insecure_clone();
    let step = kasor_rooms::instruction::DeliverCompressed {
        index: 0,
        leaf: world.leaf_now(&claimed),
    }
    .data();
    let error = world
        .compressed("friends", 0, &claimed, &server, &ana, step)
        .expect_err("the tree does not hold that leaf");
    assert!(
        error.contains(&format!(
            "Program {ACCOUNT_COMPRESSION} failed: custom program error: 0x1771"
        )),
        "expected account compression to refuse the leaf, got\n{error}"
    );
    assert_eq!(world.room("friends").slots[0].state, SlotState::Paid);
    assert!(world.leaf_owned_by(&vault, &claimed, &world.stranger.pubkey()));
}

#[test]
fn a_late_compressed_card_is_swapped_back_and_an_unassigned_one_goes_to_the_treasury() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    world.ana_was_compensated("friends");
    let vault = world.use_compressed();
    let dumped = world.dumped_leaf("asset");
    let leaf = world.vault_delivers(&vault, &dumped, &slot_address("friends", 0));
    let ana_key = world.ana.insecure_clone();
    let step = kasor_rooms::instruction::SwapBackCompressed {
        index: 0,
        leaf: world.leaf_now(&leaf),
    }
    .data();
    world
        .compressed("friends", 0, &leaf, &ana_key, &ana, step)
        .expect("swap back");
    assert!(world.leaf_owned_by(&vault, &leaf, &ana));
    assert_eq!(world.ledger(), (6_250, 6_250, 30_000, 7_500));

    let mut world = World::new(300 * USDC);
    world.unwound_with_paid_packs("friends");
    let vault = world.use_compressed();
    let dumped = world.dumped_leaf("asset");
    let leaf = world.vault_delivers(&vault, &dumped, &slot_address("friends", 1));
    let (server, stranger, treasury) = (
        world.server.insecure_clone(),
        world.stranger.insecure_clone(),
        world.treasury,
    );
    let release = |world: &World| {
        kasor_rooms::instruction::ReleaseCompressed {
            index: 1,
            leaf: world.leaf_now(&leaf),
        }
        .data()
    };
    let step = release(&world);
    refused(
        world.compressed("friends", 1, &leaf, &stranger, &treasury, step),
        "NotTheServer",
    );
    let step = release(&world);
    world
        .compressed("friends", 1, &leaf, &server, &treasury, step)
        .expect("release");
    assert!(world.leaf_owned_by(&vault, &leaf, &treasury));
}

#[test]
fn a_compressed_card_of_another_tree_collection_or_program_is_never_handed_over() {
    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let vault = world.use_compressed();
    let dumped = world.dumped_leaf("asset");
    let leaf = world.vault_delivers(&vault, &dumped, &slot_address("friends", 0));
    let server = world.server.insecure_clone();
    let deliver = |world: &World| {
        kasor_rooms::instruction::DeliverCompressed {
            index: 0,
            leaf: world.leaf_now(&leaf),
        }
        .data()
    };

    let other_tree = Pubkey::new_unique();
    let tree = world.svm.get_account(&pk(TREE)).expect("the tree");
    world.svm.set_account(other_tree, tree).expect("a copy");
    let other_collection = world.card_owned_by(&ana);
    let step = deliver(&world);
    refused(
        world.compressed_naming("friends", 0, &leaf, &server, &ana, step, |named| {
            named.merkle_tree = other_tree
        }),
        "CardNotTheVaults",
    );
    let step = deliver(&world);
    refused(
        world.compressed_naming("friends", 0, &leaf, &server, &ana, step, |named| {
            named.collection = other_collection
        }),
        "CardNotTheVaults",
    );
    let step = deliver(&world);
    refused(
        world.compressed_naming("friends", 0, &leaf, &server, &ana, step, |named| {
            named.merkle_tree = other_collection
        }),
        "CardNotReadable",
    );
    let step = deliver(&world);
    refused(
        world.compressed_naming("friends", 0, &leaf, &server, &ana, step, |named| {
            named.bubblegum_program = pk(NOOP)
        }),
        "WrongProgram",
    );
    assert_eq!(world.room("friends").slots[0].state, SlotState::Paid);
}

#[test]
fn a_pnft_or_legacy_nft_outside_the_vaults_collection_is_never_fixed_to_a_slot() {
    let outside = |world: &mut World, nft: &Nft| {
        let collection = pk("CCryptWBYktukHDQ2vHGtVcmtjXxYzvw8XNVY64YN2Yf").to_bytes();
        world.patch(&nft.metadata, |data| {
            let at = data
                .windows(32)
                .position(|window| window == collection)
                .expect("the Metadata names the collection");
            data[at] ^= 1;
        });
    };

    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let nft = world.pnft_at(&slot_address("friends", 0));
    outside(&mut world, &nft);
    let server = world.server.insecure_clone();
    refused(
        world.pnft(
            "friends",
            0,
            &nft,
            &server,
            &ana,
            kasor_rooms::instruction::DeliverPnft { index: 0 }.data(),
        ),
        "CardNotTheVaults",
    );
    refused(
        world.hold_pnft("friends", 0, &nft, &server),
        "CardNotTheVaults",
    );

    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let nft = world.legacy_at(&slot_address("friends", 0));
    outside(&mut world, &nft);
    let server = world.server.insecure_clone();
    refused(
        world.legacy(
            "friends",
            0,
            &nft,
            &server,
            &ana,
            kasor_rooms::instruction::DeliverLegacy { index: 0 }.data(),
        ),
        "CardNotReadable",
    );
    refused(
        world.hold_legacy("friends", 0, &nft, &server),
        "CardNotReadable",
    );
    assert_eq!(world.room("friends").slots[0].state, SlotState::Paid);
}

#[test]
fn a_core_card_whose_collection_changed_still_leaves_for_the_treasury_and_never_for_a_player() {
    let moved = |world: &mut World, slot: &Pubkey| {
        let other = Pubkey::new_unique();
        let collection = world.svm.get_account(&pk(COLLECTION)).expect("collection");
        world.svm.set_account(other, collection).expect("a copy");
        let card = world.card_owned_by(slot);
        world.patch(&card, |data| data[34..66].copy_from_slice(other.as_ref()));
        (card, other)
    };
    let core = |world: &World, caller: &Pubkey, index: u8, card, collection, to: &Pubkey| {
        kasor_rooms::accounts::HandOverCore {
            ledger: world.slot_ledger("friends", index, caller),
            card,
            collection,
            recipient: *to,
            core_program: pk(CORE_PROGRAM),
            system_program: system_program::ID,
        }
        .to_account_metas(None)
    };

    let mut world = World::new(300 * USDC);
    let ana = world.ana_waits_for_slot_0("friends");
    let (card, other) = moved(&mut world, &slot_address("friends", 0));
    let server = world.server.insecure_clone();
    for collection in [other, pk(COLLECTION)] {
        let accounts = core(&world, &server.pubkey(), 0, card, collection, &ana);
        let deliver = Instruction {
            program_id: kasor_rooms::ID,
            accounts,
            data: kasor_rooms::instruction::DeliverCore { index: 0 }.data(),
        };
        refused(world.send(&server, &[], deliver), "CardNotTheVaults");
    }

    let mut world = World::new(300 * USDC);
    world.unwound_with_paid_packs("friends");
    let (card, other) = moved(&mut world, &slot_address("friends", 0));
    let (server, treasury) = (world.server.insecure_clone(), world.treasury);
    let release = |world: &World, collection| Instruction {
        program_id: kasor_rooms::ID,
        accounts: core(world, &server.pubkey(), 0, card, collection, &treasury),
        data: kasor_rooms::instruction::ReleaseCore { index: 0 }.data(),
    };
    let named_wrongly = release(&world, pk(COLLECTION));
    refused(world.send(&server, &[], named_wrongly), "CardNotTheVaults");
    let named_now = release(&world, other);
    world.send(&server, &[], named_now).expect("release");
    assert_eq!(world.card_owner(&card), treasury);
}

/// A room whose slot 0 holds `card` for Ana, built from the rule alone.
fn held_room(card: Card) -> (Room, Allocation, Pubkey, Pubkey) {
    let (ana, ben, server) = (
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        Pubkey::new_unique(),
    );
    let seat = |player| Seat {
        player,
        mint: Pubkey::new_unique(),
    };
    let parties = Parties {
        server,
        usdc_mint: Pubkey::new_unique(),
        vault_signer: Pubkey::new_unique(),
        vault_treasury: Pubkey::new_unique(),
        collection: Pubkey::new_unique(),
        treasury: Pubkey::new_unique(),
    };
    let mut room = Room::open(
        255,
        room_id("rule"),
        seat(ana),
        packs(),
        ENTRY,
        250 * USDC,
        parties,
        NOW,
    )
    .expect("open");
    room.lock(seat(ben), NOW).expect("lock");
    room.pay(0, MEMOS[0].as_bytes(), NOW).expect("pay 0");
    room.pay(1, MEMOS[1].as_bytes(), NOW).expect("pay 1");
    let terms: Terms = room.request(NOW).expect("request");
    let allocation = Allocation {
        bump: 255,
        state: State::Assigned,
        terms,
        terms_hash: [0; 32],
        frozen_by: server,
        frozen_at: NOW,
        requested_at: NOW,
        randomness: EVEN,
        bit: 0,
        ended_at: NOW,
    };
    assert_eq!(
        room.hold(0, card, server, Some(&allocation), NOW),
        Ok(PRICES[0])
    );
    (room, allocation, ana, server)
}

#[test]
fn a_held_slot_sends_the_card_it_fixed_and_no_other() {
    let card = Card {
        key: Pubkey::new_unique(),
        standard: STANDARD_PNFT,
    };
    let (mut room, allocation, ana, server) = held_room(card);
    let name = |result: anchor_lang::Result<()>| format!("{:?}", result.expect_err("refused"));

    let other = Pubkey::new_unique();
    assert!(name(room.send_held(
        0,
        Card { key: other, ..card },
        server,
        ana,
        Some(&allocation),
        NOW
    ))
    .contains("NotTheHeldCard"));
    let ben = room.seats[1].player;
    assert!(
        name(room.send_held(1, card, server, ben, Some(&allocation), NOW)).contains("SlotNotHeld")
    );
    assert!(
        name(room.send_held(0, card, server, other, Some(&allocation), NOW))
            .contains("WrongRecipient")
    );
    let as_legacy = Card {
        standard: STANDARD_LEGACY,
        ..card
    };
    assert!(
        name(room.send_held(0, as_legacy, server, ana, Some(&allocation), NOW))
            .contains("NotTheHeldCard")
    );
    assert_eq!(room.slots[0].state, SlotState::Held);
    assert_eq!(room.reserve_left, PRICES[1]);

    room.send_held(0, card, ana, other, Some(&allocation), NOW)
        .expect("the assignee names the wallet");
    assert_eq!(room.slots[0].state, SlotState::Delivered);
    assert!(
        name(room.send_held(0, card, server, ana, Some(&allocation), NOW)).contains("SlotNotHeld")
    );
}

/// Both values are in and Ana, seat 0, has won both slots. Slot 0's Card is `card`; slot 1's is a Core Card.
fn ana_won(world: &mut World, name: &str, card: Pubkey) -> Pubkey {
    let core = world.card_owned_by(&slot_address(name, 1));
    world.value(name, 0, &card, 31 * USDC).expect("31.00");
    world.value(name, 1, &core, 22 * USDC).expect("22.00");
    core
}

#[test]
fn a_battles_winner_is_sent_a_valued_pnft_by_anyone_and_a_blocked_one_is_held_for_them() {
    for blocked in [false, true] {
        let mut world = World::battles();
        world.fought("duel");
        let nft = world.pnft_at(&slot_address("duel", 0));
        let core = ana_won(&mut world, "duel", nft.mint);
        let (ana, server, stranger) = (
            world.ana.pubkey(),
            world.server.insecure_clone(),
            world.stranger.insecure_clone(),
        );
        let deliver = kasor_rooms::instruction::DeliverPnft { index: 0 }.data();
        if blocked {
            world.block(&ana, &nft);
            refused(
                world.pnft("duel", 0, &nft, &stranger, &ana, deliver),
                "RecipientAccountUnusable",
            );
            refused(
                world.hold_pnft("duel", 0, &nft, &stranger),
                "NotServerOrAssignee",
            );
            world.hold_pnft("duel", 0, &nft, &server).expect("hold");
            assert_eq!(world.room("duel").slots[0].state, SlotState::Held);
            let own = get_associated_token_address(&ana, &nft.mint);
            world
                .svm
                .set_account(own, Account::default())
                .expect("cleared");
            let send = kasor_rooms::instruction::SendPnft { index: 0 }.data();
            world
                .pnft("duel", 0, &nft, &stranger, &ana, send)
                .expect("anyone sends a held Card on");
        } else {
            world
                .pnft("duel", 0, &nft, &stranger, &ana, deliver)
                .expect("anyone delivers a valued Card");
        }
        world
            .deliver_to("duel", 1, &core, &stranger, &ana)
            .expect("Ben's");
        assert!(world.holds(&ana, &nft));
        assert_eq!(world.card_owner(&core), ana);
        assert_eq!(world.ledger(), (7_500, 7_500, 30_000, 5_000));
        world.settled("duel");
    }
}

#[test]
fn a_battles_winner_is_sent_a_valued_legacy_nft_by_anyone_and_a_blocked_one_is_held_for_them() {
    for blocked in [false, true] {
        let mut world = World::battles();
        world.fought("duel");
        let nft = world.legacy_at(&slot_address("duel", 0));
        ana_won(&mut world, "duel", nft.mint);
        let (ana, stranger) = (world.ana.insecure_clone(), world.stranger.insecure_clone());
        let deliver = kasor_rooms::instruction::DeliverLegacy { index: 0 }.data();
        if blocked {
            world.block(&ana.pubkey(), &nft);
            refused(
                world.legacy("duel", 0, &nft, &stranger, &ana.pubkey(), deliver),
                "RecipientAccountUnusable",
            );
            world.hold_legacy("duel", 0, &nft, &ana).expect("hold");
            let elsewhere = Pubkey::new_unique();
            let send = || kasor_rooms::instruction::SendLegacy { index: 0 }.data();
            let ben = world.ben.insecure_clone();
            refused(
                world.legacy("duel", 0, &nft, &ben, &elsewhere, send()),
                "WrongRecipient",
            );
            world
                .legacy("duel", 0, &nft, &ana, &elsewhere, send())
                .expect("the winner names another wallet");
            assert!(world.holds(&elsewhere, &nft));
        } else {
            world
                .legacy("duel", 0, &nft, &stranger, &ana.pubkey(), deliver)
                .expect("anyone delivers a valued Card");
            assert!(world.holds(&ana.pubkey(), &nft));
        }
        assert_eq!(world.ledger(), (7_500, 7_500, 27_500, 5_000));
    }
}

#[test]
fn a_battles_winner_is_sent_a_valued_compressed_card_by_anyone_or_swaps_it_back_late() {
    for late in [false, true] {
        let mut world = World::battles();
        world.fought("duel");
        let vault = world.use_compressed();
        let dumped = world.dumped_leaf("asset");
        let leaf = world.vault_delivers(&vault, &dumped, &slot_address("duel", 0));
        ana_won(&mut world, "duel", leaf.id);
        let (ana, stranger) = (world.ana.insecure_clone(), world.stranger.insecure_clone());
        let now = world.leaf_now(&leaf);
        if late {
            let limit = world.room("duel").slots[0].limit;
            world.at(limit + 1);
            world.compensate("duel", 0).expect("compensate");
            let data = kasor_rooms::instruction::SwapBackCompressed {
                index: 0,
                leaf: now,
            }
            .data();
            world
                .compressed("duel", 0, &leaf, &ana, &ana.pubkey(), data)
                .expect("swap back");
        } else {
            let data = kasor_rooms::instruction::DeliverCompressed {
                index: 0,
                leaf: now,
            }
            .data();
            world
                .compressed("duel", 0, &leaf, &stranger, &ana.pubkey(), data)
                .expect("anyone delivers a valued Card");
        }
        assert!(world.leaf_owned_by(&vault, &leaf, &ana.pubkey()));
    }
}
