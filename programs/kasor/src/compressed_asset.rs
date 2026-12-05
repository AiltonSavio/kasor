use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program::invoke_signed;

pub const BUBBLEGUM: Pubkey = pubkey!("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
pub const ACCOUNT_COMPRESSION: Pubkey = pubkey!("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
pub const NOOP: Pubkey = pubkey!("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
/// The Core collection of Collector Crypt's Cards, compressed ones included; the same address on devnet and mainnet.
pub const COLLECTOR_CRYPT_CORE_COLLECTION: Pubkey =
    pubkey!("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
/// Collector Crypt's tree of compressed Cards (depth 20, canopy 14: six proof nodes); the same address on both clusters.
pub const COLLECTOR_CRYPT_TREE: Pubkey = pubkey!("CCTREEA8hbsXNCf77tUEgbHaBFV9CmgfuQWfeNXHQ34h");
const TRANSFER_V2: [u8; 8] = [0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31];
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
