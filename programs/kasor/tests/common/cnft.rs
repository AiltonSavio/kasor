//! Collector Crypt's compressed Cards on the real devnet Bubblegum V2, account compression and noop programs, its tree
//! with its canopy, the tree's config and the Core collection (`tests/fixtures/cnft/MANIFEST.md`). Two keys are swapped
//! for one test key: the collection's update authority, which is its permanent transfer and burn delegate, so a test can
//! hand a real leaf to a split in place of a pack's delivery, and its permanent freeze delegate. From there every
//! transfer is signed by the leaf's owner, unless a test has Collector Crypt burn, move or freeze a Card.
use super::*;
use kasor::compressed_asset::CompressedLeaf;
use solana_sdk::{
    account::Account,
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};
use std::str::FromStr;

pub const BUBBLEGUM: &str = "BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY";
pub const ACCOUNT_COMPRESSION: &str = "mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW";
pub const NOOP: &str = "mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3";
pub const TREE: &str = "CCTREEA8hbsXNCf77tUEgbHaBFV9CmgfuQWfeNXHQ34h";
const TRANSFER_V2: [u8; 8] = [0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31];
const TREE_HEADER: usize = 56;
const COLLECTION_UPDATE_AUTHORITY_AT: usize = 1;
/// The address of the collection's PermanentFreezeDelegate in its plugin registry.
const COLLECTION_FREEZE_DELEGATE_AT: usize = 288;

/// A compressed Card as the DAS API describes it: its leaf and its proof below the canopy.
#[derive(Clone)]
pub struct Cnft {
    pub id: Pubkey,
    pub tree: Pubkey,
    pub tree_config: Pubkey,
    pub collection: Pubkey,
    pub owner: Pubkey,
    pub delegate: Pubkey,
    pub nonce: u64,
    pub index: u32,
    pub data_hash: [u8; 32],
    pub creator_hash: [u8; 32],
    pub asset_data_hash: [u8; 32],
    pub flags: u8,
    pub proof: Vec<Pubkey>,
}

impl Cnft {
    /// The leaf's arguments against `root`.
    pub fn leaf(&self, root: [u8; 32]) -> CompressedLeaf {
        CompressedLeaf {
            root,
            data_hash: self.data_hash,
            creator_hash: self.creator_hash,
            asset_data_hash: self.asset_data_hash,
            flags: self.flags,
            nonce: self.nonce,
            index: self.index,
        }
    }

    /// The same leaf now owned by `owner` with no delegate, as a transfer leaves it.
    pub fn held_by(&self, owner: &Pubkey) -> Self {
        Self {
            owner: *owner,
            delegate: *owner,
            ..self.clone()
        }
    }

    pub fn proof_metas(&self) -> Vec<AccountMeta> {
        self.proof
            .iter()
            .map(|n| AccountMeta::new_readonly(*n, false))
            .collect()
    }
}

fn cnft_json(name: &str) -> serde_json::Value {
    let path = fixtures_dir().join("cnft").join(format!("{name}.json"));
    serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap()
}

fn b58(v: &serde_json::Value) -> [u8; 32] {
    Pubkey::from_str(v.as_str().unwrap()).unwrap().to_bytes()
}

/// The tree, its config, the collection (its delegates swapped for `delegate`) and the three programs.
pub fn use_compressed(h: &mut Harness) -> Keypair {
    for (id, file) in [
        (BUBBLEGUM, "mpl_bubblegum"),
        (ACCOUNT_COMPRESSION, "mpl_account_compression"),
        (NOOP, "mpl_noop"),
    ] {
        let path = fixtures_dir().join("cnft").join(format!("{file}.so"));
        h.svm.add_program(pk(id), &std::fs::read(path).unwrap());
    }
    let delegate = Keypair::new();
    h.fund(&delegate.pubkey(), 1_000_000_000);
    for name in ["tree", "tree_config", "collection"] {
        let (address, mut account) = pnft_like_account(name);
        account.lamports = account
            .lamports
            .max(h.svm.minimum_balance_for_rent_exemption(account.data.len()));
        if name == "collection" {
            for at in [
                COLLECTION_UPDATE_AUTHORITY_AT,
                COLLECTION_FREEZE_DELEGATE_AT,
            ] {
                account.data[at..at + 32].copy_from_slice(delegate.pubkey().as_ref());
            }
        }
        h.svm.set_account(address, account).unwrap();
    }
    delegate
}

