use crate::compressed_asset::{
    asset_id, CompressedLeaf, TransferV2, ACCOUNT_COMPRESSION, BUBBLEGUM,
    COLLECTOR_CRYPT_CORE_COLLECTION, COLLECTOR_CRYPT_TREE, NOOP,
};
use crate::errors::{check, KasorError};
use crate::instructions::split_delivery::{
    check_answer, check_late, check_quote, finish_decision, reimburse_pool_address, split_signs,
};
use crate::pnft_asset::require_plain_wallet;
use crate::quote::{QuoteArgs, PNFT_SETTLE_MEMO_MAX_LEN};
use crate::state::{
    Config, PackSplit, SplitConfig, CONFIG_SEED, PACK_SPLIT_SEED, SPLIT_CONFIG_SEED,
    SPLIT_RESERVE_SEED,
};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::token::{Mint, Token, TokenAccount};

/// The compressed Card has no account: it is leaf `leaf.nonce` of Collector Crypt's tree, and its address is derived.
/// The split is passed as the leaf's delegate: a delivery leaves none, and an encumbered Card is refused.
#[derive(Accounts)]
pub struct ConfirmDeliveryCompressed<'info> {
    /// Kasor's server, a plain wallet: pays Bubblegum's transfer fee.
    #[account(mut, address = split.server @ KasorError::NotSplitServer)]
    pub server: Signer<'info>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    #[account(mut, seeds = [SPLIT_CONFIG_SEED], bump = split_config.bump)]
    pub split_config: Box<Account<'info, SplitConfig>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: compared with the holder of the confirmed answer.
    pub winner: UncheckedAccount<'info>,
    /// CHECK: the tree's TreeConfig; Bubblegum checks it is the tree's.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: Collector Crypt's tree, pinned by its address; Bubblegum checks the leaf against it.
    #[account(mut, address = COLLECTOR_CRYPT_TREE @ KasorError::WrongMerkleTree)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: Collector Crypt's Core collection, pinned by its address; Bubblegum checks the leaf is in it.
    #[account(address = COLLECTOR_CRYPT_CORE_COLLECTION @ KasorError::CollectionMismatch)]
    pub collection: UncheckedAccount<'info>,
    #[account(mut, seeds = [SPLIT_RESERVE_SEED, split.key().as_ref()], bump)]
    pub reserve: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = reimburse_pool_address(&config.usdc_mint))]
    pub reimburse_pool: Box<Account<'info, TokenAccount>>,
    /// CHECK: Collector Crypt's policy, pinned by the Config; read by `verify_quote`.
    #[account(address = config.cc_policy)]
    pub cc_policy: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar, pinned by its address.
    #[account(address = instructions_sysvar::ID @ KasorError::NotInstructionsSysvar)]
    pub instructions: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ KasorError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// CHECK: Bubblegum, pinned by its address.
    #[account(address = BUBBLEGUM @ KasorError::WrongCompressionProgram)]
    pub bubblegum_program: UncheckedAccount<'info>,
    /// CHECK: account compression, pinned by its address.
    #[account(address = ACCOUNT_COMPRESSION @ KasorError::WrongCompressionProgram)]
    pub compression_program: UncheckedAccount<'info>,
    /// CHECK: the noop program Bubblegum logs through, pinned by its address.
    #[account(address = NOOP @ KasorError::WrongCompressionProgram)]
    pub log_wrapper: UncheckedAccount<'info>,
}

