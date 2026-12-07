use crate::compressed_asset::{
    require_card_is_leaf, CompressedLeaf, TransferV2, ACCOUNT_COMPRESSION, BUBBLEGUM, NOOP,
};
use crate::engine::{self, RepayParts};
use crate::errors::{check, KasorError};
use crate::events::Reclaimed;
use crate::pnft_asset::require_plain_wallet;
use crate::state::{
    require_known_version, Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED,
    STANDARD_COMPRESSED,
};
use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

#[derive(Accounts)]
pub struct ReclaimCompressed<'info> {
    /// Signs, repays and receives the Card and the Loan's rent.
    #[account(mut)]
    pub player: Signer<'info>,
    /// A plain wallet that signs and pays Bubblegum's transfer fee: the Player or anyone they bring.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        constraint = loan.player == player.key() @ KasorError::NotLoanPlayer,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the leaf's asset id: the Loan's card, checked against the tree and the leaf's nonce.
    pub card: UncheckedAccount<'info>,
    /// CHECK: holds no data; the leaf's owner, signs its return.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the leaf's delegate (the Custody itself when it has none); Bubblegum checks it against the leaf.
    pub leaf_delegate: UncheckedAccount<'info>,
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
    /// The accounts below are only needed to repay a drawn Loan; a Loan that was never drawn takes the Card back without them.
    #[account(mut, seeds = [CONFIG_SEED], bump)]
    pub config: Option<Box<Account<'info, Config>>>,
    #[account(mut)]
    pub pool_token: Option<Box<Account<'info, TokenAccount>>>,
    #[account(mut)]
    pub player_usdc: Option<Box<Account<'info, TokenAccount>>>,
    pub usdc_mint: Option<Box<Account<'info, Mint>>>,
}

/// The remaining accounts are the leaf's proof nodes, from the leaf up. The Custody signs as the leaf's owner; the leaf's
/// delegate is whatever the leaf records (a transfer into the Custody leaves none, so it is the Custody).
pub fn reclaim_compressed_handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, ReclaimCompressed<'info>>,
    expected_loan_number: u64,
    leaf: CompressedLeaf,
) -> Result<()> {
    {
        let a = &ctx.accounts;
        engine::require_standard(&a.loan, STANDARD_COMPRESSED)?;
        require_plain_wallet(&a.payer)?;
        require_known_version(a.loan.version)?;
        check!(
            a.loan.loan_number == expected_loan_number,
            KasorError::LoanNumberMismatch
        );
        require_card_is_leaf(&a.card.key(), &a.merkle_tree.key(), &leaf)?;
    }
    let paid = match ctx.accounts.loan.state {
        LoanState::Deposited => 0,
        LoanState::Drawn => ctx.accounts.repay()?,
    };

    let a = &ctx.accounts;
    let card = a.card.key();
    let seeds: &[&[u8]] = &[CUSTODY_SEED, card.as_ref(), &[a.loan.custody_bump]];
    let (payer, player) = (a.payer.to_account_info(), a.player.to_account_info());
    TransferV2 {
        tree_config: &a.tree_config,
        payer: &payer,
        owner: &a.custody,
        leaf_delegate: &a.leaf_delegate,
        new_owner: &player,
        merkle_tree: &a.merkle_tree,
        collection: &a.collection,
        log_wrapper: &a.log_wrapper,
        compression_program: &a.compression_program,
        system_program: &a.system_program,
        bubblegum_program: &a.bubblegum_program,
        proof: ctx.remaining_accounts,
    }
    .invoke(&leaf, &[seeds])?;

    emit!(Reclaimed {
        loan_number: a.loan.loan_number,
        card,
        player: a.player.key(),
        paid,
    });
    Ok(())
}

impl<'info> ReclaimCompressed<'info> {
    fn repay(&mut self) -> Result<u64> {
        let missing = KasorError::RepaymentAccountsMissing;
        let config = self.config.as_deref_mut().ok_or(missing)?;
        let pool_token = self.pool_token.as_deref().ok_or(missing)?;
        let player_token = self.player_usdc.as_deref().ok_or(missing)?;
        let mint = self.usdc_mint.as_deref().ok_or(missing)?;
        engine::repay(
            config,
            &self.loan,
            &RepayParts {
                player: self.player.to_account_info(),
                player_token,
                pool_token,
                usdc_mint: mint,
                token_program: self.token_program.to_account_info(),
            },
        )
    }
}