fn pnft_like_account(name: &str) -> (Pubkey, Account) {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let json = cnft_json(name);
    (
        pk(json["pubkey"].as_str().unwrap()),
        Account {
            lamports: json["lamports"].as_u64().unwrap(),
            data: STANDARD.decode(json["data"].as_str().unwrap()).unwrap(),
            owner: pk(json["owner"].as_str().unwrap()),
            executable: false,
            rent_epoch: 0,
        },
    )
}

/// Leaf 161 (`asset`) or its neighbour under the same canopy node, leaf 162 (`asset2`), as dumped.
pub fn dumped_leaf(h: &Harness, name: &str) -> Cnft {
    let a = cnft_json(name);
    let c = &a["compression"];
    let tree = pk(TREE);
    let (depth, canopy) = tree_depths(h, &tree);
    let owner = pk(a["owner"].as_str().unwrap());
    let delegate = a["delegate"].as_str().map_or(owner, pk);
    Cnft {
        id: pk(a["id"].as_str().unwrap()),
        tree,
        tree_config: Pubkey::find_program_address(&[tree.as_ref()], &pk(BUBBLEGUM)).0,
        collection: pk(COLLECTION),
        owner,
        delegate,
        nonce: c["leaf_id"].as_u64().unwrap(),
        index: (a["node_index"].as_u64().unwrap() - (1u64 << depth)) as u32,
        data_hash: b58(&c["data_hash"]),
        creator_hash: b58(&c["creator_hash"]),
        asset_data_hash: b58(&c["asset_data_hash"]),
        flags: c["flags"].as_u64().unwrap() as u8,
        proof: a["proof"]
            .as_array()
            .unwrap()
            .iter()
            .take(depth - canopy)
            .map(|n| Pubkey::new_from_array(b58(n)))
            .collect(),
    }
}

fn tree_depths(h: &Harness, tree: &Pubkey) -> (usize, usize) {
    let d = h.svm.get_account(tree).unwrap().data;
    let buffer = u32::from_le_bytes(d[2..6].try_into().unwrap()) as usize;
    let depth = u32::from_le_bytes(d[6..10].try_into().unwrap()) as usize;
    let canopy_bytes = d.len() - TREE_HEADER - (24 + (buffer + 1) * (40 + 32 * depth));
    let canopy = ((canopy_bytes / 32 + 2) as f64).log2() as usize - 1;
    (depth, canopy)
}

/// The tree's current root: the first 32 bytes of the change log at the active index.
pub fn tree_root(h: &Harness, tree: &Pubkey) -> [u8; 32] {
    let (depth, _) = tree_depths(h, tree);
    let d = h.svm.get_account(tree).unwrap().data;
    let active =
        u64::from_le_bytes(d[TREE_HEADER + 8..TREE_HEADER + 16].try_into().unwrap()) as usize;
    let at = TREE_HEADER + 24 + active * (40 + 32 * depth);
    d[at..at + 32].try_into().unwrap()
}

