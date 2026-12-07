use crate::compressed_asset::{require_card_lost, LeafNow, ACCOUNT_COMPRESSION};
use crate::engine::{self, SweepParts};
use crate::errors::{check, KasorError};
use crate::events::LostCardForfeited;
use crate::state::{
    Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_COMPRESSED,
};
use crate::tokens::claim_authority;
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{Mint, Token};

#[derive(Accounts)]
pub struct ForfeitLostCompressed<'info> {
    /// Anyone, the Treasury and the Player included. Receives the receipt account's rent when that account is closed here.
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, loan.card.as_ref()],
        bump = loan.bump,
        has_one = player,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Loan's Player; it only receives the Loan's rent.
    #[account(mut)]
    pub player: UncheckedAccount<'info>,
    /// CHECK: holds no data; the owner the leaf must no longer have, and the owner of the receipt account.
    #[account(seeds = [CUSTODY_SEED, loan.card.as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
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
    /// CHECK: an account compression tree, only read; the Card's asset id pins which one.
    #[account(owner = ACCOUNT_COMPRESSION @ KasorError::WrongMerkleTree)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: account compression, pinned by its address.
    #[account(address = ACCOUNT_COMPRESSION @ KasorError::WrongCompressionProgram)]
    pub compression_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

/// Closes a Loan whose compressed Card the Custody can never move again (`require_card_lost`). Reclaim, Settle and
/// Forfeit all need the Custody to move the Card, so without this the Loan would stay open, its principal lent for good
/// and the Card's Loan address taken. A Drawn Loan closes once a Forfeit would open, with a Forfeit's books; one never
/// drawn closes at once, having lent nothing. `root`, `nonce` and `leaf_now` are the leaf as the DAS API reads it; the
/// remaining accounts are its proof's nodes, from the leaf up.
pub fn forfeit_lost_compressed_handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, ForfeitLostCompressed<'info>>,
    expected_loan_number: u64,
    root: [u8; 32],
    nonce: u64,
    leaf_now: LeafNow,
) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_COMPRESSED)?;
    let drawn = a.loan.state == LoanState::Drawn;
    if drawn {
        engine::check_forfeit(&a.config, &a.loan, expected_loan_number)?;
    } else {
        check!(
            a.loan.loan_number == expected_loan_number,
            KasorError::LoanNumberMismatch
        );
    }
    let card = a.loan.card;
    let owner_now = require_card_lost(
        &a.merkle_tree,
        &a.compression_program,
        ctx.remaining_accounts,
        &card,
        &a.custody.key(),
        &root,
        nonce,
        &leaf_now,
    )?;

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

    let loan = &ctx.accounts.loan;
    emit!(LostCardForfeited {
        loan_number: loan.loan_number,
        card,
        player: loan.player,
        caller: ctx.accounts.caller.key(),
        owner_now,
        principal: loan.principal,
        fee: loan.fee,
        receipt_balance,
        receipt_swept,
    });
    if drawn {
        engine::book_forfeit(&mut ctx.accounts.config, &ctx.accounts.loan)?;
    }
    Ok(())
}
