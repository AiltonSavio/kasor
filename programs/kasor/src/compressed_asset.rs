use crate::errors::{check, check_keys_eq, fail, KasorError};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program::{invoke, invoke_signed};
use solana_keccak_hasher::hashv;

pub const BUBBLEGUM: Pubkey = pubkey!("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
pub const ACCOUNT_COMPRESSION: Pubkey = pubkey!("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
pub const NOOP: Pubkey = pubkey!("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
/// The Core collection of Collector Crypt's Cards, compressed ones included; the same address on devnet and mainnet.
pub const COLLECTOR_CRYPT_CORE_COLLECTION: Pubkey =
    pubkey!("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
/// Collector Crypt's tree of compressed Cards (depth 20, canopy 14: six proof nodes); the same address on both clusters.
pub const COLLECTOR_CRYPT_TREE: Pubkey = pubkey!("CCTREEA8hbsXNCf77tUEgbHaBFV9CmgfuQWfeNXHQ34h");
const TRANSFER_V2: [u8; 8] = [0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31];
const VERIFY_LEAF: [u8; 8] = [124, 220, 22, 223, 104, 10, 250, 224];
/// The version byte Bubblegum hashes first in a V2 leaf.
const LEAF_V2: u8 = 2;
/// Borsh's tag for an `Option` that holds a value: `TransferV2` takes the asset data hash and the flags as options.
const SOME: u8 = 1;

/// A compressed Card's leaf as the DAS API reads it now, with the root its proof was read against. Nothing here is
/// trusted: Bubblegum rebuilds the leaf from these values and the accounts passed and refuses the transfer unless the tree
/// holds it. Never stored, because Collector Crypt rewrites a leaf's metadata and so its data hash.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct CompressedLeaf {
    pub root: [u8; 32],
    pub data_hash: [u8; 32],
    pub creator_hash: [u8; 32],
    pub asset_data_hash: [u8; 32],
    pub flags: u8,
    /// The leaf's nonce: with the tree, it names the Card.
    pub nonce: u64,
    /// The leaf's position in the tree, which its proof is checked at.
    pub index: u32,
}

/// Bubblegum's asset id of leaf `nonce` in `tree`: the compressed Card's address, which Quotes and the split name.
pub fn asset_id(tree: &Pubkey, nonce: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"asset", tree.as_ref(), &nonce.to_le_bytes()], &BUBBLEGUM).0
}

/// `card` is leaf `leaf.nonce` of `tree`, at index `leaf.nonce`. With the Loan and Custody derived from `card`, this binds
/// the leaf an instruction moves to the Loan: Bubblegum derives the same asset id from the tree and nonce when it rebuilds
/// the leaf. Bubblegum mints leaf `num_minted` by appending it, so in a tree only Bubblegum appends to a leaf's index is its
/// nonce (the DAS API joins the two the same way); a Card whose index differed is refused, so that once it is burned an
/// empty node at its nonce's index proves it (`require_card_lost`).
pub fn require_card_is_leaf(card: &Pubkey, tree: &Pubkey, leaf: &CompressedLeaf) -> Result<()> {
    check_keys_eq!(
        asset_id(tree, leaf.nonce),
        *card,
        KasorError::WrongCompressedCard
    );
    check!(
        u64::from(leaf.index) == leaf.nonce,
        KasorError::LeafIndexNotNonce
    );
    Ok(())
}

/// What the tree holds now at a compressed Card's leaf, read from the DAS API by whoever closes a Loan whose Card the
/// Custody can no longer move (`forfeit_lost_compressed`). Nothing here is trusted: account compression checks the node it
/// makes is the tree's.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum LeafNow {
    /// Burned: Bubblegum wrote an empty node in the leaf's place.
    Burned,
    /// The leaf's fields as the tree holds them.
    Leaf {
        owner: Pubkey,
        delegate: Pubkey,
        data_hash: [u8; 32],
        creator_hash: [u8; 32],
        collection_hash: [u8; 32],
        asset_data_hash: [u8; 32],
        flags: u8,
    },
}

/// Bubblegum V2's leaf flag for a Card no one can transfer again: only Collector Crypt's permanent freeze delegate sets
/// it, and nothing clears it.
pub const NON_TRANSFERABLE: u8 = 4;