/// Bubblegum `TransferV2` of `card` by `authority` (its owner, or Collector Crypt's permanent transfer delegate).
pub fn transfer_v2_ix(
    card: &Cnft,
    payer: &Pubkey,
    authority: &Pubkey,
    to: &Pubkey,
    root: [u8; 32],
) -> Instruction {
    let mut data = TRANSFER_V2.to_vec();
    data.extend_from_slice(&root);
    data.extend_from_slice(&card.data_hash);
    data.extend_from_slice(&card.creator_hash);
    data.push(1);
    data.extend_from_slice(&card.asset_data_hash);
    data.extend_from_slice(&[1, card.flags]);
    data.extend_from_slice(&card.nonce.to_le_bytes());
    data.extend_from_slice(&card.index.to_le_bytes());
    let mut accounts = vec![
        AccountMeta::new(card.tree_config, false),
        AccountMeta::new(*payer, true),
        AccountMeta::new_readonly(*authority, true),
        AccountMeta::new_readonly(card.owner, false),
        AccountMeta::new_readonly(card.delegate, false),
        AccountMeta::new_readonly(*to, false),
        AccountMeta::new(card.tree, false),
        AccountMeta::new_readonly(card.collection, false),
        AccountMeta::new_readonly(pk(NOOP), false),
        AccountMeta::new_readonly(pk(ACCOUNT_COMPRESSION), false),
        AccountMeta::new_readonly(system_program::ID, false),
    ];
    accounts.extend(card.proof_metas());
    Instruction {
        program_id: pk(BUBBLEGUM),
        accounts,
        data,
    }
}

/// Bubblegum `DelegateV2` by the leaf's owner, who pays: `card` gets `delegate`, as a marketplace listing gives it one.
pub fn delegate_v2_ix(card: &Cnft, delegate: &Pubkey, root: [u8; 32]) -> Instruction {
    let mut args = root.to_vec();
    args.extend_from_slice(&card.data_hash);
    args.extend_from_slice(&card.creator_hash);
    args.push(1);
    args.extend_from_slice(&solana_keccak_hasher::hashv(&[card.collection.as_ref()]).to_bytes());
    args.push(1);
    args.extend_from_slice(&card.asset_data_hash);
    args.extend_from_slice(&[1, card.flags]);
    args.extend_from_slice(&card.nonce.to_le_bytes());
    args.extend_from_slice(&card.index.to_le_bytes());
    let mut accounts = vec![
        AccountMeta::new(card.tree_config, false),
        AccountMeta::new(card.owner, true),
        AccountMeta::new_readonly(card.owner, true),
        AccountMeta::new_readonly(card.delegate, false),
        AccountMeta::new_readonly(*delegate, false),
        AccountMeta::new(card.tree, false),
        AccountMeta::new_readonly(pk(NOOP), false),
        AccountMeta::new_readonly(pk(ACCOUNT_COMPRESSION), false),
        AccountMeta::new_readonly(system_program::ID, false),
    ];
    accounts.extend(card.proof_metas());
    Instruction {
        program_id: pk(BUBBLEGUM),
        accounts,
        data: instruction_data("delegate_v2", &args),
    }
}

/// Collector Crypt's delivery of leaf 161 to `to`, by its permanent transfer delegate.
pub fn deliver_compressed(h: &mut Harness, delegate: &Keypair, to: &Pubkey) -> Cnft {
    let card = dumped_leaf(h, "asset");
    move_compressed(h, delegate, &card, to)
}

/// `card` moved to `to` by Collector Crypt's permanent transfer delegate; the same leaf, held by `to`.
pub fn move_compressed(h: &mut Harness, delegate: &Keypair, card: &Cnft, to: &Pubkey) -> Cnft {
    let ix = transfer_v2_ix(
        card,
        &delegate.pubkey(),
        &delegate.pubkey(),
        to,
        tree_root(h, &card.tree),
    );
    h.send(delegate, &[], &[budget(), ix])
        .expect("Collector Crypt's delegate moves the leaf");
    card.held_by(to)
}