/// The remaining accounts are the leaf's proof nodes, from the leaf up. Bubblegum rebuilds the leaf with the split as owner
/// and delegate, the collection and the hashes passed, and moves it only if the tree holds exactly that leaf: so the split
/// owns the Card now, unencumbered, and it is in Collector Crypt's collection.
pub fn confirm_delivery_compressed_handler<'info>(
    mut ctx: Context<'_, '_, 'info, 'info, ConfirmDeliveryCompressed<'info>>,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
    _delivery_signature: [u8; 64],
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.server)?;
    let now = check_answer(&a.split, &a.split_config, answer, &a.winner.key())?;
    if let Some(quote) = &quote {
        check!(
            quote.memo.len() <= PNFT_SETTLE_MEMO_MAX_LEN,
            KasorError::MemoTooLong
        );
    }
    let card = asset_id(&a.merkle_tree.key(), leaf.nonce);
    check_quote(
        &a.split,
        &a.config,
        &a.cc_policy,
        &a.instructions,
        &card,
        answer,
        quote,
        ed25519_ix_index,
        now,
    )?;
    let split = a.split.to_account_info();
    split_signs(&a.split, |seeds| {
        TransferV2 {
            tree_config: &a.tree_config,
            payer: &a.server,
            owner: &split,
            leaf_delegate: &split,
            new_owner: &a.winner,
            merkle_tree: &a.merkle_tree,
            collection: &a.collection,
            log_wrapper: &a.log_wrapper,
            compression_program: &a.compression_program,
            system_program: &a.system_program,
            bubblegum_program: &a.bubblegum_program,
            proof: ctx.remaining_accounts,
        }
        .invoke(&leaf, &[seeds])
    })?;
    let a = &mut ctx.accounts;
    finish_decision(
        &a.token_program,
        &mut a.split,
        &mut a.split_config,
        &a.reserve,
        &a.usdc_mint,
        &a.reimburse_pool,
        card,
        answer,
    )
}

#[derive(Accounts)]
pub struct ReleaseLateCompressed<'info> {
    /// A plain wallet: pays Bubblegum's transfer fee.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PACK_SPLIT_SEED, &split.split_id.to_le_bytes()], bump = split.bump)]
    pub split: Box<Account<'info, PackSplit>>,
    /// CHECK: the leaf's delegate (the split itself when it has none); Bubblegum checks it against the leaf.
    pub leaf_delegate: UncheckedAccount<'info>,
    /// CHECK: Kasor's Treasury, named by the Config.
    #[account(address = config.treasury @ KasorError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the tree's TreeConfig; Bubblegum checks it is the tree's.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: any account compression tree; Bubblegum checks the leaf against it.
    #[account(mut, owner = ACCOUNT_COMPRESSION @ KasorError::WrongMerkleTree)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: the leaf's collection (Bubblegum's own address for none); Bubblegum checks the leaf is in it.
    pub collection: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: Bubblegum, pinned by its address.
    #[account(address = BUBBLEGUM @ KasorError::WrongCompressionProgram)]
    pub bubblegum_program: UncheckedAccount<'info>,
    /// CHECK: account compression, pinned by its address.
    #[account(address = ACCOUNT_COMPRESSION @ KasorError::WrongCompressionProgram)]
    pub compression_program: UncheckedAccount<'info>,
    /// CHECK: the noop program Bubblegum logs through, pinned by its address.
    #[account(address = NOOP @ KasorError::WrongCompressionProgram)]
    pub log_wrapper: UncheckedAccount<'info>,
}

/// Only the destination is fixed, so any tree, collection and delegate the leaf really has will do: Bubblegum moves it only
/// if the split owns it. The remaining accounts are the proof nodes, from the leaf up.
pub fn release_late_compressed_handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, ReleaseLateCompressed<'info>>,
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.payer)?;
    check_late(&a.split)?;
    let split = a.split.to_account_info();
    split_signs(&a.split, |seeds| {
        TransferV2 {
            tree_config: &a.tree_config,
            payer: &a.payer,
            owner: &split,
            leaf_delegate: &a.leaf_delegate,
            new_owner: &a.treasury,
            merkle_tree: &a.merkle_tree,
            collection: &a.collection,
            log_wrapper: &a.log_wrapper,
            compression_program: &a.compression_program,
            system_program: &a.system_program,
            bubblegum_program: &a.bubblegum_program,
            proof: ctx.remaining_accounts,
        }
        .invoke(&leaf, &[seeds])
    })
}
