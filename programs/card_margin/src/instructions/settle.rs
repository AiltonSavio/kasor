use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::errors::CardMarginError;
use crate::events::Settled;
use crate::quote::QuoteArgs;
use crate::rules::{check_caller_and_price, split_payout};
use crate::state::{Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, POOL_SEED};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::{self, get_associated_token_address, AssociatedToken, Create};
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

const AUTHORIZE_AND_PAY: [u8; 8] = [196, 1, 233, 204, 98, 232, 22, 54];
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
    )]
    pub pool_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: the Player's USDC account; created below when missing.
    #[account(
        mut,
        address = get_associated_token_address(&loan.player, &config.usdc_mint) @ CardMarginError::WrongPlayerToken,
    )]
    pub player_token: UncheckedAccount<'info>,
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

fn pool_authority(bump: u8) -> Result<Pubkey> {
    Pubkey::create_program_address(&[POOL_SEED, &[bump]], &crate::ID)
        .map_err(|_| error!(CardMarginError::WrongPoolToken))
}

fn token_amount(account: &AccountInfo) -> Result<u64> {
    require_keys_eq!(
        *account.owner,
        token::ID,
        CardMarginError::WrongCustodyToken
    );
    let data = account.try_borrow_data()?;
    require!(
        data.len() == TokenAccount::LEN,
        CardMarginError::WrongCustodyToken
    );
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

pub fn settle_handler(ctx: Context<Settle>, quote: QuoteArgs) -> Result<()> {
    let a = &ctx.accounts;
    require!(
        a.loan.state == LoanState::Drawn,
        CardMarginError::LoanNotDrawn
    );
    let debt = a
        .loan
        .principal
        .checked_add(a.loan.fee)
        .ok_or(CardMarginError::PriceDoesNotCoverDebt)?;
    check_caller_and_price(
        a.caller.key() == a.loan.player,
        Clock::get()?.unix_timestamp,
        a.loan.deadline,
        quote.price,
        debt,
        a.loan.floor,
    )?;
    require_keys_eq!(
        a.destination_owner.key(),
        quote.destination_owner,
        CardMarginError::WrongDestination
    );

    for (account, owner) in [(&a.custody_token, &a.custody), (&a.player_token, &a.player)] {
        associated_token::create_idempotent(CpiContext::new(
            a.associated_token_program.to_account_info(),
            Create {
                payer: a.caller.to_account_info(),
                associated_token: account.to_account_info(),
                authority: owner.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                system_program: a.system_program.to_account_info(),
                token_program: a.token_program.to_account_info(),
            },
        ))?;
    }
    let before = token_amount(&a.custody_token)?;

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
    authorize_and_pay(a, &quote, seeds)?;

    let after = token_amount(&a.custody_token)?;
    let (to_pool, to_player) = split_payout(before, after, quote.price, debt)?;
    for (to, amount) in [
        (&a.pool_token.to_account_info(), to_pool),
        (&a.player_token.to_account_info(), to_player),
    ] {
        token::transfer_checked(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                TransferChecked {
                    from: a.custody_token.to_account_info(),
                    mint: a.usdc_mint.to_account_info(),
                    to: to.clone(),
                    authority: a.custody.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            a.usdc_mint.decimals,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        a.token_program.to_account_info(),
        CloseAccount {
            account: a.custody_token.to_account_info(),
            destination: a.caller.to_account_info(),
            authority: a.custody.to_account_info(),
        },
        &[seeds],
    ))?;

    emit!(Settled {
        loan_number: a.loan.loan_number,
        card,
        player: a.loan.player,
        caller: a.caller.key(),
        price: quote.price,
        to_pool,
        to_player,
    });
    let principal = a.loan.principal;
    let config = &mut ctx.accounts.config;
    config.outstanding_principal = config
        .outstanding_principal
        .checked_sub(principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    Ok(())
}

/// `cc_buyback::authorize_and_pay` with the Custody as the seller. The Core transfer before it and this call are
/// both direct children of `settle`, which is what `cc_buyback` requires; its Ed25519 instruction is at the top level.
fn authorize_and_pay(a: &Settle, quote: &QuoteArgs, seeds: &[&[u8]]) -> Result<()> {
    let mut data = AUTHORIZE_AND_PAY.to_vec();
    data.extend_from_slice(&quote.price.to_le_bytes());
    data.extend_from_slice(&quote.quote_id.to_le_bytes());
    data.extend_from_slice(&quote.expires_at.to_le_bytes());
    quote.memo.serialize(&mut data)?;
    let meta = |info: &AccountInfo, writable: bool, signer: bool| AccountMeta {
        pubkey: info.key(),
        is_signer: signer,
        is_writable: writable,
    };
    let infos = [
        a.cc_policy.to_account_info(),
        a.custody.to_account_info(),
        a.card.to_account_info(),
        a.destination_owner.to_account_info(),
        a.treasury_token.to_account_info(),
        a.custody_token.to_account_info(),
        a.usdc_mint.to_account_info(),
        a.instructions.to_account_info(),
        a.quote_marker.to_account_info(),
        a.rent_vault.to_account_info(),
        a.system_program.to_account_info(),
        a.token_program.to_account_info(),
        a.memo_program.to_account_info(),
        a.cc_program.to_account_info(),
    ];
    let writable = [
        false, false, false, false, true, true, false, false, true, true, false, false, false,
    ];
    let signers = [false, true];
    let accounts = infos[..13]
        .iter()
        .enumerate()
        .map(|(i, info)| meta(info, writable[i], signers.get(i).copied().unwrap_or(false)))
        .collect();
    let ix = Instruction {
        program_id: a.cc_program.key(),
        accounts,
        data,
    };
    invoke_signed(&ix, &infos, &[seeds])?;
    Ok(())
}
