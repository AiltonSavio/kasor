use crate::compressed_asset::{
    require_card_is_leaf, CompressedLeaf, TransferV2, ACCOUNT_COMPRESSION, BUBBLEGUM,
    COLLECTOR_CRYPT_CORE_COLLECTION, COLLECTOR_CRYPT_TREE, NOOP,
};
use crate::engine;
use crate::errors::KasorError;
use crate::pnft_asset::require_plain_wallet;
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_COMPRESSED};
use anchor_lang::prelude::*;

/// A compressed Card has no account: it is leaf `leaf.nonce` of Collector Crypt's tree, and `card` is its asset id.
#[derive(Accounts)]
pub struct DepositCompressed<'info> {
    /// Holds the Card, signs the transfer, pays Bubblegum's transfer fee and the Loan's rent.
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = player, space = 8 + Loan::INIT_SPACE, seeds = [LOAN_SEED, card.key().as_ref()], bump)]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the leaf's asset id, checked against the tree and the leaf's nonce.
    pub card: UncheckedAccount<'info>,
    /// CHECK: holds no data; the leaf's owner from now on.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the tree's TreeConfig; Bubblegum checks it is the tree's.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: Collector Crypt's tree, pinned by its address; Bubblegum checks the leaf against it.
    #[account(mut, address = COLLECTOR_CRYPT_TREE @ KasorError::WrongMerkleTree)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: Collector Crypt's Core collection, pinned by its address; Bubblegum checks the leaf is in it.
    #[account(address = COLLECTOR_CRYPT_CORE_COLLECTION @ KasorError::CollectionMismatch)]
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

/// The remaining accounts are the leaf's proof nodes, from the leaf up. The Player is passed as the leaf's owner and its
/// delegate, so Bubblegum moves only a leaf the Player holds with no delegate (a listed Card has one) and that is not
/// frozen.
pub fn deposit_compressed_handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, DepositCompressed<'info>>,
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = &ctx.accounts;
    require_plain_wallet(&a.player)?;
    require_card_is_leaf(&a.card.key(), &a.merkle_tree.key(), &leaf)?;
    let player = a.player.to_account_info();
    TransferV2 {
        tree_config: &a.tree_config,
        payer: &player,
        owner: &player,
        leaf_delegate: &player,
        new_owner: &a.custody,
        merkle_tree: &a.merkle_tree,
        collection: &a.collection,
        log_wrapper: &a.log_wrapper,
        compression_program: &a.compression_program,
        system_program: &a.system_program,
        bubblegum_program: &a.bubblegum_program,
        proof: ctx.remaining_accounts,
    }
    .invoke(&leaf, &[])?;

    let a = &mut *ctx.accounts;
    let config_key = a.config.key();
    engine::open_loan(
        &mut a.config,
        config_key,
        &mut a.loan,
        STANDARD_COMPRESSED,
        ctx.bumps.loan,
        ctx.bumps.custody,
        a.player.key(),
        a.card.key(),
        Clock::get()?.unix_timestamp,
    )
}
