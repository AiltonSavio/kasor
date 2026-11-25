use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::engine::{self, SettleParts};
use crate::errors::CardMarginError;
use crate::quote::QuoteArgs;
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_CORE};
use crate::tokens::{claim_authority, pool_authority};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::{get_associated_token_address, AssociatedToken};
use anchor_spl::token::{Mint, Token, TokenAccount};

const MEMO_PROGRAM: Pubkey = pubkey!("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

#[derive(Accounts)]
pub struct Settle<'info> {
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
    /// CHECK: holds no data; the Card's holder, the seller of the Quote and the owner of `custody_token`.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Card named by the Loan.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: the Card's collection; Core checks it in the transfer.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: the Custody's USDC account; created below when missing.
    #[account(
        mut,
        address = get_associated_token_address(&custody.key(), &config.usdc_mint) @ CardMarginError::WrongCustodyToken,
    )]
    pub custody_token: UncheckedAccount<'info>,
    #[account(
        mut,
        address = get_associated_token_address(&pool_authority(config.pool_bump)?, &config.usdc_mint) @ CardMarginError::WrongPoolToken,
        constraint = pool_token.owner == pool_authority(config.pool_bump)? @ CardMarginError::WrongPoolToken,
    )]
    pub pool_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: the account the Player's share is paid to when the Player settles. It is read only on that path,
    /// where it must be a USDC account of the Player; a stranger's Settle never touches it.
    #[account(mut)]
    pub player_destination: Option<UncheckedAccount<'info>>,
    /// CHECK: the Player's Claim account, the associated USDC account of the Claim authority; it receives the
    /// Player's share when anyone else settles, and is read only on that path.
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority(&loan.player).0, &config.usdc_mint) @ CardMarginError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: `cc_buyback`'s policy account; `cc_buyback` reads it.
    #[account(address = config.cc_policy @ CardMarginError::PolicyAddressMismatch)]
    pub cc_policy: UncheckedAccount<'info>,
    /// CHECK: must be the destination the Quote names.
    pub destination_owner: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` checks it against its lane.
    #[account(mut)]
    pub treasury_token: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` creates and checks it.
    #[account(mut)]
    pub quote_marker: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` checks it.
    #[account(mut)]
    pub rent_vault: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ CardMarginError::NotInstructionsSysvar)]
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: the memo program.
    #[account(address = MEMO_PROGRAM @ CardMarginError::WrongMemoProgram)]
    pub memo_program: UncheckedAccount<'info>,
    /// CHECK: the `cc_buyback` program of the Config.
    #[account(address = config.cc_program @ CardMarginError::WrongCcProgram)]
    pub cc_program: UncheckedAccount<'info>,
    /// CHECK: the Metaplex Core program.
    #[account(address = CORE_PROGRAM @ CardMarginError::WrongCoreProgram)]
    pub core_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn settle_handler(
    ctx: Context<Settle>,
    expected_loan_number: u64,
    quote: QuoteArgs,
) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_CORE)?;
    let check = engine::check_settle(
        &a.loan,
        expected_loan_number,
        &a.caller.key(),
        &a.destination_owner.key(),
        &quote,
    )?;
    let parts = SettleParts {
        caller: a.caller.to_account_info(),
        receipt_payer: a.caller.to_account_info(),
        receipt_refund: a.caller.to_account_info(),
        custody: a.custody.to_account_info(),
        custody_token: a.custody_token.to_account_info(),
        pool_token: a.pool_token.to_account_info(),
        player_destination: a
            .player_destination
            .as_ref()
            .map(|account| account.to_account_info()),
        claim_token: a.claim_token.to_account_info(),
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
    };
    let before = engine::prepare_receipt(&parts)?;

    let card = a.card.key();
    let seeds: &[&[u8]] = &[CUSTODY_SEED, card.as_ref(), &[a.loan.custody_bump]];
    Transfer {
        core_program: &a.core_program,
        asset: &a.card,
        collection: &a.collection,
        payer: &a.caller,
        authority: &a.custody,
        new_owner: &a.destination_owner,
        system_program: &a.system_program,
    }
    .invoke(&[seeds])?;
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
