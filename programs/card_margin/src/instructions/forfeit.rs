use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::engine::{self, SweepParts};
use crate::errors::CardMarginError;
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_CORE};
use crate::tokens::claim_authority;
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{Mint, Token};

#[derive(Accounts)]
pub struct Forfeit<'info> {
    /// Anyone, the Treasury and the Player included. Pays no USDC; receives the receipt account's rent when that account
    /// is empty, unfrozen and closed here; and cannot choose the Card's recipient: the Card goes to the Config's Treasury.
    /// The transaction's fee payer is whoever the transaction names, not necessarily this account.
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        has_one = card,
        has_one = player,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Loan's Player; it only receives the Loan's rent.
    #[account(mut)]
    pub player: UncheckedAccount<'info>,
    /// CHECK: holds no data; the Card's holder and the owner of the receipt account.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Card named by the Loan.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: the Card's collection; Core checks it in the transfer.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: the Treasury named in the Config, the only account the Card can go to.
    #[account(address = config.treasury @ CardMarginError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the Player's Claim account, the associated USDC account of the Claim authority.
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority(&loan.player).0, &config.usdc_mint)
            @ CardMarginError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    /// CHECK: the Custody's receipt account at its canonical address; it may not exist.
    #[account(
        mut,
        address = get_associated_token_address(&custody.key(), &config.usdc_mint)
            @ CardMarginError::WrongCustodyToken,
    )]
    pub custody_token: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: the Metaplex Core program.
    #[account(address = CORE_PROGRAM @ CardMarginError::WrongCoreProgram)]
    pub core_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Anyone may forfeit a Drawn Loan of version 3 once the Grace Period has passed: the Card goes to the Treasury, the Loan
/// closes with its rent to the Player, and the principal moves from the open total to the forfeited total. No USDC moves
/// from the caller. If the Card cannot be transferred the whole transaction fails.
pub fn forfeit_handler(ctx: Context<Forfeit>, expected_loan_number: u64) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_CORE)?;
    engine::check_forfeit(&a.config, &a.loan, expected_loan_number)?;

    let card = a.card.key();
    let seeds: &[&[u8]] = &[CUSTODY_SEED, card.as_ref(), &[a.loan.custody_bump]];
    // A positive receipt balance is moved only into a Claim account that can receive; otherwise it is left exactly as
    // it is, so a Claim account the forfeiture cannot pay into never stops it. An empty receipt account closes to the
    // caller unless it is frozen; the Loan closes to the Player; the Card goes to the Config's Treasury, which the
    // caller cannot choose.
    let (receipt_balance, receipt_swept) = engine::sweep_receipt(
        &SweepParts {
            custody: a.custody.to_account_info(),
            custody_token: a.custody_token.to_account_info(),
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
    Transfer {
        core_program: &a.core_program,
        asset: &a.card,
        collection: &a.collection,
        payer: &a.caller,
        authority: &a.custody,
        new_owner: &a.treasury,
        system_program: &a.system_program,
    }
    .invoke(&[seeds])?;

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
