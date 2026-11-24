use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::errors::CardMarginError;
use crate::events::Forfeited;
use crate::rules::forfeit_start;
use crate::state::{
    Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, VERSION_WITHOUT_FORFEIT,
    VERSION_WITH_FORFEIT,
};
use crate::tokens::{claim_authority, read_token_account};
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TransferChecked};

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
    let loan = &a.loan;
    require!(
        loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    require!(
        loan.state == LoanState::Drawn,
        CardMarginError::LoanNotDrawn
    );
    match loan.version {
        VERSION_WITH_FORFEIT => {}
        VERSION_WITHOUT_FORFEIT => return err!(CardMarginError::ForfeitNeedsVersion3),
        _ => return err!(CardMarginError::UnknownLoanVersion),
    }
    // `draw` refuses while the Treasury is unset, so a Drawn version 3 Loan implies one; checked here too, because the
    // `address` constraint on the treasury account would otherwise accept the all-zero address as the recipient.
    require!(
        a.config.treasury != Pubkey::default(),
        CardMarginError::TreasuryNotSet
    );
    let start = forfeit_start(loan.window_end, loan.drawn_at)?;
    let now = Clock::get()?.unix_timestamp;
    require!(now >= start, CardMarginError::ForfeitNotOpen);

    let card = a.card.key();
    let seeds: &[&[u8]] = &[CUSTODY_SEED, card.as_ref(), &[loan.custody_bump]];
    // A positive receipt balance is moved only into a Claim account that can receive; otherwise it is left exactly as
    // it is, so a Claim account the forfeiture cannot pay into never stops it. An empty receipt account closes to the
    // caller unless it is frozen; the Loan closes to the Player; the Card goes to the Config's Treasury, which the
    // caller cannot choose.
    let (receipt_balance, receipt_swept) = sweep_receipt(a, seeds, claim_can_receive(a))?;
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

    emit!(Forfeited {
        loan_number: loan.loan_number,
        card,
        player: loan.player,
        caller: a.caller.key(),
        treasury: a.treasury.key(),
        principal: loan.principal,
        fee: loan.fee,
        receipt_balance,
        receipt_swept,
    });
    let principal = loan.principal;
    let config = &mut ctx.accounts.config;
    config.outstanding_principal = config
        .outstanding_principal
        .checked_sub(principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    config.forfeited_unpaid = config
        .forfeited_unpaid
        .checked_add(principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    Ok(())
}

/// Whether the Player's Claim account can receive money now: the canonical account, a token account of the right mint
/// and owner, and not frozen.
fn claim_can_receive(a: &Forfeit) -> bool {
    read_token_account(&a.claim_token).is_some_and(|claim| {
        claim.mint == a.config.usdc_mint
            && claim.owner == claim_authority(&a.loan.player).0
            && !claim.frozen
    })
}

/// Moves whatever the Custody's receipt account holds to the Player's Claim account and closes it to the caller, as Settle
/// does: no call into another program ever credits the Player's wallet, so a Player whose wallet address has become an
/// executable account cannot make a forfeiture fail (the runtime does not copy such an account's balance back after a
/// call). The Loan's own rent still goes to the Player, by Anchor's `close`. An
/// absent account is left absent; a frozen one is left alone, because a forfeiture must not depend on it; one holding a
/// balance the Claim account cannot receive is left alone for the same reason. Returns what the account held and what
/// was moved.
fn sweep_receipt(a: &Forfeit, seeds: &[&[u8]], claim_can_receive: bool) -> Result<(u64, u64)> {
    let Some(view) = read_token_account(&a.custody_token) else {
        return Ok((0, 0));
    };
    require!(
        view.mint == a.config.usdc_mint && view.owner == a.custody.key(),
        CardMarginError::WrongCustodyToken
    );
    if view.frozen || (view.amount > 0 && !claim_can_receive) {
        return Ok((view.amount, 0));
    }
    if view.amount > 0 {
        token::transfer_checked(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                TransferChecked {
                    from: a.custody_token.to_account_info(),
                    mint: a.usdc_mint.to_account_info(),
                    to: a.claim_token.to_account_info(),
                    authority: a.custody.to_account_info(),
                },
                &[seeds],
            ),
            view.amount,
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
    Ok((view.amount, view.amount))
}
