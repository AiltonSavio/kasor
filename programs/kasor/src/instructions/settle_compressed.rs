use crate::compressed_asset::{
    require_card_is_leaf, CompressedLeaf, TransferV2, ACCOUNT_COMPRESSION, BUBBLEGUM, NOOP,
};
use crate::engine::{self, SettleParts};
use crate::errors::{check, check_keys_eq, KasorError};
use crate::quote::{SaleQuote, SHARED_PACKET_MEMO_MAX_LEN};
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_COMPRESSED};
use crate::tokens::{claim_authority, pool_authority, require_plain_wallet};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::{get_associated_token_address, AssociatedToken};
use anchor_spl::token::{Mint, Token, TokenAccount};

const MEMO_PROGRAM: Pubkey = pubkey!("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

#[derive(Accounts)]
pub struct SettleCompressed<'info> {
    /// The Player, or anyone after the Deadline: a plain wallet that pays Bubblegum's transfer fee and the receipt account
    /// and receives the receipt account's rent when it closes.
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        has_one = player,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Loan's Player; it only receives the Loan's rent.
    #[account(mut)]
    pub player: UncheckedAccount<'info>,
    /// CHECK: holds no data; the leaf's owner, the seller of the Quote and the owner of `receipt`.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the leaf's asset id, the Quote's asset; checked against the tree and the leaf's nonce.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the destination the Quote names, part of what Collector Crypt signed; the leaf's new owner.
    pub destination_owner: UncheckedAccount<'info>,
    /// CHECK: the leaf's delegate (the Custody itself when it has none); Bubblegum checks it against the leaf.
    pub leaf_delegate: UncheckedAccount<'info>,
    /// CHECK: the Custody's USDC account, the receipt; created below when missing.
    #[account(
        mut,
        address = get_associated_token_address(&custody.key(), &config.usdc_mint) @ KasorError::WrongCustodyToken,
    )]
    pub receipt: UncheckedAccount<'info>,
    #[account(
        mut,
        address = get_associated_token_address(&pool_authority(config.pool_bump)?, &config.usdc_mint) @ KasorError::WrongPoolToken,
        constraint = pool_token.owner == pool_authority(config.pool_bump)? @ KasorError::WrongPoolToken,
    )]
    pub pool_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: receives the Player's share: a USDC account of the Player when the Player settles, the Player's Claim
    /// account when anyone else does. Checked by the handler and by the payout.
    #[account(mut)]
    pub payout: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ KasorError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: `cc_buyback`'s policy account, read by `cc_buyback`.
    #[account(address = config.cc_policy @ KasorError::PolicyAddressMismatch)]
    pub cc_policy: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` checks it against its lane.
    #[account(mut)]
    pub treasury_token: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` creates and checks it.
    #[account(mut)]
    pub quote_marker: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` checks it.
    #[account(mut)]
    pub rent_vault: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar, read by `cc_buyback`.
    #[account(address = instructions_sysvar::ID @ KasorError::NotInstructionsSysvar)]
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: the memo program.
    #[account(address = MEMO_PROGRAM @ KasorError::WrongMemoProgram)]
    pub memo_program: UncheckedAccount<'info>,
    /// CHECK: the `cc_buyback` program of the Config.
    #[account(address = config.cc_program @ KasorError::WrongCcProgram)]
    pub cc_program: UncheckedAccount<'info>,
    /// CHECK: the tree's TreeConfig; Bubblegum checks it is the tree's.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: an account compression tree; the Card's asset id pins which one.
    #[account(mut, owner = ACCOUNT_COMPRESSION @ KasorError::WrongMerkleTree)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: the leaf's collection; Bubblegum checks the leaf is in it.
    pub collection: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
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

/// The remaining accounts are the leaf's proof nodes, from the leaf up. The Custody moves the leaf to the Quote's
/// destination and then sells it: `cc_buyback` pays only for a Card delivered to that destination.
pub fn settle_compressed_handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, SettleCompressed<'info>>,
    expected_loan_number: u64,
    quote: SaleQuote,
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_COMPRESSED)?;
    require_plain_wallet(&a.caller)?;
    check!(
        quote.memo.len() <= SHARED_PACKET_MEMO_MAX_LEN,
        KasorError::MemoTooLong
    );
    let quote = quote.to_destination(a.destination_owner.key());
    let check = engine::check_settle(
        &a.loan,
        expected_loan_number,
        &a.caller.key(),
        &a.destination_owner.key(),
        &quote,
    )?;
    if !check.by_player {
        check_keys_eq!(
            a.payout.key(),
            get_associated_token_address(&claim_authority(&a.loan.player).0, &a.config.usdc_mint),
            KasorError::WrongClaimToken
        );
    }
    let card = a.card.key();
    require_card_is_leaf(&card, &a.merkle_tree.key(), &leaf)?;

    let parts = SettleParts {
        caller: a.caller.to_account_info(),
        receipt_payer: a.caller.to_account_info(),
        receipt_refund: a.caller.to_account_info(),
        custody: a.custody.to_account_info(),
        custody_token: a.receipt.to_account_info(),
        pool_token: a.pool_token.to_account_info(),
        player_destination: Some(a.payout.to_account_info()),
        claim_token: a.payout.to_account_info(),
        usdc_mint: a.usdc_mint.to_account_info(),
        usdc_decimals: a.usdc_mint.decimals,
        cc_policy: a.cc_policy.to_account_info(),
        destination_owner: a.destination_owner.to_account_info(),
        treasury_token: a.treasury_token.to_account_info(),
        quote_marker: a.quote_marker.to_account_info(),
        rent_vault: a.rent_vault.to_account_info(),
        instructions: a.instructions.to_account_info(),
        memo_program: a.memo_program.to_account_info(),
        cc_program: a.cc_program.to_account_info(),
        token_program: a.token_program.to_account_info(),
        associated_token_program: a.associated_token_program.to_account_info(),
        system_program: a.system_program.to_account_info(),
        card: a.card.to_account_info(),
        delivery: None,
    };
    let before = engine::prepare_receipt(&parts)?;

    let seeds: &[&[u8]] = &[CUSTODY_SEED, card.as_ref(), &[a.loan.custody_bump]];
    let caller = a.caller.to_account_info();
    TransferV2 {
        tree_config: &a.tree_config,
        payer: &caller,
        owner: &a.custody,
        leaf_delegate: &a.leaf_delegate,
        new_owner: &a.destination_owner,
        merkle_tree: &a.merkle_tree,
        collection: &a.collection,
        log_wrapper: &a.log_wrapper,
        compression_program: &a.compression_program,
        system_program: &a.system_program,
        bubblegum_program: &a.bubblegum_program,
        proof: ctx.remaining_accounts,
    }
    .invoke(&leaf, &[seeds])?;
    engine::finish_settle(
        &parts,
        &mut ctx.accounts.config,
        &ctx.accounts.loan,
        &quote,
        &check,
        before,
        seeds,
    )
}