/// The arguments Bubblegum's `BurnV2` and `FreezeV2` share: the leaf as it stands.
fn leaf_args(card: &Cnft, root: [u8; 32]) -> Vec<u8> {
    let mut args = root.to_vec();
    args.extend_from_slice(&card.data_hash);
    args.extend_from_slice(&card.creator_hash);
    args.push(1);
    args.extend_from_slice(&card.asset_data_hash);
    args.extend_from_slice(&[1, card.flags]);
    args.extend_from_slice(&card.nonce.to_le_bytes());
    args.extend_from_slice(&card.index.to_le_bytes());
    args
}

/// Collector Crypt's permanent burn delegate burns `card` wherever it is: Bubblegum writes an empty node in its place.
pub fn burn_compressed(h: &mut Harness, delegate: &Keypair, card: &Cnft) {
    let bgum = pk(BUBBLEGUM);
    let mut accounts = vec![
        AccountMeta::new(card.tree_config, false),
        AccountMeta::new(delegate.pubkey(), true),
        AccountMeta::new_readonly(delegate.pubkey(), true),
        AccountMeta::new_readonly(card.owner, false),
        AccountMeta::new_readonly(card.delegate, false),
        AccountMeta::new(card.tree, false),
        AccountMeta::new(card.collection, false),
        AccountMeta::new_readonly(
            Pubkey::find_program_address(&[b"mpl_core_cpi_signer"], &bgum).0,
            false,
        ),
        AccountMeta::new_readonly(pk(NOOP), false),
        AccountMeta::new_readonly(pk(ACCOUNT_COMPRESSION), false),
        AccountMeta::new_readonly(pk(CORE_PROGRAM), false),
        AccountMeta::new_readonly(system_program::ID, false),
    ];
    accounts.extend(card.proof_metas());
    let ix = Instruction {
        program_id: bgum,
        accounts,
        data: instruction_data("burn_v2", &leaf_args(card, tree_root(h, &card.tree))),
    };
    h.send(delegate, &[], &[budget(), ix])
        .expect("Collector Crypt's delegate burns the leaf");
}

/// Collector Crypt's permanent freeze delegate freezes `card` where it is; returns the leaf with its new flags.
pub fn freeze_compressed(h: &mut Harness, delegate: &Keypair, card: &Cnft) -> Cnft {
    lock_compressed(h, delegate, card, "freeze_v2", PERMANENTLY_FROZEN)
}

/// Collector Crypt's permanent freeze delegate makes `card` non-transferable for good; returns the leaf with its new flags.
pub fn make_non_transferable(h: &mut Harness, delegate: &Keypair, card: &Cnft) -> Cnft {
    lock_compressed(
        h,
        delegate,
        card,
        "set_non_transferable_v2",
        NON_TRANSFERABLE,
    )
}

fn lock_compressed(h: &mut Harness, delegate: &Keypair, card: &Cnft, how: &str, flag: u8) -> Cnft {
    let mut accounts = vec![
        AccountMeta::new(card.tree_config, false),
        AccountMeta::new(delegate.pubkey(), true),
        AccountMeta::new_readonly(delegate.pubkey(), true),
        AccountMeta::new_readonly(card.owner, false),
        AccountMeta::new_readonly(card.delegate, false),
        AccountMeta::new(card.tree, false),
        AccountMeta::new_readonly(card.collection, false),
        AccountMeta::new_readonly(pk(NOOP), false),
        AccountMeta::new_readonly(pk(ACCOUNT_COMPRESSION), false),
        AccountMeta::new_readonly(system_program::ID, false),
    ];
    accounts.extend(card.proof_metas());
    let ix = Instruction {
        program_id: pk(BUBBLEGUM),
        accounts,
        data: instruction_data(how, &leaf_args(card, tree_root(h, &card.tree))),
    };
    h.send(delegate, &[], &[budget(), ix])
        .unwrap_or_else(|e| panic!("Collector Crypt's delegate runs {how}: {e}"));
    Cnft {
        flags: card.flags | flag,
        ..card.clone()
    }
}

/// Bubblegum's leaf flags: frozen by the collection's permanent freeze delegate, and non-transferable for good.
pub const PERMANENTLY_FROZEN: u8 = 2;
pub const NON_TRANSFERABLE: u8 = 4;

