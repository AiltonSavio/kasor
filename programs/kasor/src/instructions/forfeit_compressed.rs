use crate::compressed_asset::{
    require_card_is_leaf, CompressedLeaf, TransferV2, ACCOUNT_COMPRESSION, BUBBLEGUM, NOOP,
};
use crate::engine::{self, SweepParts};
use crate::errors::KasorError;
use crate::pnft_asset::require_plain_wallet;
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_COMPRESSED};
use crate::tokens::claim_authority;
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{Mint, Token};

#[derive(Accounts)]
pub struct ForfeitCompressed<'info> {
    /// Anyone, the Treasury and the Player included: a plain wallet that pays Bubblegum's transfer fee and receives the
    /// receipt account's rent when that account is closed here. Cannot choose the recipient.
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
    /// CHECK: holds no data; the leaf's owner and the owner of the receipt account.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the leaf's asset id: the Loan's card, checked against the tree and the leaf's nonce.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the leaf's delegate (the Custody itself when it has none); Bubblegum checks it against the leaf.
    pub leaf_delegate: UncheckedAccount<'info>,
    /// CHECK: the Treasury named in the Config, the only owner the Card can go to.
    #[account(address = config.treasury @ KasorError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the Custody's receipt account (USDC) at its canonical address; it may not exist.
    #[account(
        mut,
        address = get_associated_token_address(&custody.key(), &config.usdc_mint)
            @ KasorError::WrongCustodyToken,
    )]
    pub receipt: UncheckedAccount<'info>,
    /// CHECK: the Player's Claim account, the associated USDC account of the Claim authority.
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority(&loan.player).0, &config.usdc_mint)
            @ KasorError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ KasorError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: the tree's TreeConfig; Bubblegum checks it is the tree's.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: an account compression tree; the Card's asset id pins which one.
    #[account(mut, owner = ACCOUNT_COMPRESSION @ KasorError::WrongMerkleTree)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: the leaf's collection; Bubblegum checks the leaf is in it.
    pub collection: UncheckedAccount<'info>,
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

/// The remaining accounts are the leaf's proof nodes, from the leaf up.
pub fn forfeit_compressed_handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, ForfeitCompressed<'info>>,
    expected_loan_number: u64,
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_COMPRESSED)?;
    require_plain_wallet(&a.caller)?;
    engine::check_forfeit(&a.config, &a.loan, expected_loan_number)?;
    let card = a.card.key();
    require_card_is_leaf(&card, &a.merkle_tree.key(), &leaf)?;

    let seeds: &[&[u8]] = &[CUSTODY_SEED, card.as_ref(), &[a.loan.custody_bump]];
    let (receipt_balance, receipt_swept) = engine::sweep_receipt(
        &SweepParts {
            custody: a.custody.to_account_info(),
            custody_token: a.receipt.to_account_info(),
            claim_token: a.claim_token.to_account_info(),
            usdc_mint: a.usdc_mint.to_account_info(),
            usdc_decimals: a.usdc_mint.decimals,
            token_program: a.token_program.to_account_info(),
            caller: a.caller.to_account_info(),
        },
        &a.config,
        seeds,
        engine::claim_can_receive(&a.config, &a.loan, &a.claim_token),
    )?;
    let caller = a.caller.to_account_info();
    TransferV2 {
        tree_config: &a.tree_config,
        payer: &caller,
        owner: &a.custody,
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
    .invoke(&leaf, &[seeds])?;

    let (caller, treasury) = (a.caller.key(), a.treasury.key());
    engine::finish_forfeit(
        &mut ctx.accounts.config,
        &ctx.accounts.loan,
        card,
        caller,
        treasury,
        receipt_balance,
        receipt_swept,
    )
}