/// A Bubblegum V2 leaf's node in the tree (`LeafSchema::V2::to_node`).
#[allow(clippy::too_many_arguments)]
fn leaf_v2_node(
    card: &Pubkey,
    owner: &Pubkey,
    delegate: &Pubkey,
    nonce: u64,
    data_hash: &[u8; 32],
    creator_hash: &[u8; 32],
    collection_hash: &[u8; 32],
    asset_data_hash: &[u8; 32],
    flags: u8,
) -> [u8; 32] {
    hashv(&[
        &[LEAF_V2],
        card.as_ref(),
        owner.as_ref(),
        delegate.as_ref(),
        &nonce.to_le_bytes(),
        data_hash,
        creator_hash,
        collection_hash,
        asset_data_hash,
        &[flags],
    ])
    .to_bytes()
}

/// The node Bubblegum V2 keeps in the tree for leaf `leaf` of Card `card`, owned by `owner` with no other delegate, in
/// `collection`.
pub fn custody_leaf_node(
    card: &Pubkey,
    owner: &Pubkey,
    collection: &Pubkey,
    leaf: &CompressedLeaf,
) -> [u8; 32] {
    leaf_v2_node(
        card,
        owner,
        owner,
        leaf.nonce,
        &leaf.data_hash,
        &leaf.creator_hash,
        &hashv(&[collection.as_ref()]).to_bytes(),
        &leaf.asset_data_hash,
        leaf.flags,
    )
}

/// Account compression's `verify_leaf`: the tree holds `node` at `index` now. It accepts a root from the tree's recent
/// changes, replaying them, and refuses a leaf changed since that root; `proof` is the nodes below the canopy.
fn verify_leaf<'info>(
    merkle_tree: &AccountInfo<'info>,
    compression_program: &AccountInfo<'info>,
    proof: &[AccountInfo<'info>],
    root: &[u8; 32],
    node: &[u8; 32],
    index: u32,
) -> Result<()> {
    let mut data = Vec::with_capacity(8 + 32 + 32 + 4);
    data.extend_from_slice(&VERIFY_LEAF);
    data.extend_from_slice(root);
    data.extend_from_slice(node);
    data.extend_from_slice(&index.to_le_bytes());
    let mut accounts = vec![AccountMeta::new_readonly(merkle_tree.key(), false)];
    accounts.extend(
        proof
            .iter()
            .map(|n| AccountMeta::new_readonly(n.key(), false)),
    );
    let mut infos = vec![merkle_tree.clone(), compression_program.clone()];
    infos.extend(proof.iter().cloned());
    invoke(
        &Instruction {
            program_id: ACCOUNT_COMPRESSION,
            accounts,
            data,
        },
        &infos,
    )?;
    Ok(())
}

/// Proves, reading the tree only, that `custody` owns Card `card` now: no other delegate, not frozen, transferable and in
/// Collector Crypt's collection.
pub fn require_custody_holds_leaf<'info>(
    merkle_tree: &AccountInfo<'info>,
    compression_program: &AccountInfo<'info>,
    proof: &[AccountInfo<'info>],
    card: &Pubkey,
    custody: &Pubkey,
    leaf: &CompressedLeaf,
) -> Result<()> {
    check!(leaf.flags == 0, KasorError::CompressedCardLocked);
    let node = custody_leaf_node(card, custody, &COLLECTOR_CRYPT_CORE_COLLECTION, leaf);
    verify_leaf(
        merkle_tree,
        compression_program,
        proof,
        &leaf.root,
        &node,
        leaf.index,
    )
}