/// Whether `who` owns the leaf now: only then does a transfer naming `who` as its owner verify against the tree. The
/// check moves nothing: the delegate's transfer from `who` to `who` is only simulated.
pub fn compressed_owned_by(h: &Harness, delegate: &Keypair, card: &Cnft, who: &Pubkey) -> bool {
    let as_held = card.held_by(who);
    let ix = transfer_v2_ix(
        &as_held,
        &delegate.pubkey(),
        &delegate.pubkey(),
        who,
        tree_root(h, &card.tree),
    );
    h.simulates(delegate, &[], &[budget(), ix])
}

/// The node at `level` of the path the tree's latest change rewrote (level 0 is the leaf). A test reads it to keep a
/// neighbouring leaf's proof current, as the DAS API would.
pub fn latest_path_node(h: &Harness, tree: &Pubkey, level: usize) -> Pubkey {
    let (depth, _) = tree_depths(h, tree);
    let d = h.svm.get_account(tree).unwrap().data;
    let active =
        u64::from_le_bytes(d[TREE_HEADER + 8..TREE_HEADER + 16].try_into().unwrap()) as usize;
    let at = TREE_HEADER + 24 + active * (40 + 32 * depth) + 32 + 32 * level;
    Pubkey::new_from_array(d[at..at + 32].try_into().unwrap())
}

const MINT_V2: [u8; 8] = [120, 121, 23, 146, 173, 110, 199, 205];
const TREE_DELEGATE_AT: usize = 40;

/// Collector Crypt's tree delegate becomes `delegate`, so a test can append leaves (a pack machine's restock).
pub fn delegate_tree(h: &mut Harness, delegate: &Pubkey) {
    let config = Pubkey::find_program_address(&[pk(TREE).as_ref()], &pk(BUBBLEGUM)).0;
    h.patch(&config, |d| {
        d[TREE_DELEGATE_AT..TREE_DELEGATE_AT + 32].copy_from_slice(delegate.as_ref())
    });
}

/// `count` new leaves appended to the tree, far from the dumped ones: changes that touch no node of their proofs.
pub fn append_leaves(h: &mut Harness, delegate: &Keypair, count: usize) {
    let bgum = pk(BUBBLEGUM);
    let tree = pk(TREE);
    let config = Pubkey::find_program_address(&[tree.as_ref()], &bgum).0;
    for i in 0..count {
        let mut data = MINT_V2.to_vec();
        for text in [format!("restock {i}"), "R".to_string(), String::new()] {
            data.extend_from_slice(&(text.len() as u32).to_le_bytes());
            data.extend_from_slice(text.as_bytes());
        }
        data.extend_from_slice(&0u16.to_le_bytes());
        // not sold yet, mutable, NonFungible, no creators, no collection, no asset data or schema
        data.extend_from_slice(&[0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
        let ix = Instruction {
            program_id: bgum,
            accounts: vec![
                AccountMeta::new(config, false),
                AccountMeta::new(delegate.pubkey(), true),
                AccountMeta::new_readonly(delegate.pubkey(), true),
                AccountMeta::new_readonly(bgum, false),
                AccountMeta::new_readonly(Pubkey::new_unique(), false),
                AccountMeta::new_readonly(bgum, false),
                AccountMeta::new(tree, false),
                AccountMeta::new_readonly(bgum, false),
                AccountMeta::new_readonly(bgum, false),
                AccountMeta::new_readonly(pk(NOOP), false),
                AccountMeta::new_readonly(pk(ACCOUNT_COMPRESSION), false),
                AccountMeta::new_readonly(pk(CORE_PROGRAM), false),
                AccountMeta::new_readonly(system_program::ID, false),
            ],
            data,
        };
        h.send(delegate, &[], &[budget(), ix])
            .expect("the tree's delegate appends a leaf");
    }
}