/// Proves, reading the tree only, that the Custody can never move Card `card` (leaf `nonce` of `merkle_tree`) again: it is
/// burned (an empty node at index `nonce`, see `require_card_is_leaf`), owned by someone else, or non-transferable.
/// Returns who owns it now, `None` when burned. A frozen Card the Custody owns is not lost: it moves again once thawed.
#[allow(clippy::too_many_arguments)]
pub fn require_card_lost<'info>(
    merkle_tree: &AccountInfo<'info>,
    compression_program: &AccountInfo<'info>,
    proof: &[AccountInfo<'info>],
    card: &Pubkey,
    custody: &Pubkey,
    root: &[u8; 32],
    nonce: u64,
    leaf_now: &LeafNow,
) -> Result<Option<Pubkey>> {
    check_keys_eq!(
        asset_id(merkle_tree.key, nonce),
        *card,
        KasorError::WrongCompressedCard
    );
    let index = u32::try_from(nonce).map_err(|_| fail(KasorError::LeafIndexNotNonce))?;
    let (node, owner_now) = match leaf_now {
        LeafNow::Burned => ([0u8; 32], None),
        LeafNow::Leaf {
            owner,
            delegate,
            data_hash,
            creator_hash,
            collection_hash,
            asset_data_hash,
            flags,
        } => {
            check!(
                owner != custody || flags & NON_TRANSFERABLE != 0,
                KasorError::CompressedCardNotLost
            );
            let node = leaf_v2_node(
                card,
                owner,
                delegate,
                nonce,
                data_hash,
                creator_hash,
                collection_hash,
                asset_data_hash,
                *flags,
            );
            (node, Some(*owner))
        }
    };
    verify_leaf(merkle_tree, compression_program, proof, root, &node, index)?;
    Ok(owner_now)
}

/// Bubblegum V2's `TransferV2` of a leaf the signing PDA `owner` holds. `proof` is the proof's nodes from the leaf up, as
/// many as the tree's canopy does not hold.
pub struct TransferV2<'a, 'info> {
    pub tree_config: &'a AccountInfo<'info>,
    pub payer: &'a AccountInfo<'info>,
    pub owner: &'a AccountInfo<'info>,
    pub leaf_delegate: &'a AccountInfo<'info>,
    pub new_owner: &'a AccountInfo<'info>,
    pub merkle_tree: &'a AccountInfo<'info>,
    pub collection: &'a AccountInfo<'info>,
    pub log_wrapper: &'a AccountInfo<'info>,
    pub compression_program: &'a AccountInfo<'info>,
    pub system_program: &'a AccountInfo<'info>,
    pub bubblegum_program: &'a AccountInfo<'info>,
    pub proof: &'a [AccountInfo<'info>],
}

impl TransferV2<'_, '_> {
    pub fn invoke(&self, leaf: &CompressedLeaf, signer_seeds: &[&[&[u8]]]) -> Result<()> {
        let mut data = Vec::with_capacity(8 + 32 * 4 + 1 + 2 + 8 + 4);
        data.extend_from_slice(&TRANSFER_V2);
        data.extend_from_slice(&leaf.root);
        data.extend_from_slice(&leaf.data_hash);
        data.extend_from_slice(&leaf.creator_hash);
        data.push(SOME);
        data.extend_from_slice(&leaf.asset_data_hash);
        data.extend_from_slice(&[SOME, leaf.flags]);
        data.extend_from_slice(&leaf.nonce.to_le_bytes());
        data.extend_from_slice(&leaf.index.to_le_bytes());

        let mut accounts = vec![
            AccountMeta::new(self.tree_config.key(), false),
            AccountMeta::new(self.payer.key(), true),
            AccountMeta::new_readonly(self.owner.key(), true),
            AccountMeta::new_readonly(self.owner.key(), false),
            AccountMeta::new_readonly(self.leaf_delegate.key(), false),
            AccountMeta::new_readonly(self.new_owner.key(), false),
            AccountMeta::new(self.merkle_tree.key(), false),
            AccountMeta::new_readonly(self.collection.key(), false),
            AccountMeta::new_readonly(self.log_wrapper.key(), false),
            AccountMeta::new_readonly(self.compression_program.key(), false),
            AccountMeta::new_readonly(self.system_program.key(), false),
        ];
        accounts.extend(
            self.proof
                .iter()
                .map(|n| AccountMeta::new_readonly(n.key(), false)),
        );
        let mut infos = vec![
            self.tree_config.clone(),
            self.payer.clone(),
            self.owner.clone(),
            self.leaf_delegate.clone(),
            self.new_owner.clone(),
            self.merkle_tree.clone(),
            self.collection.clone(),
            self.log_wrapper.clone(),
            self.compression_program.clone(),
            self.system_program.clone(),
            self.bubblegum_program.clone(),
        ];
        infos.extend(self.proof.iter().cloned());
        invoke_signed(
            &Instruction {
                program_id: BUBBLEGUM,
                accounts,
                data,
            },
            &infos,
            signer_seeds,
        )?;
        Ok(())
    }
}
